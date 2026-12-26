#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

pub mod error;
pub mod model;
pub mod vault;

pub use error::SshError;
pub use model::{
    AuthMethod, HostConnectionStatus, HostKeyDecision, HostKeyRecord, PortForwardKind,
    PortForwardSpec, SshHostAsset, UpsertHostRequest,
};
pub use vault::{
    compute_host_key_fingerprint, format_host_key_id, parse_openssh_config, HostAssetStore,
    HostKeyStore,
};
