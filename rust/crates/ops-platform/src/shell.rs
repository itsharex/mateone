use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlatformOs {
    Macos,
    Windows,
    Linux,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalShortcuts {
    pub copy: &'static str,
    pub paste: &'static str,
    pub search: &'static str,
    pub new_tab: &'static str,
    pub close_tab: &'static str,
    pub split_pane: &'static str,
    pub save_file: &'static str,
    pub submit_review: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformProfile {
    pub os: PlatformOs,
    pub path_separator: &'static str,
    pub line_ending: &'static str,
    pub default_shell: String,
    pub credential_backend: &'static str,
    pub shortcuts: TerminalShortcuts,
}

pub fn current_os() -> PlatformOs {
    if cfg!(target_os = "macos") {
        PlatformOs::Macos
    } else if cfg!(target_os = "windows") {
        PlatformOs::Windows
    } else if cfg!(target_os = "linux") {
        PlatformOs::Linux
    } else {
        PlatformOs::Other
    }
}

pub fn detect_default_shell() -> String {
    if cfg!(windows) {
        if let Ok(comspec) = std::env::var("COMSPEC") {
            if !comspec.trim().is_empty() {
                return comspec;
            }
        }
        return "powershell.exe".to_string();
    }
    if let Ok(shell) = std::env::var("SHELL") {
        if !shell.trim().is_empty() {
            return shell;
        }
    }
    if cfg!(target_os = "macos") {
        "/bin/zsh".to_string()
    } else {
        "/bin/bash".to_string()
    }
}

pub fn detect_platform_profile() -> PlatformProfile {
    let os = current_os();
    let (shortcuts, credential_backend) = match os {
        PlatformOs::Macos => (
            TerminalShortcuts {
                copy: "Cmd+C",
                paste: "Cmd+V",
                search: "Cmd+F",
                new_tab: "Cmd+T",
                close_tab: "Cmd+W",
                split_pane: "Cmd+D",
                save_file: "Cmd+S",
                submit_review: "Cmd+Enter",
            },
            "macos-keychain+aes-gcm-vault",
        ),
        PlatformOs::Windows => (
            TerminalShortcuts {
                copy: "Ctrl+Shift+C",
                paste: "Ctrl+Shift+V",
                search: "Ctrl+Shift+F",
                new_tab: "Ctrl+Shift+T",
                close_tab: "Ctrl+Shift+W",
                split_pane: "Ctrl+Shift+D",
                save_file: "Ctrl+S",
                submit_review: "Ctrl+Enter",
            },
            "windows-credential-manager+aes-gcm-vault",
        ),
        _ => (
            TerminalShortcuts {
                copy: "Ctrl+Shift+C",
                paste: "Ctrl+Shift+V",
                search: "Ctrl+Shift+F",
                new_tab: "Ctrl+Shift+T",
                close_tab: "Ctrl+Shift+W",
                split_pane: "Ctrl+Shift+D",
                save_file: "Ctrl+S",
                submit_review: "Ctrl+Enter",
            },
            "aes-gcm-argon2id-vault",
        ),
    };

    PlatformProfile {
        os,
        path_separator: if cfg!(windows) { "\\" } else { "/" },
        line_ending: if cfg!(windows) { "crlf" } else { "lf" },
        default_shell: detect_default_shell(),
        credential_backend,
        shortcuts,
    }
}

/// Applies strict owner-only permissions (`0600`) to sensitive files on Unix platforms.
pub fn enforce_private_file_permissions(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = std::fs::Permissions::from_mode(0o600);
        std::fs::set_permissions(path, perms)?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

/// Returns true if the file has no group/other read/write bits on Unix.
pub fn is_private_file_secure(path: &Path) -> std::io::Result<bool> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(path)?.permissions().mode();
        Ok((mode & 0o077) == 0)
    }
    #[cfg(not(unix))]
    {
        Ok(path.exists())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_profile_and_enforces_private_perms() {
        let profile = detect_platform_profile();
        assert!(!profile.default_shell.is_empty());
        assert!(!profile.shortcuts.copy.is_empty());

        let path = std::env::temp_dir().join(format!("mateone_perm_test_{}.tmp", std::process::id()));
        let _ = std::fs::write(&path, b"secret-test");
        enforce_private_file_permissions(&path).ok();
        let secure = is_private_file_secure(&path).unwrap_or(false);
        let _ = std::fs::remove_file(&path);
        assert!(secure);
    }
}
