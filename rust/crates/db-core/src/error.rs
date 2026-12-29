use thiserror::Error;

#[derive(Debug, Error)]
pub enum DbError {
    #[error("database connection not found: {0}")]
    NotFound(String),

    #[error("invalid DSN or connection input: {0}")]
    InvalidDsn(String),

    #[error("connection failed: {0}")]
    ConnectionFailed(String),

    #[error("authentication failed: {0}")]
    AuthFailed(String),

    #[error("operation timed out after {0}s")]
    Timeout(u64),

    #[error("unsupported database engine for wire execution: {0}")]
    UnsupportedEngine(String),

    #[error("SSH tunnel failed: {0}")]
    SshTunnelFailed(String),

    #[error("query failed: {0}")]
    QueryFailed(String),

    #[error("read-only lock rejected mutating operation: {0}")]
    ReadOnlyRejected(String),

    #[error("secret vault error: {0}")]
    Vault(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}
