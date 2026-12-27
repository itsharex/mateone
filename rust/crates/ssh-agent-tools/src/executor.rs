use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use async_trait::async_trait;
use mateone_ssh_core::{SshConnectionPool, SshError};
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const DEFAULT_EXEC_TIMEOUT_SECS: u64 = 30;
pub const DEFAULT_MAX_OUTPUT_BYTES: usize = 64 * 1024;

#[derive(Debug, Error)]
pub enum OpsToolError {
    #[error("ssh error: {0}")]
    Ssh(#[from] SshError),
    #[error("invalid argument: {0}")]
    InvalidArgument(String),
    #[error("execution blocked by security guard: {0}")]
    BlockedByGuard(String),
    #[error("adversarial review required: {0}")]
    ReviewRequired(String),
    #[error("review ticket mismatch or expired: {0}")]
    InvalidReviewTicket(String),
    #[error("persistence error: {0}")]
    Persistence(String),
    #[error("lock poisoned")]
    LockPoisoned,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub truncated: bool,
    pub total_bytes: usize,
    pub duration_ms: u64,
}

/// Keeps the first half and last half of oversized output so operators always see
/// both initial context and trailing error summaries without risking OOM.
pub fn truncate_head_tail(bytes: &[u8], max_bytes: usize) -> (String, bool) {
    if max_bytes == 0 {
        return (String::new(), !bytes.is_empty());
    }
    if bytes.len() <= max_bytes {
        return (String::from_utf8_lossy(bytes).into_owned(), false);
    }
    let half = max_bytes / 2;
    let head = String::from_utf8_lossy(&bytes[..half]);
    let tail = String::from_utf8_lossy(&bytes[bytes.len() - (max_bytes - half)..]);
    let omitted = bytes.len() - max_bytes;
    (
        format!("{head}\n...[truncated {omitted} bytes]...\n{tail}"),
        true,
    )
}

#[async_trait]
pub trait RemoteCommandExecutor: Send + Sync {
    async fn exec_bounded(
        &self,
        host_id: &str,
        command: &str,
        timeout_secs: u64,
        max_output_bytes: usize,
    ) -> Result<ExecOutput, OpsToolError>;
}

pub struct PoolCommandExecutor {
    pool: Arc<SshConnectionPool>,
}

impl PoolCommandExecutor {
    pub fn new(pool: Arc<SshConnectionPool>) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl RemoteCommandExecutor for PoolCommandExecutor {
    async fn exec_bounded(
        &self,
        host_id: &str,
        command: &str,
        timeout_secs: u64,
        max_output_bytes: usize,
    ) -> Result<ExecOutput, OpsToolError> {
        let started = Instant::now();
        // Request slightly more than max_output_bytes so truncation marker is clear.
        let fetch_cap = max_output_bytes.saturating_mul(2).min(4 * 1024 * 1024);
        let (exit_code, stdout_raw, stderr_raw, remote_trunc) = self
            .pool
            .exec_raw(
                host_id,
                command,
                timeout_secs.clamp(1, 300),
                fetch_cap.max(max_output_bytes),
            )
            .await?;
        let total_bytes = stdout_raw.len() + stderr_raw.len();
        let (stdout, out_trunc) = truncate_head_tail(&stdout_raw, max_output_bytes);
        let (stderr, err_trunc) = truncate_head_tail(&stderr_raw, max_output_bytes / 2 + 256);
        Ok(ExecOutput {
            exit_code,
            stdout,
            stderr,
            truncated: remote_trunc || out_trunc || err_trunc,
            total_bytes,
            duration_ms: started.elapsed().as_millis() as u64,
        })
    }
}

#[derive(Default)]
pub struct MockCommandExecutor {
    responses: Mutex<HashMap<String, ExecOutput>>,
    default_stdout: Mutex<String>,
}

impl MockCommandExecutor {
    pub fn new(default_stdout: impl Into<String>) -> Self {
        Self {
            responses: Mutex::new(HashMap::new()),
            default_stdout: Mutex::new(default_stdout.into()),
        }
    }

    pub fn insert_response(&self, host_id: &str, output: ExecOutput) {
        if let Ok(mut g) = self.responses.lock() {
            g.insert(host_id.to_string(), output);
        }
    }
}

#[async_trait]
impl RemoteCommandExecutor for MockCommandExecutor {
    async fn exec_bounded(
        &self,
        host_id: &str,
        _command: &str,
        _timeout_secs: u64,
        max_output_bytes: usize,
    ) -> Result<ExecOutput, OpsToolError> {
        let raw = self
            .responses
            .lock()
            .map_err(|_| OpsToolError::LockPoisoned)?
            .get(host_id)
            .cloned();
        let mut out = match raw {
            Some(r) => r,
            None => {
                let d = self
                    .default_stdout
                    .lock()
                    .map_err(|_| OpsToolError::LockPoisoned)?
                    .clone();
                ExecOutput {
                    exit_code: 0,
                    total_bytes: d.len(),
                    stdout: d,
                    stderr: String::new(),
                    truncated: false,
                    duration_ms: 1,
                }
            }
        };
        let (stdout, t) = truncate_head_tail(out.stdout.as_bytes(), max_output_bytes);
        out.stdout = stdout;
        out.truncated |= t;
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn truncates_large_output_preserving_head_and_tail() {
        let mut buf = Vec::new();
        buf.extend_from_slice(b"HEAD_MARKER_");
        buf.extend(std::iter::repeat_n(b'X', 10_000));
        buf.extend_from_slice(b"_TAIL_MARKER");
        let (out, trunc) = truncate_head_tail(&buf, 200);
        assert!(trunc);
        assert!(out.starts_with("HEAD_MARKER_"));
        assert!(out.ends_with("_TAIL_MARKER"));
        assert!(out.contains("truncated"));
    }
}
