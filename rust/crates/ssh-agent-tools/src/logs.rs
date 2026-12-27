use std::sync::OnceLock;

use mateone_ssh_core::posix_single_quote;
use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::executor::{OpsToolError, RemoteCommandExecutor};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogSourceKind {
    File,
    Systemd,
    Docker,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TailLogsRequest {
    pub host_id: String,
    pub source: LogSourceKind,
    pub target: String,
    #[serde(default = "default_lines")]
    pub lines: usize,
    #[serde(default)]
    pub grep: Option<String>,
}

fn default_lines() -> usize {
    100
}

fn safe_unit_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9_.@:/-]+$").ok())
        .as_ref()
}

fn redact_log_tokens(text: &str) -> String {
    static RES: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    let rules = RES.get_or_init(|| {
        [
            (
                r#"(?i)(authorization\s*[:=]\s*(?:bearer|basic|token)\s+)[^\s"',;]+"#,
                "${1}[REDACTED]",
            ),
            (
                r#"(?i)(authorization\s*[:=]\s*)[^\s"',;]+"#,
                "${1}[REDACTED]",
            ),
            (
                r"\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,})\b",
                "[REDACTED_TOKEN]",
            ),
            (
                r#"(?i)(token|password|passwd|passphrase|secret|api[_-]?key)\s*[:=]\s*([^\s'"&;]+)"#,
                "${1}=[REDACTED]",
            ),
        ]
        .iter()
        .filter_map(|(pat, rep)| Regex::new(pat).ok().map(|r| (r, *rep)))
        .collect()
    });
    let mut out = text.to_string();
    for (re, rep) in rules {
        out = re.replace_all(&out, *rep).into_owned();
    }
    out
}

pub fn build_tail_logs_command(req: &TailLogsRequest) -> Result<String, OpsToolError> {
    let target = req.target.trim();
    if target.is_empty() {
        return Err(OpsToolError::InvalidArgument("log target is required".to_string()));
    }
    let lines = req.lines.clamp(1, 2000);
    let base = match req.source {
        LogSourceKind::File => format!("tail -n {lines} -- {}", posix_single_quote(target)),
        LogSourceKind::Systemd => {
            if !safe_unit_regex().is_some_and(|re| re.is_match(target)) {
                return Err(OpsToolError::InvalidArgument(format!(
                    "invalid systemd unit name: {target}"
                )));
            }
            format!("journalctl -u {} -n {lines} --no-pager", posix_single_quote(target))
        }
        LogSourceKind::Docker => {
            if !safe_unit_regex().is_some_and(|re| re.is_match(target)) {
                return Err(OpsToolError::InvalidArgument(format!(
                    "invalid docker container name: {target}"
                )));
            }
            format!("docker logs --tail {lines} -- {}", posix_single_quote(target))
        }
    };

    if let Some(pattern) = req.grep.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Ok(format!("{base} | grep -F -- {}", posix_single_quote(pattern)))
    } else {
        Ok(base)
    }
}

pub async fn tail_remote_logs(
    exec: &dyn RemoteCommandExecutor,
    req: &TailLogsRequest,
) -> Result<String, OpsToolError> {
    let cmd = build_tail_logs_command(req)?;
    let out = exec.exec_bounded(&req.host_id, &cmd, 20, 64 * 1024).await?;
    Ok(redact_log_tokens(&out.stdout))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_safe_log_commands_and_blocks_unit_injection() {
        let ok = build_tail_logs_command(&TailLogsRequest {
            host_id: "h1".into(),
            source: LogSourceKind::Systemd,
            target: "nginx.service".into(),
            lines: 50,
            grep: Some("502".into()),
        })
        .unwrap();
        assert!(ok.contains("journalctl -u 'nginx.service' -n 50 --no-pager | grep -F -- '502'"));

        let bad = build_tail_logs_command(&TailLogsRequest {
            host_id: "h1".into(),
            source: LogSourceKind::Systemd,
            target: "nginx; rm -rf /".into(),
            lines: 50,
            grep: None,
        });
        assert!(matches!(bad, Err(OpsToolError::InvalidArgument(_))));

        assert!(!redact_log_tokens("api_key=abc123456").contains("abc123456"));
        let bearer = redact_log_tokens("DEBUG Authorization: Bearer sk-live-secret-99887766 request=/api/billing");
        assert!(!bearer.contains("sk-live-secret-99887766"), "bearer token leaked: {bearer}");
        assert!(bearer.contains("[REDACTED]"));
        let raw_key = redact_log_tokens("leak sk-live-secret-99887766 end");
        assert!(!raw_key.contains("sk-live-secret-99887766"), "raw sk token leaked: {raw_key}");
    }
}
