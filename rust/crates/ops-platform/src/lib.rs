#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

pub mod keyring;
pub mod line_endings;
pub mod paths;
pub mod shell;

pub use keyring::{
    CompositeSecretStore, EncryptedFileVault, MemorySecretStore, PlatformSecretError, SecretStore,
};
pub use line_endings::{
    detect_line_ending, local_line_ending, normalize_for_local_platform,
    normalize_for_remote_posix, LineEnding,
};
pub use paths::{
    join_remote_posix_path, normalize_remote_posix_path, remote_posix_parent,
    to_platform_local_path, validate_safe_remote_path, PathError,
};
pub use shell::{
    detect_default_shell, detect_platform_profile, enforce_private_file_permissions,
    is_private_file_secure, PlatformOs, PlatformProfile, TerminalShortcuts,
};
