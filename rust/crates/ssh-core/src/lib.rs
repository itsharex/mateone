#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

pub mod client;
pub mod error;
pub mod jump;
pub mod model;
pub mod pool;
pub mod pty;
pub mod vault;

pub use client::{dial_chain, expand_tilde, MateOneSshHandler};
pub use error::SshError;
pub use jump::{resolve_dial_order, ReconnectPolicy};
pub use model::{
    AuthMethod, HostConnectionStatus, HostKeyDecision, HostKeyRecord, PortForwardKind,
    PortForwardSpec, SshHostAsset, UpsertHostRequest,
};
pub use pool::{PooledConnection, SshConnectionPool};
pub use pty::{
    MicroBatcher, PtyInput, PtySessionManager, PtySessionMeta, PtyStreamBatch,
    DEFAULT_MICRO_BATCH_MS, MAX_BATCH_BYTES,
};
pub use vault::{
    compute_host_key_fingerprint, format_host_key_id, parse_openssh_config, HostAssetStore,
    HostKeyStore,
};
