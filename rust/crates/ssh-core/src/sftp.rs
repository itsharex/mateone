use std::time::Duration;

use mateone_ops_platform::{
    detect_line_ending, join_remote_posix_path, normalize_for_remote_posix,
    normalize_remote_posix_path, LineEnding,
};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};

use crate::error::SshError;
use crate::pool::SshConnectionPool;

pub const MAX_INLINE_EDITOR_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_BINARY_TRANSFER_BYTES: u64 = 25 * 1024 * 1024;
pub const SFTP_OP_TIMEOUT: Duration = Duration::from_secs(30);

async fn with_sftp_timeout<T, F>(label: &str, fut: F) -> Result<T, SshError>
where
    F: std::future::Future<Output = Result<T, SshError>>,
{
    tokio::time::timeout(SFTP_OP_TIMEOUT, fut)
        .await
        .map_err(|_| SshError::Sftp(format!("{label} timed out after {}s", SFTP_OP_TIMEOUT.as_secs())))?
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteFileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub permissions: String,
    pub modified_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteFileContent {
    pub path: String,
    pub content: String,
    pub line_ending: LineEnding,
    pub size_bytes: u64,
    pub had_bom: bool,
}

async fn open_sftp(pool: &SshConnectionPool, host_id: &str) -> Result<SftpSession, SshError> {
    with_sftp_timeout("open_sftp", async {
        let conn = pool
            .get(host_id)
            .await
            .ok_or_else(|| SshError::ConnectionFailed(format!("host {host_id} is not connected")))?;
        let channel = conn.open_sftp_channel().await?;
        SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| SshError::Sftp(format!("sftp init failed: {e}")))
    })
    .await
}

fn format_unix_mode(perm: Option<u32>, is_dir: bool) -> String {
    let mode = perm.unwrap_or(if is_dir { 0o755 } else { 0o644 });
    format!("{:04o}", mode & 0o7777)
}

pub async fn sftp_list_dir(
    pool: &SshConnectionPool,
    host_id: &str,
    dir_path: &str,
) -> Result<Vec<RemoteFileEntry>, SshError> {
    let sftp = open_sftp(pool, host_id).await?;
    let trimmed = dir_path.trim();
    let norm_dir = if trimmed.is_empty() || trimmed == "~" || trimmed == "." {
        match with_sftp_timeout("canonicalize", async {
            sftp.canonicalize(".")
                .await
                .map_err(|e| SshError::Sftp(format!("canonicalize .: {e}")))
        })
        .await
        {
            Ok(home) => normalize_remote_posix_path(&home).unwrap_or_else(|_| "/".to_string()),
            Err(_) => "/".to_string(),
        }
    } else {
        normalize_remote_posix_path(trimmed)?
    };
    let entries = with_sftp_timeout("read_dir", async {
        sftp.read_dir(&norm_dir)
            .await
            .map_err(|e| SshError::Sftp(format!("read_dir {norm_dir}: {e}")))
    })
    .await?;

    let mut out = Vec::new();
    for entry in entries {
        let name = entry.file_name();
        if name == "." || name == ".." {
            continue;
        }
        let meta = entry.metadata();
        let is_dir = meta.is_dir();
        let is_symlink = meta.is_symlink();
        let full_path = join_remote_posix_path(&norm_dir, &name)?;
        let modified_ms = meta.mtime.map(|s| i64::from(s) * 1000);
        out.push(RemoteFileEntry {
            name,
            path: full_path,
            is_dir,
            is_symlink,
            size: meta.size.unwrap_or(0),
            permissions: format_unix_mode(meta.permissions, is_dir),
            modified_ms,
        });
    }
    let _ = sftp.close().await;
    out.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });
    Ok(out)
}

pub fn decode_remote_text_owned(bytes: Vec<u8>) -> Result<(String, LineEnding, bool), SshError> {
    let size = bytes.len() as u64;
    if size > MAX_INLINE_EDITOR_BYTES {
        return Err(SshError::FileTooLarge {
            size,
            max: MAX_INLINE_EDITOR_BYTES,
        });
    }
    let raw = String::from_utf8(bytes)
        .map_err(|_| SshError::Sftp("file is not valid UTF-8 text".to_string()))?;
    let had_bom = raw.starts_with('\u{feff}');
    let stripped = if had_bom {
        raw.strip_prefix('\u{feff}').unwrap_or(&raw).to_string()
    } else {
        raw
    };
    let ending = detect_line_ending(&stripped);
    Ok((stripped, ending, had_bom))
}

pub fn decode_remote_text(bytes: &[u8]) -> Result<(String, LineEnding, bool), SshError> {
    let size = bytes.len() as u64;
    if size > MAX_INLINE_EDITOR_BYTES {
        return Err(SshError::FileTooLarge {
            size,
            max: MAX_INLINE_EDITOR_BYTES,
        });
    }
    decode_remote_text_owned(bytes.to_vec())
}

pub async fn sftp_read_text(
    pool: &SshConnectionPool,
    host_id: &str,
    file_path: &str,
) -> Result<RemoteFileContent, SshError> {
    let norm = normalize_remote_posix_path(file_path)?;
    let sftp = open_sftp(pool, host_id).await?;
    let meta = with_sftp_timeout("metadata", async {
        sftp.metadata(&norm)
            .await
            .map_err(|e| SshError::Sftp(format!("stat {norm}: {e}")))
    })
    .await?;
    let size = meta.size.unwrap_or(0);
    if size > MAX_INLINE_EDITOR_BYTES {
        let _ = sftp.close().await;
        return Err(SshError::FileTooLarge {
            size,
            max: MAX_INLINE_EDITOR_BYTES,
        });
    }
    let bytes = with_sftp_timeout("read", async {
        sftp.read(&norm)
            .await
            .map_err(|e| SshError::Sftp(format!("read {norm}: {e}")))
    })
    .await?;
    let _ = sftp.close().await;
    let size_bytes = bytes.len() as u64;
    let (content, line_ending, had_bom) = decode_remote_text_owned(bytes)?;
    Ok(RemoteFileContent {
        path: norm,
        content,
        line_ending,
        size_bytes,
        had_bom,
    })
}

pub async fn sftp_write_text(
    pool: &SshConnectionPool,
    host_id: &str,
    file_path: &str,
    content: &str,
    normalize_lf: bool,
) -> Result<u64, SshError> {
    let norm = normalize_remote_posix_path(file_path)?;
    let payload = if normalize_lf {
        normalize_for_remote_posix(content)
    } else {
        content.to_string()
    };
    let bytes = payload.as_bytes();
    if bytes.len() as u64 > MAX_INLINE_EDITOR_BYTES {
        return Err(SshError::FileTooLarge {
            size: bytes.len() as u64,
            max: MAX_INLINE_EDITOR_BYTES,
        });
    }
    let sftp = open_sftp(pool, host_id).await?;
    let res = with_sftp_timeout("write", async {
        sftp.write(&norm, bytes)
            .await
            .map_err(|e| SshError::Sftp(format!("write {norm}: {e}")))
    })
    .await;
    let _ = sftp.close().await;
    res?;
    Ok(bytes.len() as u64)
}

pub async fn sftp_mkdir(
    pool: &SshConnectionPool,
    host_id: &str,
    dir_path: &str,
) -> Result<String, SshError> {
    let norm = normalize_remote_posix_path(dir_path)?;
    let sftp = open_sftp(pool, host_id).await?;
    let res = with_sftp_timeout("mkdir", async {
        sftp.create_dir(&norm)
            .await
            .map_err(|e| SshError::Sftp(format!("mkdir {norm}: {e}")))
    })
    .await;
    let _ = sftp.close().await;
    res?;
    Ok(norm)
}

pub async fn sftp_remove(
    pool: &SshConnectionPool,
    host_id: &str,
    target_path: &str,
    is_dir: bool,
) -> Result<(), SshError> {
    let norm = normalize_remote_posix_path(target_path)?;
    if norm == "/" {
        return Err(SshError::InvalidConfig("refusing to remove root directory /".to_string()));
    }
    let sftp = open_sftp(pool, host_id).await?;
    let res = with_sftp_timeout("remove", async {
        if is_dir {
            sftp.remove_dir(&norm).await
        } else {
            sftp.remove_file(&norm).await
        }
        .map_err(|e| SshError::Sftp(format!("remove {norm}: {e}")))
    })
    .await;
    let _ = sftp.close().await;
    res
}

pub async fn sftp_rename(
    pool: &SshConnectionPool,
    host_id: &str,
    old_path: &str,
    new_path: &str,
) -> Result<(), SshError> {
    let old_norm = normalize_remote_posix_path(old_path)?;
    let new_norm = normalize_remote_posix_path(new_path)?;
    let sftp = open_sftp(pool, host_id).await?;
    let res = with_sftp_timeout("rename", async {
        sftp.rename(&old_norm, &new_norm)
            .await
            .map_err(|e| SshError::Sftp(format!("rename {old_norm} -> {new_norm}: {e}")))
    })
    .await;
    let _ = sftp.close().await;
    res
}

pub async fn sftp_read_bytes(
    pool: &SshConnectionPool,
    host_id: &str,
    file_path: &str,
) -> Result<Vec<u8>, SshError> {
    let norm = normalize_remote_posix_path(file_path)?;
    let sftp = open_sftp(pool, host_id).await?;
    let meta = with_sftp_timeout("metadata", async {
        sftp.metadata(&norm)
            .await
            .map_err(|e| SshError::Sftp(format!("stat {norm}: {e}")))
    })
    .await?;
    let size = meta.size.unwrap_or(0);
    if size > MAX_BINARY_TRANSFER_BYTES {
        let _ = sftp.close().await;
        return Err(SshError::FileTooLarge {
            size,
            max: MAX_BINARY_TRANSFER_BYTES,
        });
    }
    let bytes = with_sftp_timeout("read_bytes", async {
        sftp.read(&norm)
            .await
            .map_err(|e| SshError::Sftp(format!("read {norm}: {e}")))
    })
    .await;
    let _ = sftp.close().await;
    bytes
}

pub async fn sftp_write_bytes(
    pool: &SshConnectionPool,
    host_id: &str,
    file_path: &str,
    bytes: &[u8],
) -> Result<u64, SshError> {
    let size = bytes.len() as u64;
    if size > MAX_BINARY_TRANSFER_BYTES {
        return Err(SshError::FileTooLarge {
            size,
            max: MAX_BINARY_TRANSFER_BYTES,
        });
    }
    let norm = normalize_remote_posix_path(file_path)?;
    let sftp = open_sftp(pool, host_id).await?;
    let res = with_sftp_timeout("write_bytes", async {
        sftp.write(&norm, bytes)
            .await
            .map_err(|e| SshError::Sftp(format!("write {norm}: {e}")))
    })
    .await;
    let _ = sftp.close().await;
    res?;
    Ok(size)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_with_bom_and_detects_crlf() {
        let raw = "\u{feff}line1\r\nline2\r\n".as_bytes();
        let (text, ending, bom) = decode_remote_text(raw).unwrap();
        assert!(bom);
        assert_eq!(ending, LineEnding::Crlf);
        assert_eq!(text, "line1\r\nline2\r\n");
    }

    #[test]
    fn rejects_oversized_text_payload() {
        let big = vec![b'x'; (MAX_INLINE_EDITOR_BYTES + 1) as usize];
        assert!(matches!(decode_remote_text(&big), Err(SshError::FileTooLarge { .. })));
    }

    #[test]
    fn binary_transfer_limit_is_25_mib() {
        assert_eq!(MAX_BINARY_TRANSFER_BYTES, 25 * 1024 * 1024);
    }
}
