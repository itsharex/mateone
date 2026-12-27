use std::collections::HashSet;
use std::convert::Infallible;
use std::path::{Path, PathBuf};

use mateone_ops_platform::enforce_private_file_permissions;
use russh::keys::ssh_key::{self, LineEnding, PublicKey};
use russh::keys::{Algorithm, PrivateKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::SshError;
use crate::vault::compute_host_key_fingerprint;

/// Uniform CSPRNG adapter backed by OS-seeded UUIDv4 entropy mixed through SHA-256,
/// avoiding extra rand_core version coupling while keeping key generation pure Rust.
struct OsEntropyRng {
    counter: u64,
}

impl OsEntropyRng {
    fn next_block(&mut self) -> [u8; 32] {
        self.counter = self.counter.wrapping_add(1);
        let mut hasher = Sha256::new();
        hasher.update(Uuid::new_v4().as_bytes());
        hasher.update(Uuid::new_v4().as_bytes());
        hasher.update(self.counter.to_le_bytes());
        hasher.finalize().into()
    }
}

impl ssh_key::rand_core::TryRng for OsEntropyRng {
    type Error = Infallible;

    fn try_next_u32(&mut self) -> Result<u32, Self::Error> {
        let b = self.next_block();
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn try_next_u64(&mut self) -> Result<u64, Self::Error> {
        let b = self.next_block();
        Ok(u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]))
    }

    fn try_fill_bytes(&mut self, dst: &mut [u8]) -> Result<(), Self::Error> {
        let mut offset = 0;
        while offset < dst.len() {
            let block = self.next_block();
            let take = (dst.len() - offset).min(block.len());
            dst[offset..offset + take].copy_from_slice(&block[..take]);
            offset += take;
        }
        Ok(())
    }
}

impl ssh_key::rand_core::TryCryptoRng for OsEntropyRng {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSshKeyInfo {
    pub name: String,
    pub private_key_path: String,
    pub pubkey_path: Option<String>,
    pub algorithm: String,
    pub fingerprint_sha256: String,
    pub encrypted: bool,
    pub in_agent: bool,
    pub pubkey_content: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSshKeysSnapshot {
    pub ssh_dir: String,
    pub agent_available: bool,
    pub agent_key_count: usize,
    pub keys: Vec<LocalSshKeyInfo>,
}

pub fn default_ssh_dir() -> PathBuf {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    home.join(".ssh")
}

fn is_encrypted_private_key(path: &Path) -> bool {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return false;
    };
    if raw.contains("ENCRYPTED") {
        return true;
    }
    if let Ok(parsed) = PrivateKey::from_openssh(&raw) {
        return parsed.is_encrypted();
    }
    // Fallback check for bcrypt-encrypted OpenSSH private key header.
    raw.contains("bcrypt")
}

fn read_pubkey_info(pub_path: &Path) -> Option<(String, String, String)> {
    let raw = std::fs::read_to_string(pub_path).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let pk = PublicKey::from_openssh(trimmed).ok()?;
    let alg = pk.algorithm().to_string();
    let bytes = pk.to_bytes().ok()?;
    let fp = compute_host_key_fingerprint(&bytes);
    Some((alg, fp, trimmed.to_string()))
}

pub fn scan_ssh_keys_in_dir(
    ssh_dir: &Path,
    agent_fingerprints: &HashSet<String>,
    agent_available: bool,
) -> LocalSshKeysSnapshot {
    let mut keys = Vec::new();
    let mut seen_names = HashSet::new();

    if let Ok(entries) = std::fs::read_dir(ssh_dir) {
        let mut paths: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file())
            .collect();
        paths.sort();

        for path in paths {
            let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if let Some(stem) = file_name.strip_suffix(".pub") {
                if stem.is_empty() || seen_names.contains(stem) {
                    continue;
                }
                let priv_path = ssh_dir.join(stem);
                if !priv_path.exists() {
                    continue;
                }
                if let Some((algorithm, fp, pub_content)) = read_pubkey_info(&path) {
                    seen_names.insert(stem.to_string());
                    keys.push(LocalSshKeyInfo {
                        name: stem.to_string(),
                        private_key_path: priv_path.display().to_string(),
                        pubkey_path: Some(path.display().to_string()),
                        algorithm,
                        encrypted: is_encrypted_private_key(&priv_path),
                        in_agent: agent_fingerprints.contains(&fp),
                        fingerprint_sha256: fp,
                        pubkey_content: Some(pub_content),
                    });
                }
            }
        }
    }

    keys.sort_by_key(|a| a.name.to_ascii_lowercase());
    LocalSshKeysSnapshot {
        ssh_dir: ssh_dir.display().to_string(),
        agent_available,
        agent_key_count: agent_fingerprints.len(),
        keys,
    }
}

pub async fn list_local_ssh_keys() -> LocalSshKeysSnapshot {
    let mut agent_fps = HashSet::new();
    let mut agent_available = false;

    #[cfg(unix)]
    {
        if let Ok(mut agent) = russh::keys::agent::client::AgentClient::connect_env().await {
            agent_available = true;
            if let Ok(identities) = agent.request_identities().await {
                for ident in identities {
                    if let russh::keys::agent::AgentIdentity::PublicKey { key, .. } = ident {
                        if let Ok(bytes) = key.to_bytes() {
                            agent_fps.insert(compute_host_key_fingerprint(&bytes));
                        }
                    }
                }
            }
        }
    }

    scan_ssh_keys_in_dir(&default_ssh_dir(), &agent_fps, agent_available)
}

fn sanitize_key_name(raw: Option<&str>) -> String {
    let cleaned: String = raw
        .unwrap_or("mateone_ed25519")
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .take(48)
        .collect();
    if cleaned.is_empty() || cleaned.starts_with('.') {
        "mateone_ed25519".to_string()
    } else {
        cleaned
    }
}

pub fn generate_ssh_key_in_dir(
    ssh_dir: &Path,
    name: Option<&str>,
    passphrase: Option<&str>,
) -> Result<LocalSshKeyInfo, SshError> {
    std::fs::create_dir_all(ssh_dir)?;
    let base = sanitize_key_name(name);
    let mut final_name = base.clone();
    let mut suffix = 1usize;
    while ssh_dir.join(&final_name).exists() || ssh_dir.join(format!("{final_name}.pub")).exists() {
        final_name = format!("{base}-{suffix}");
        suffix += 1;
        if suffix > 999 {
            return Err(SshError::InvalidConfig("too many keys with that name".to_string()));
        }
    }

    let mut rng = OsEntropyRng { counter: 0 };
    let mut key = PrivateKey::random(&mut rng, Algorithm::Ed25519)
        .map_err(|e| SshError::AuthFailed(format!("key generation failed: {e}")))?;
    let encrypted = passphrase.is_some_and(|p| !p.is_empty());
    if let Some(pw) = passphrase.filter(|p| !p.is_empty()) {
        key = key
            .encrypt(&mut rng, pw)
            .map_err(|e| SshError::AuthFailed(format!("key encryption failed: {e}")))?;
    }

    let priv_pem = key
        .to_openssh(LineEnding::LF)
        .map_err(|e| SshError::AuthFailed(format!("encode private key: {e}")))?;
    let pub_openssh = key
        .public_key()
        .to_openssh()
        .map_err(|e| SshError::AuthFailed(format!("encode public key: {e}")))?;
    let pub_bytes = key
        .public_key()
        .to_bytes()
        .map_err(|e| SshError::AuthFailed(format!("encode public key bytes: {e}")))?;
    let fingerprint_sha256 = compute_host_key_fingerprint(&pub_bytes);

    let priv_path = ssh_dir.join(&final_name);
    let pub_path = ssh_dir.join(format!("{final_name}.pub"));
    std::fs::write(&priv_path, priv_pem.as_bytes())?;
    let _ = enforce_private_file_permissions(&priv_path);
    std::fs::write(&pub_path, format!("{pub_openssh}\n").as_bytes())?;

    Ok(LocalSshKeyInfo {
        name: final_name,
        private_key_path: priv_path.display().to_string(),
        pubkey_path: Some(pub_path.display().to_string()),
        algorithm: key.algorithm().to_string(),
        fingerprint_sha256,
        encrypted,
        in_agent: false,
        pubkey_content: Some(pub_openssh),
    })
}

pub fn generate_local_ssh_key(
    name: Option<&str>,
    passphrase: Option<&str>,
) -> Result<LocalSshKeyInfo, SshError> {
    generate_ssh_key_in_dir(&default_ssh_dir(), name, passphrase)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_and_scans_ed25519_keypair_in_temp_dir() {
        let dir = std::env::temp_dir().join(format!("mateone_keygen_{}", Uuid::new_v4().simple()));
        let _ = std::fs::create_dir_all(&dir);

        let k1 = generate_ssh_key_in_dir(&dir, Some("qa_key"), None).unwrap();
        assert_eq!(k1.name, "qa_key");
        assert!(!k1.encrypted);
        assert!(k1.fingerprint_sha256.starts_with("SHA256:"));
        assert!(Path::new(&k1.private_key_path).exists());

        // Duplicate name auto-suffixes cleanly.
        let k2 = generate_ssh_key_in_dir(&dir, Some("qa_key"), Some("pass-1234")).unwrap();
        assert_eq!(k2.name, "qa_key-1");
        assert!(k2.encrypted);

        let mut agent_fps = HashSet::new();
        agent_fps.insert(k1.fingerprint_sha256.clone());
        let snap = scan_ssh_keys_in_dir(&dir, &agent_fps, true);
        assert!(snap.agent_available);
        assert_eq!(snap.agent_key_count, 1);
        assert_eq!(snap.keys.len(), 2);
        let found1 = snap.keys.iter().find(|k| k.name == "qa_key").unwrap();
        let found2 = snap.keys.iter().find(|k| k.name == "qa_key-1").unwrap();
        assert!(found1.in_agent);
        assert!(!found2.in_agent);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
