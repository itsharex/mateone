use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use russh::client::{self, AuthResult, Config, Handle, Handler};
use russh::keys::{
    decode_secret_key, load_secret_key, PrivateKeyWithHashAlg, PublicKeyOrCertificate,
};
use tokio::net::TcpStream;

use crate::error::SshError;
use crate::model::{AuthMethod, HostKeyDecision, SshHostAsset};
use crate::vault::{compute_host_key_fingerprint, HostAssetStore, HostKeyStore};

pub struct MateOneSshHandler {
    hostname: String,
    port: u16,
    strict_host_key: bool,
    host_keys: Arc<HostKeyStore>,
}

impl MateOneSshHandler {
    pub fn new(
        hostname: String,
        port: u16,
        strict_host_key: bool,
        host_keys: Arc<HostKeyStore>,
    ) -> Self {
        Self {
            hostname,
            port,
            strict_host_key,
            host_keys,
        }
    }
}

impl Handler for MateOneSshHandler {
    type Error = SshError;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let pk = server_public_key.public_key();
        let alg = pk.algorithm().to_string();
        let key_bytes = pk.to_bytes().map_err(|e| SshError::ConnectionFailed(e.to_string()))?;
        let fp = compute_host_key_fingerprint(&key_bytes);
        match self
            .host_keys
            .verify_or_trust(&self.hostname, self.port, &alg, &fp, self.strict_host_key)?
        {
            HostKeyDecision::TrustedNew | HostKeyDecision::TrustedExisting => Ok(true),
            HostKeyDecision::Mismatch { expected, received } => Err(SshError::HostKeyMismatch {
                host: format!("{}:{}", self.hostname, self.port),
                expected,
                received,
            }),
        }
    }
}

impl From<russh::Error> for SshError {
    fn from(value: russh::Error) -> Self {
        SshError::ConnectionFailed(value.to_string())
    }
}

pub fn expand_tilde(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("~\\")) {
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            return Path::new(&home).join(rest);
        }
    }
    PathBuf::from(trimmed)
}

fn build_russh_config(host: &SshHostAsset) -> Arc<Config> {
    let keepalive = if host.keepalive_secs > 0 {
        Some(Duration::from_secs(host.keepalive_secs.clamp(5, 300)))
    } else {
        None
    };
    let mut cfg = Config::default();
    cfg.keepalive_interval = keepalive;
    cfg.keepalive_max = 3;
    Arc::new(cfg)
}

async fn authenticate_handle(
    handle: &mut Handle<MateOneSshHandler>,
    host: &SshHostAsset,
    assets: &HostAssetStore,
) -> Result<(), SshError> {
    match host.auth_method {
        AuthMethod::Password => {
            let pw = assets
                .get_password(&host.id)?
                .ok_or_else(|| SshError::AuthFailed(format!("no password stored for {}", host.name)))?;
            let res = handle
                .authenticate_password(&host.username, pw.as_str())
                .await
                .map_err(|e| SshError::AuthFailed(e.to_string()))?;
            if !matches!(res, AuthResult::Success) {
                return Err(SshError::AuthFailed(format!("password rejected by {}", host.hostname)));
            }
            Ok(())
        }
        AuthMethod::PrivateKey | AuthMethod::Agent => {
            let passphrase = assets.get_passphrase(&host.id)?;
            let pass_ref = passphrase.as_deref().map(String::as_str);

            // On Unix, try the live SSH agent (SSH_AUTH_SOCK) first for Agent auth hosts.
            #[cfg(unix)]
            if host.auth_method == AuthMethod::Agent
                && assets.get_private_key(&host.id)?.is_none()
                && host.identity_file.is_none()
            {
                if let Ok(mut agent) = russh::keys::agent::client::AgentClient::connect_env().await {
                    if let Ok(identities) = agent.request_identities().await {
                        let hash_alg = handle.best_supported_rsa_hash().await.ok().flatten().flatten();
                        for ident in identities {
                            if let russh::keys::agent::AgentIdentity::PublicKey { key, .. } = ident {
                                if let Ok(AuthResult::Success) = handle
                                    .authenticate_publickey_with(
                                        &host.username,
                                        key,
                                        hash_alg,
                                        &mut agent,
                                    )
                                    .await
                                {
                                    return Ok(());
                                }
                            }
                        }
                    }
                }
            }

            let key_opt = if let Some(inline_pem) = assets.get_private_key(&host.id)? {
                Some(
                    decode_secret_key(inline_pem.as_str(), pass_ref)
                        .map_err(|e| SshError::AuthFailed(format!("invalid inline key: {e}")))?,
                )
            } else if let Some(ref id_path) = host.identity_file {
                let resolved = expand_tilde(id_path);
                if resolved.exists() {
                    Some(
                        load_secret_key(&resolved, pass_ref)
                            .map_err(|e| SshError::AuthFailed(format!("cannot load key {}: {e}", resolved.display())))?,
                    )
                } else {
                    None
                }
            } else {
                // Probe default OpenSSH key locations on Win/macOS/Linux.
                let mut found = None;
                for name in ["~/.ssh/id_ed25519", "~/.ssh/id_ecdsa", "~/.ssh/id_rsa"] {
                    let p = expand_tilde(name);
                    if p.exists() {
                        if let Ok(k) = load_secret_key(&p, pass_ref) {
                            found = Some(k);
                            break;
                        }
                    }
                }
                found
            };

            let key = key_opt.ok_or_else(|| {
                SshError::AuthFailed(format!("no usable private key found for {}", host.name))
            })?;
            let hash_alg = handle.best_supported_rsa_hash().await.ok().flatten().flatten();
            let res = handle
                .authenticate_publickey(
                    &host.username,
                    PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg),
                )
                .await
                .map_err(|e| SshError::AuthFailed(e.to_string()))?;
            if !matches!(res, AuthResult::Success) {
                return Err(SshError::AuthFailed(format!("public key rejected by {}", host.hostname)));
            }
            Ok(())
        }
        AuthMethod::KeyboardInteractive => {
            let pw = assets.get_password(&host.id)?;
            let mut resp = handle
                .authenticate_keyboard_interactive_start(&host.username, None)
                .await
                .map_err(|e| SshError::AuthFailed(e.to_string()))?;
            for _ in 0..6 {
                match resp {
                    client::KeyboardInteractiveAuthResponse::Success => return Ok(()),
                    client::KeyboardInteractiveAuthResponse::Failure { .. } => {
                        return Err(SshError::AuthFailed(format!(
                            "keyboard-interactive rejected by {}",
                            host.hostname
                        )));
                    }
                    client::KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                        let answers: Vec<String> = prompts
                            .iter()
                            .map(|_| pw.as_deref().map(ToString::to_string).unwrap_or_default())
                            .collect();
                        resp = handle
                            .authenticate_keyboard_interactive_respond(answers)
                            .await
                            .map_err(|e| SshError::AuthFailed(e.to_string()))?;
                    }
                }
            }
            Err(SshError::AuthFailed("keyboard-interactive exceeded max rounds".to_string()))
        }
    }
}

/// Dials a target host through zero or more bastion jump hosts using `direct-tcpip` streams.
/// Returns the full chain of handles (outermost first, target last) so dropping the parent
/// jump handles won't abruptly sever the tunneled target connection.
pub async fn dial_chain(
    dial_order: &[SshHostAsset],
    assets: &HostAssetStore,
    host_keys: &Arc<HostKeyStore>,
) -> Result<Vec<Handle<MateOneSshHandler>>, SshError> {
    if dial_order.is_empty() {
        return Err(SshError::InvalidConfig("empty dial chain".to_string()));
    }
    let mut handles: Vec<Handle<MateOneSshHandler>> = Vec::with_capacity(dial_order.len());

    for (idx, host) in dial_order.iter().enumerate() {
        let config = build_russh_config(host);
        let timeout = Duration::from_secs(host.connect_timeout_secs.clamp(3, 120));
        let handler = MateOneSshHandler::new(
            host.hostname.clone(),
            host.port,
            host.strict_host_key,
            Arc::clone(host_keys),
        );

        let mut handle = if idx == 0 {
            let addr = format!("{}:{}", host.hostname, host.port);
            let tcp = tokio::time::timeout(timeout, TcpStream::connect(&addr))
                .await
                .map_err(|_| SshError::Timeout(timeout.as_secs()))?
                .map_err(|e| SshError::ConnectionFailed(format!("tcp connect {addr}: {e}")))?;
            let _ = tcp.set_nodelay(true);
            tokio::time::timeout(timeout, client::connect_stream(config, tcp, handler))
                .await
                .map_err(|_| SshError::Timeout(timeout.as_secs()))??
        } else {
            let parent = handles.last().ok_or_else(|| {
                SshError::ConnectionFailed("missing parent jump handle".to_string())
            })?;
            let tunnel = tokio::time::timeout(
                timeout,
                parent.channel_open_direct_tcpip(&host.hostname, host.port as u32, "127.0.0.1", 0),
            )
            .await
            .map_err(|_| SshError::Timeout(timeout.as_secs()))??;
            let stream = tunnel.into_stream();
            tokio::time::timeout(timeout, client::connect_stream(config, stream, handler))
                .await
                .map_err(|_| SshError::Timeout(timeout.as_secs()))??
        };

        authenticate_handle(&mut handle, host, assets).await?;
        handles.push(handle);
    }

    Ok(handles)
}
