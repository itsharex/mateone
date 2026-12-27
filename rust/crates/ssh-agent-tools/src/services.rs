use std::sync::OnceLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::executor::{ExecOutput, OpsToolError, RemoteCommandExecutor};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ServiceAction {
    Status,
    Start,
    Stop,
    Restart,
    Reload,
}

impl ServiceAction {
    pub fn as_str(self) -> &'static str {
        match self {
            ServiceAction::Status => "status",
            ServiceAction::Start => "start",
            ServiceAction::Stop => "stop",
            ServiceAction::Restart => "restart",
            ServiceAction::Reload => "reload",
        }
    }
}

fn service_name_regex() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9_.@-]+$").ok())
        .as_ref()
}

pub fn validate_service_name(name: &str) -> Result<String, OpsToolError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err(OpsToolError::InvalidArgument("invalid service name length".to_string()));
    }
    if !service_name_regex().is_some_and(|re| re.is_match(trimmed)) {
        return Err(OpsToolError::InvalidArgument(format!(
            "service name contains disallowed characters: {trimmed}"
        )));
    }
    Ok(trimmed.to_string())
}

pub fn build_service_command(service_name: &str, action: ServiceAction) -> Result<String, OpsToolError> {
    let clean = validate_service_name(service_name)?;
    let verb = action.as_str();
    let suffix = if action == ServiceAction::Status {
        " --no-pager"
    } else {
        ""
    };
    Ok(format!(
        "if command -v systemctl >/dev/null 2>&1; then systemctl {verb} {clean}{suffix}; \
         elif command -v service >/dev/null 2>&1; then service {clean} {verb}; \
         elif command -v launchctl >/dev/null 2>&1; then launchctl list | grep -F {clean} || true; \
         else echo 'no supported service manager found' >&2; exit 127; fi"
    ))
}

pub async fn manage_remote_service(
    exec: &dyn RemoteCommandExecutor,
    host_id: &str,
    service_name: &str,
    action: ServiceAction,
) -> Result<ExecOutput, OpsToolError> {
    let cmd = build_service_command(service_name, action)?;
    exec.exec_bounded(host_id, &cmd, 30, 32 * 1024).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strictly_rejects_service_name_injection() {
        assert!(validate_service_name("nginx.service").is_ok());
        assert!(validate_service_name("app@prod-1").is_ok());
        assert!(validate_service_name("nginx;id").is_err());
        assert!(validate_service_name("nginx$(whoami)").is_err());
        assert!(validate_service_name("../etc/passwd").is_err());
    }
}
