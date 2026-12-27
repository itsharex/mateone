use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::Argon2;
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use rand::Rng;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use zeroize::Zeroizing;

use crate::shell::enforce_private_file_permissions;

const DEFAULT_SERVICE_NAME: &str = "vip.mate.mateone.ssh";
const VAULT_VERSION: u8 = 1;

#[derive(Debug, Error)]
pub enum PlatformSecretError {
    #[error("secret store lock poisoned")]
    LockPoisoned,
    #[error("secret store I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("secret serialization error: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("vault encryption/decryption failed: {0}")]
    Crypto(String),
    #[error("key derivation failed: {0}")]
    Kdf(String),
    #[error("base64 decode error: {0}")]
    Base64(#[from] base64::DecodeError),
    #[error("os keyring error: {0}")]
    Keyring(String),
}

pub trait SecretStore: Send + Sync {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), PlatformSecretError>;
    fn get_secret(&self, key: &str) -> Result<Option<Zeroizing<String>>, PlatformSecretError>;
    fn delete_secret(&self, key: &str) -> Result<(), PlatformSecretError>;
}

#[derive(Default)]
pub struct MemorySecretStore {
    entries: Mutex<BTreeMap<String, Zeroizing<String>>>,
}

impl MemorySecretStore {
    pub fn new() -> Self {
        Self::default()
    }
}

impl SecretStore for MemorySecretStore {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), PlatformSecretError> {
        let mut guard = self.entries.lock().map_err(|_| PlatformSecretError::LockPoisoned)?;
        guard.insert(key.to_string(), Zeroizing::new(value.to_string()));
        Ok(())
    }

    fn get_secret(&self, key: &str) -> Result<Option<Zeroizing<String>>, PlatformSecretError> {
        let guard = self.entries.lock().map_err(|_| PlatformSecretError::LockPoisoned)?;
        Ok(guard.get(key).cloned())
    }

    fn delete_secret(&self, key: &str) -> Result<(), PlatformSecretError> {
        let mut guard = self.entries.lock().map_err(|_| PlatformSecretError::LockPoisoned)?;
        guard.remove(key);
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VaultEnvelope {
    version: u8,
    salt_b64: String,
    nonce_b64: String,
    ciphertext_b64: String,
}

/// Pure-Rust Argon2id + AES-256-GCM encrypted file vault used as primary store on Linux
/// and resilient fallback on macOS/Windows when the OS keyring is unavailable (e.g. CI).
pub struct EncryptedFileVault {
    path: PathBuf,
    master_secret: Zeroizing<Vec<u8>>,
    io_lock: Mutex<()>,
}

impl EncryptedFileVault {
    pub fn new(path: impl Into<PathBuf>, master_secret: &str) -> Self {
        Self {
            path: path.into(),
            master_secret: Zeroizing::new(master_secret.as_bytes().to_vec()),
            io_lock: Mutex::new(()),
        }
    }

    pub fn open_default(data_dir: &Path) -> Result<Self, PlatformSecretError> {
        let vault_path = data_dir.join("ssh-secrets.vault.json");
        let key_path = data_dir.join(".ssh-vault.key");
        let master = if let Ok(env_key) = std::env::var("MATEONE_SSH_VAULT_KEY") {
            if !env_key.trim().is_empty() {
                env_key
            } else {
                load_or_create_machine_key(&key_path)?
            }
        } else {
            load_or_create_machine_key(&key_path)?
        };
        Ok(Self::new(vault_path, &master))
    }

    fn derive_key(&self, salt: &[u8]) -> Result<Zeroizing<[u8; 32]>, PlatformSecretError> {
        let mut key = Zeroizing::new([0u8; 32]);
        Argon2::default()
            .hash_password_into(&self.master_secret, salt, key.as_mut())
            .map_err(|e| PlatformSecretError::Kdf(e.to_string()))?;
        Ok(key)
    }

    fn load_map_locked(&self) -> Result<BTreeMap<String, String>, PlatformSecretError> {
        if !self.path.exists() {
            return Ok(BTreeMap::new());
        }
        let raw = std::fs::read_to_string(&self.path)?;
        let env: VaultEnvelope = serde_json::from_str(&raw)?;
        let salt = B64.decode(env.salt_b64.as_bytes())?;
        let nonce_bytes = B64.decode(env.nonce_b64.as_bytes())?;
        let ct = B64.decode(env.ciphertext_b64.as_bytes())?;
        let nonce_arr: [u8; 12] = nonce_bytes
            .as_slice()
            .try_into()
            .map_err(|_| PlatformSecretError::Crypto("invalid AES-GCM nonce length".into()))?;
        let key = self.derive_key(&salt)?;
        let cipher = Aes256Gcm::new_from_slice(key.as_ref())
            .map_err(|e| PlatformSecretError::Crypto(e.to_string()))?;
        let nonce = Nonce::from(nonce_arr);
        let plaintext = Zeroizing::new(
            cipher
                .decrypt(&nonce, ct.as_ref())
                .map_err(|_| PlatformSecretError::Crypto("decryption failed".into()))?,
        );
        let map: BTreeMap<String, String> = serde_json::from_slice(&plaintext)?;
        Ok(map)
    }

    fn save_map_locked(&self, map: &BTreeMap<String, String>) -> Result<(), PlatformSecretError> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut salt = [0u8; 16];
        let mut nonce_bytes = [0u8; 12];
        rand::rng().fill_bytes(&mut salt);
        rand::rng().fill_bytes(&mut nonce_bytes);

        let key = self.derive_key(&salt)?;
        let cipher = Aes256Gcm::new_from_slice(key.as_ref())
            .map_err(|e| PlatformSecretError::Crypto(e.to_string()))?;
        let plaintext = Zeroizing::new(serde_json::to_vec(map)?);
        let nonce = Nonce::from(nonce_bytes);
        let ct = cipher
            .encrypt(&nonce, plaintext.as_ref())
            .map_err(|_| PlatformSecretError::Crypto("encryption failed".into()))?;

        let env = VaultEnvelope {
            version: VAULT_VERSION,
            salt_b64: B64.encode(salt),
            nonce_b64: B64.encode(nonce_bytes),
            ciphertext_b64: B64.encode(ct),
        };
        let encoded = serde_json::to_vec_pretty(&env)?;
        let tmp = self.path.with_extension("vault.tmp");
        write_private_file(&tmp, &encoded)?;
        std::fs::rename(&tmp, &self.path)?;
        let _ = enforce_private_file_permissions(&self.path);
        Ok(())
    }
}

fn write_private_file(path: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path)?;
    file.write_all(data)?;
    file.sync_all()?;
    let _ = enforce_private_file_permissions(path);
    Ok(())
}

fn load_or_create_machine_key(key_path: &Path) -> Result<String, PlatformSecretError> {
    if key_path.exists() {
        let raw = std::fs::read_to_string(key_path)?;
        let trimmed = raw.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(trimmed);
        }
    }
    if let Some(parent) = key_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut bytes = Zeroizing::new([0u8; 32]);
    rand::rng().fill_bytes(bytes.as_mut());
    let encoded = hex::encode(bytes.as_ref());
    write_private_file(key_path, encoded.as_bytes())?;
    Ok(encoded)
}

impl SecretStore for EncryptedFileVault {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), PlatformSecretError> {
        let _guard = self.io_lock.lock().map_err(|_| PlatformSecretError::LockPoisoned)?;
        let mut map = self.load_map_locked()?;
        map.insert(key.to_string(), value.to_string());
        self.save_map_locked(&map)
    }

    fn get_secret(&self, key: &str) -> Result<Option<Zeroizing<String>>, PlatformSecretError> {
        let _guard = self.io_lock.lock().map_err(|_| PlatformSecretError::LockPoisoned)?;
        let map = self.load_map_locked()?;
        Ok(map.get(key).map(|v| Zeroizing::new(v.clone())))
    }

    fn delete_secret(&self, key: &str) -> Result<(), PlatformSecretError> {
        let _guard = self.io_lock.lock().map_err(|_| PlatformSecretError::LockPoisoned)?;
        let mut map = self.load_map_locked()?;
        map.remove(key);
        self.save_map_locked(&map)
    }
}

/// Attempts OS native keyring on macOS/Windows and falls back seamlessly to the encrypted
/// local file vault when running headless or on Linux.
pub struct CompositeSecretStore {
    service: String,
    fallback: EncryptedFileVault,
    use_os_keyring: bool,
}

impl CompositeSecretStore {
    pub fn open_default(data_dir: &Path) -> Result<Self, PlatformSecretError> {
        let fallback = EncryptedFileVault::open_default(data_dir)?;
        let use_os_keyring = cfg!(any(target_os = "macos", target_os = "windows"))
            && std::env::var("MATEONE_SSH_DISABLE_OS_KEYRING").as_deref() != Ok("1");
        Ok(Self {
            service: DEFAULT_SERVICE_NAME.to_string(),
            fallback,
            use_os_keyring,
        })
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    fn os_entry(&self, key: &str) -> Result<keyring::Entry, PlatformSecretError> {
        keyring::Entry::new(&self.service, key)
            .map_err(|e| PlatformSecretError::Keyring(e.to_string()))
    }
}

impl SecretStore for CompositeSecretStore {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), PlatformSecretError> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if self.use_os_keyring {
            if let Ok(entry) = self.os_entry(key) {
                if entry.set_password(value).is_ok() {
                    return Ok(());
                }
            }
        }
        let _ = (&self.service, self.use_os_keyring);
        self.fallback.set_secret(key, value)
    }

    fn get_secret(&self, key: &str) -> Result<Option<Zeroizing<String>>, PlatformSecretError> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if self.use_os_keyring {
            if let Ok(entry) = self.os_entry(key) {
                if let Ok(pw) = entry.get_password() {
                    return Ok(Some(Zeroizing::new(pw)));
                }
            }
        }
        self.fallback.get_secret(key)
    }

    fn delete_secret(&self, key: &str) -> Result<(), PlatformSecretError> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if self.use_os_keyring {
            if let Ok(entry) = self.os_entry(key) {
                let _ = entry.delete_credential();
            }
        }
        self.fallback.delete_secret(key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypted_vault_roundtrips_without_plaintext_leak() {
        let dir = std::env::temp_dir().join(format!("mateone_vault_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::create_dir_all(&dir);
        let vault_path = dir.join("vault.json");
        let vault = EncryptedFileVault::new(&vault_path, "test-master-secret");
        vault.set_secret("host:1:password", "super-secret-value-42").ok();

        let disk_raw = std::fs::read_to_string(&vault_path).unwrap_or_default();
        assert!(!disk_raw.contains("super-secret-value-42"));

        let got = vault.get_secret("host:1:password").ok().flatten();
        assert_eq!(got.as_deref().map(String::as_str), Some("super-secret-value-42"));

        let wrong = EncryptedFileVault::new(&vault_path, "wrong-master");
        assert!(wrong.get_secret("host:1:password").is_err());

        vault.delete_secret("host:1:password").ok();
        assert!(vault.get_secret("host:1:password").ok().flatten().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
