use std::path::{Path, PathBuf};

use thiserror::Error;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum PathError {
    #[error("path must not be empty")]
    Empty,
    #[error("path contains null byte")]
    NullByte,
    #[error("path traversal outside root is not allowed: {0}")]
    Traversal(String),
}

/// Normalizes a remote POSIX path using `/` separators, collapsing `.` and redundant slashes
/// and resolving safe `..` segments without escaping above `/`.
pub fn normalize_remote_posix_path(raw: &str) -> Result<String, PathError> {
    if raw.contains('\0') {
        return Err(PathError::NullByte);
    }
    let replaced = raw.trim().replace('\\', "/");
    if replaced.is_empty() {
        return Err(PathError::Empty);
    }
    let is_abs = replaced.starts_with('/');
    let mut stack: Vec<&str> = Vec::new();
    for seg in replaced.split('/') {
        match seg {
            "" | "." => continue,
            ".." => {
                if !stack.is_empty() && stack.last().copied() != Some("..") {
                    stack.pop();
                } else if !is_abs {
                    stack.push("..");
                }
            }
            other => stack.push(other),
        }
    }
    if is_abs {
        if stack.is_empty() {
            Ok("/".to_string())
        } else {
            Ok(format!("/{}", stack.join("/")))
        }
    } else if stack.is_empty() {
        Ok(".".to_string())
    } else {
        Ok(stack.join("/"))
    }
}

/// Validates that a relative or nested path does not escape its base root via `..`.
pub fn validate_safe_remote_path(base: &str, candidate: &str) -> Result<String, PathError> {
    let norm_base = normalize_remote_posix_path(base)?;
    if candidate.contains('\0') {
        return Err(PathError::NullByte);
    }
    let trimmed = candidate.trim().replace('\\', "/");
    if trimmed.is_empty() {
        return Ok(norm_base);
    }
    let combined = if trimmed.starts_with('/') {
        normalize_remote_posix_path(&trimmed)?
    } else if norm_base == "/" {
        normalize_remote_posix_path(&format!("/{trimmed}"))?
    } else {
        normalize_remote_posix_path(&format!("{norm_base}/{trimmed}"))?
    };

    if norm_base == "/" {
        return Ok(combined);
    }
    let prefix = format!("{norm_base}/");
    if combined == norm_base || combined.starts_with(&prefix) {
        Ok(combined)
    } else {
        Err(PathError::Traversal(candidate.to_string()))
    }
}

pub fn join_remote_posix_path(base: &str, child: &str) -> Result<String, PathError> {
    let norm_base = normalize_remote_posix_path(base)?;
    let child_clean = child.trim().replace('\\', "/");
    if child_clean.is_empty() {
        return Ok(norm_base);
    }
    if child_clean.starts_with('/') {
        return normalize_remote_posix_path(&child_clean);
    }
    let joined = if norm_base == "/" {
        format!("/{child_clean}")
    } else {
        format!("{norm_base}/{child_clean}")
    };
    normalize_remote_posix_path(&joined)
}

pub fn remote_posix_parent(path: &str) -> Result<String, PathError> {
    let norm = normalize_remote_posix_path(path)?;
    if norm == "/" || norm == "." {
        return Ok(norm);
    }
    match norm.rfind('/') {
        Some(0) => Ok("/".to_string()),
        Some(idx) => Ok(norm[..idx].to_string()),
        None => Ok(".".to_string()),
    }
}

/// Converts a POSIX-style relative path into a local OS `PathBuf` with native separators.
pub fn to_platform_local_path(base: &Path, relative_posix: &str) -> Result<PathBuf, PathError> {
    let norm = normalize_remote_posix_path(relative_posix)?;
    if norm.starts_with('/') || norm.split('/').any(|s| s == "..") {
        return Err(PathError::Traversal(relative_posix.to_string()));
    }
    let mut out = base.to_path_buf();
    for seg in norm.split('/') {
        if !seg.is_empty() && seg != "." {
            out.push(seg);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_guards_remote_posix_paths() {
        assert_eq!(normalize_remote_posix_path("/var//log/../lib/./nginx"), Ok("/var/lib/nginx".into()));
        assert_eq!(normalize_remote_posix_path("\\etc\\ssh\\sshd_config"), Ok("/etc/ssh/sshd_config".into()));
        assert_eq!(normalize_remote_posix_path("/../../etc"), Ok("/etc".into()));
        assert_eq!(join_remote_posix_path("/srv/app/", "scripts/deploy.sh"), Ok("/srv/app/scripts/deploy.sh".into()));
        assert_eq!(remote_posix_parent("/srv/app/run.sh"), Ok("/srv/app".into()));
        assert_eq!(remote_posix_parent("/etc"), Ok("/".into()));
        assert!(validate_safe_remote_path("/srv/app", "../../etc/passwd").is_err());
        assert_eq!(validate_safe_remote_path("/srv/app", "sub/file.txt"), Ok("/srv/app/sub/file.txt".into()));
    }
}
