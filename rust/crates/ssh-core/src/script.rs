use std::time::Instant;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use mateone_ops_platform::normalize_for_remote_posix;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::SshError;
use crate::pool::SshConnectionPool;
use crate::sftp::sftp_write_text;

const DEFAULT_MAX_SCRIPT_OUTPUT: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptExecResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub truncated: bool,
    pub duration_ms: u64,
    pub script_path: String,
}

/// Safely quotes an argument for POSIX `/bin/sh`.
pub fn posix_single_quote(input: &str) -> String {
    if input.is_empty() {
        return "''".to_string();
    }
    let escaped = input.replace('\'', "'\"'\"'");
    format!("'{escaped}'")
}

/// Builds a shell invocation that executes a temporary script with cleanup on exit.
pub fn build_script_exec_command(
    script_path: &str,
    interpreter: Option<&str>,
    args: &[String],
) -> String {
    let q_path = posix_single_quote(script_path);
    let interp = interpreter
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("/bin/sh");
    let q_interp = posix_single_quote(interp);
    let q_args = args
        .iter()
        .map(|a| posix_single_quote(a))
        .collect::<Vec<_>>()
        .join(" ");
    let invoke = if q_args.is_empty() {
        format!("{q_interp} {q_path}")
    } else {
        format!("{q_interp} {q_path} {q_args}")
    };
    let trap_body = format!("rc=$?; rm -f -- {q_path}; exit $rc");
    let q_trap = posix_single_quote(&trap_body);
    // Avoid `chmod --` because BSD/macOS chmod rejects `--` and fails before execution.
    format!("trap {q_trap} EXIT; chmod 0700 {q_path} && {invoke}")
}

/// Builds a base64 upload + cleanup command fallback when SFTP is unavailable.
pub fn build_inline_script_exec_command(
    script_path: &str,
    script_lf: &str,
    interpreter: Option<&str>,
    args: &[String],
) -> String {
    let b64 = B64.encode(script_lf.as_bytes());
    let q_path = posix_single_quote(script_path);
    let exec_part = build_script_exec_command(script_path, interpreter, args);
    format!("printf '%s' '{b64}' | base64 -d > {q_path} && {exec_part}")
}

pub async fn push_and_exec_script(
    pool: &SshConnectionPool,
    host_id: &str,
    script_content: &str,
    interpreter: Option<&str>,
    args: &[String],
    timeout_secs: u64,
) -> Result<ScriptExecResult, SshError> {
    let lf_content = normalize_for_remote_posix(script_content);
    let script_path = format!("/tmp/mateone-ops-{}.sh", &Uuid::new_v4().simple().to_string()[..12]);
    let started = Instant::now();

    let cmd = match sftp_write_text(pool, host_id, &script_path, &lf_content, false).await {
        Ok(_) => build_script_exec_command(&script_path, interpreter, args),
        Err(_) => build_inline_script_exec_command(&script_path, &lf_content, interpreter, args),
    };

    let (exit_code, stdout_raw, stderr_raw, truncated) = pool
        .exec_raw(host_id, &cmd, timeout_secs.clamp(5, 300), DEFAULT_MAX_SCRIPT_OUTPUT)
        .await?;

    Ok(ScriptExecResult {
        exit_code,
        stdout: String::from_utf8_lossy(&stdout_raw).into_owned(),
        stderr: String::from_utf8_lossy(&stderr_raw).into_owned(),
        truncated,
        duration_ms: started.elapsed().as_millis() as u64,
        script_path,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_posix_args_and_wraps_with_exit_trap() {
        assert_eq!(posix_single_quote("it's ok"), "'it'\"'\"'s ok'");
        let cmd = build_script_exec_command(
            "/tmp/mateone-ops-abc.sh",
            Some("/bin/bash"),
            &["--env".into(), "prod; rm -rf /".into()],
        );
        assert!(cmd.contains("trap 'rc=$?; rm -f -- "));
        assert!(cmd.contains("exit $rc' EXIT; chmod 0700 '/tmp/mateone-ops-abc.sh'"));
        assert!(cmd.contains("'prod; rm -rf /'"));
    }

    #[test]
    fn inline_script_fallback_encodes_lf_script_in_base64() {
        let cmd = build_inline_script_exec_command(
            "/tmp/test.sh",
            "#!/bin/sh\necho ok\n",
            None,
            &[],
        );
        assert!(cmd.contains("base64 -d > '/tmp/test.sh'"));
        assert!(cmd.contains("rm -f"));
        assert!(cmd.contains("chmod 0700 '/tmp/test.sh'"));
    }
}
