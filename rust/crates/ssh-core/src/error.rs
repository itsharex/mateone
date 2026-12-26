use mateone_ops_platform::{PathError, PlatformSecretError};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum SshError {
    #[error("host not found: {0}")]
    HostNotFound(String),
    #[error("invalid host configuration: {0}")]
    InvalidConfig(String),
    #[error("jump host cycle detected: {0}")]
    JumpCycle(String),
    #[error("jump host target not found: {0}")]
    JumpHostMissing(String),
    #[error("host key mismatch for {host} (expected {expected}, received {received})")]
    HostKeyMismatch {
        host: String,
        expected: String,
        received: String,
    },
    #[error("authentication failed for {0}")]
    AuthFailed(String),
    #[error("connection failed: {0}")]
    ConnectionFailed(String),
    #[error("connection timed out after {0}s")]
    Timeout(u64),
    #[error("session not found: {0}")]
    SessionNotFound(String),
    #[error("command execution failed: {0}")]
    ExecFailed(String),
    #[error("sftp error: {0}")]
    Sftp(String),
    #[error("file exceeds maximum inline editor size ({size} > {max} bytes)")]
    FileTooLarge { size: u64, max: u64 },
    #[error("path error: {0}")]
    Path(#[from] PathError),
    #[error("secret store error: {0}")]
    Secret(#[from] PlatformSecretError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("serialization error: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("internal lock poisoned")]
    LockPoisoned,
}
