use std::time::Duration;

use mateone_core::http_security::configured_local_token;
use reqwest::Method;
use serde_json::{json, Value};

use crate::jsonrpc::{McpToolCallResult, McpToolDefinition};

const SSH_SERVER_ID: &str = "mateone-ssh";

pub const SSH_MCP_TOOL_NAMES: &[&str] = &[
    "ssh_hosts_list",
    "ssh_host_connect",
    "ssh_sftp_list",
    "ssh_sftp_read",
    "ssh_sftp_write",
    "ssh_metrics_collect",
    "ssh_logs_tail",
    "ssh_service_manage",
    "ssh_containers_probe",
    "ssh_review_propose",
    "ssh_review_status",
    "ssh_script_exec",
    "ssh_batch_exec",
];

fn default_runtime_base_url() -> String {
    if let Ok(explicit) = std::env::var("MATEONE_RUNTIME_URL") {
        let trimmed = explicit.trim().trim_end_matches('/');
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let port = std::env::var("MATEONE_RUNTIME_PORT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "8082".to_string());
    format!("http://127.0.0.1:{port}")
}

/// Async bridge exposing MateOne SSH & Automated Ops capabilities as standard MCP tools.
/// All high-risk/mutating execution stays strictly behind the Adversarial Review + TOCTOU gate.
pub struct SshMcpBridge {
    runtime_base_url: String,
    http: reqwest::Client,
}

impl Default for SshMcpBridge {
    fn default() -> Self {
        Self::new()
    }
}

impl SshMcpBridge {
    pub fn new() -> Self {
        Self::with_base_url(default_runtime_base_url())
    }

    pub fn with_base_url(base_url: impl Into<String>) -> Self {
        let runtime_base_url = base_url.into().trim().trim_end_matches('/').to_string();
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(35))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            runtime_base_url,
            http,
        }
    }

    pub fn handles_tool(name: &str) -> bool {
        SSH_MCP_TOOL_NAMES.contains(&name)
    }

    pub fn list_tools(&self) -> Vec<McpToolDefinition> {
        let sid = Some(SSH_SERVER_ID.to_string());
        vec![
            McpToolDefinition {
                name: "ssh_hosts_list".to_string(),
                description: "List managed SSH host assets with status, group, and jump-host metadata (never returns plaintext secrets).".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {}
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_host_connect".to_string(),
                description: "Connect an SSH host asset (including configured JumpHost bastion chains) in the runtime connection pool.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string", "description": "Host asset ID from ssh_hosts_list" }
                    },
                    "required": ["hostId"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_sftp_list".to_string(),
                description: "List directory entries on a connected SSH host via SFTP.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string" },
                        "path": { "type": "string", "description": "Absolute POSIX directory path (e.g. /etc/nginx)" }
                    },
                    "required": ["hostId", "path"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_sftp_read".to_string(),
                description: "Read a UTF-8 remote text file via SFTP (capped at 10 MiB, reports detected line ending).".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string" },
                        "path": { "type": "string" }
                    },
                    "required": ["hostId", "path"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_sftp_write".to_string(),
                description: "Write a UTF-8 text file or script to a connected SSH host via SFTP (normalizes CRLF to LF by default).".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string" },
                        "path": { "type": "string" },
                        "content": { "type": "string" },
                        "normalizeLf": { "type": "boolean", "default": true }
                    },
                    "required": ["hostId", "path", "content"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_metrics_collect".to_string(),
                description: "Collect CPU cores, load average, memory usage, uptime, OS info, and disk mounts from a connected SSH host.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string" }
                    },
                    "required": ["hostId"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_logs_tail".to_string(),
                description: "Tail remote file, systemd journal, or Docker container logs with injection protection and token redaction.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string" },
                        "source": { "type": "string", "enum": ["file", "systemd", "docker"] },
                        "target": { "type": "string", "description": "File path, systemd unit name, or Docker container name" },
                        "lines": { "type": "integer", "minimum": 1, "maximum": 1000, "default": 100 },
                        "grep": { "type": "string" }
                    },
                    "required": ["hostId", "source", "target"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_service_manage".to_string(),
                description: "Query status or control a systemd/service unit. Mutating actions (restart/reload/stop/start) require an approved reviewId from Adversarial Review; if omitted, a review proposal is created automatically.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string" },
                        "serviceName": { "type": "string" },
                        "action": { "type": "string", "enum": ["status", "restart", "reload", "stop", "start"] },
                        "reviewId": { "type": "string", "description": "Approved Adversarial Review ticket ID for mutating actions" }
                    },
                    "required": ["hostId", "serviceName", "action"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_containers_probe".to_string(),
                description: "Inspect Docker containers and Kubernetes pod health summaries on a connected SSH host.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string" }
                    },
                    "required": ["hostId"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_review_propose".to_string(),
                description: "Submit a command or script for deterministic risk guard + independent adversarial red-team critique and suspend for human approval in the SSH Workbench.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostIds": { "type": "array", "items": { "type": "string" }, "minItems": 1 },
                        "command": { "type": "string" },
                        "title": { "type": "string" },
                        "actor": { "type": "string", "default": "agent" }
                    },
                    "required": ["hostIds", "command"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_review_status".to_string(),
                description: "List Adversarial Review proposals or check the approval decision of a specific reviewId.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "reviewId": { "type": "string", "description": "Optional reviewId to filter" }
                    }
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_script_exec".to_string(),
                description: "Upload and execute a shell script safely behind the Adversarial Review SHA-256 TOCTOU gate. If unapproved, automatically proposes a review and returns review_required with reviewId and red-team critiques.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostId": { "type": "string" },
                        "scriptContent": { "type": "string" },
                        "interpreter": { "type": "string", "default": "/bin/sh" },
                        "args": { "type": "array", "items": { "type": "string" } },
                        "timeoutSecs": { "type": "integer", "minimum": 1, "maximum": 300, "default": 60 },
                        "reviewId": { "type": "string", "description": "Approved Adversarial Review ticket ID" }
                    },
                    "required": ["hostId", "scriptContent"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "ssh_batch_exec".to_string(),
                description: "Execute a bounded command concurrently across multiple SSH hosts behind the Adversarial Review SHA-256 TOCTOU gate. If unapproved, automatically proposes a review and returns review_required.".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "hostIds": { "type": "array", "items": { "type": "string" }, "minItems": 1 },
                        "command": { "type": "string" },
                        "timeoutSecs": { "type": "integer", "minimum": 1, "maximum": 300, "default": 30 },
                        "reviewId": { "type": "string", "description": "Approved Adversarial Review ticket ID" }
                    },
                    "required": ["hostIds", "command"]
                }),
                server_id: sid,
            },
        ]
    }

    async fn request_json(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<(u16, Value), String> {
        let url = format!("{}{}", self.runtime_base_url, path);
        let mut req = self.http.request(method, &url);
        if let Some(tok) = configured_local_token() {
            let trimmed = tok.trim();
            if !trimmed.is_empty() {
                req = req.header("Authorization", format!("Bearer {trimmed}"));
            }
        }
        if let Some(payload) = body {
            req = req.json(payload);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("SSH runtime request failed ({path}): {e}"))?;
        let status = resp.status().as_u16();
        let raw = resp
            .text()
            .await
            .map_err(|e| format!("SSH runtime response read failed ({path}): {e}"))?;
        let parsed = serde_json::from_str::<Value>(&raw).unwrap_or_else(|_| json!({ "raw": raw }));
        Ok((status, parsed))
    }

    async fn propose_review_internal(
        &self,
        host_ids: Vec<String>,
        title: String,
        command: String,
        actor: &str,
    ) -> Result<Value, String> {
        let payload = json!({
            "hostIds": host_ids,
            "actor": actor,
            "title": title,
            "command": command,
        });
        let (status, val) = self
            .request_json(Method::POST, "/v1/ssh/reviews", Some(&payload))
            .await?;
        if (200..300).contains(&status) {
            Ok(val)
        } else {
            Err(extract_error_msg(status, &val))
        }
    }

    fn format_review_required(&self, proposal: &Value, reason: &str) -> McpToolCallResult {
        let review_id = proposal
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let risk = proposal
            .get("riskLevel")
            .and_then(Value::as_str)
            .unwrap_or("unknown");
        let blocked = proposal
            .get("blockedByPolicy")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let structured = json!({
            "status": "review_required",
            "reason": reason,
            "reviewId": review_id,
            "riskLevel": risk,
            "blockedByPolicy": blocked,
            "critiques": proposal.get("critiques").cloned().unwrap_or_else(|| json!([])),
            "dryRunImpact": proposal.get("dryRunImpact").cloned().unwrap_or_else(|| json!({})),
            "nextAction": "Pause and ask the user to approve, modify, or reject this proposal in MateOne SSH Workbench (/ssh). Once approved, retry with the same command and reviewId.",
        });
        let summary = format!(
            "Adversarial Review required (risk: {risk}, reviewId: {review_id}, blockedByPolicy: {blocked}). Ask the user to approve in MateOne SSH Workbench (/ssh) before retrying with reviewId."
        );
        McpToolCallResult::text(summary, Some(structured))
    }

    fn format_ok(val: Value) -> McpToolCallResult {
        let text = serde_json::to_string_pretty(&val).unwrap_or_else(|_| "{}".to_string());
        McpToolCallResult::text(text, Some(val))
    }

    pub async fn call_tool(&self, name: &str, args: Value) -> Option<McpToolCallResult> {
        if !Self::handles_tool(name) {
            return None;
        }
        let result = match name {
            "ssh_hosts_list" => self.handle_simple(Method::GET, "/v1/ssh/hosts", None).await,
            "ssh_host_connect" => {
                let Some(host_id) = non_empty_str(&args, "hostId") else {
                    return Some(McpToolCallResult::error("missing required argument: hostId"));
                };
                let path = format!("/v1/ssh/hosts/{}/connect", encode_path_segment(&host_id));
                self.handle_simple(Method::POST, &path, None).await
            }
            "ssh_sftp_list" => self.handle_simple(Method::POST, "/v1/ssh/sftp/list", Some(&args)).await,
            "ssh_sftp_read" => self.handle_simple(Method::POST, "/v1/ssh/sftp/read", Some(&args)).await,
            "ssh_sftp_write" => self.handle_simple(Method::POST, "/v1/ssh/sftp/write", Some(&args)).await,
            "ssh_metrics_collect" => {
                self.handle_simple(Method::POST, "/v1/ssh/ops/metrics", Some(&args))
                    .await
            }
            "ssh_logs_tail" => {
                self.handle_simple(Method::POST, "/v1/ssh/ops/logs", Some(&args))
                    .await
            }
            "ssh_containers_probe" => {
                self.handle_simple(Method::POST, "/v1/ssh/ops/containers", Some(&args))
                    .await
            }
            "ssh_service_manage" => self.handle_service_manage(&args).await,
            "ssh_review_propose" => self.handle_review_propose(&args).await,
            "ssh_review_status" => self.handle_review_status(&args).await,
            "ssh_script_exec" => self.handle_script_exec(&args).await,
            "ssh_batch_exec" => self.handle_batch_exec(&args).await,
            _ => return None,
        };
        Some(result)
    }

    async fn handle_simple(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> McpToolCallResult {
        match self.request_json(method, path, body).await {
            Ok((status, val)) if (200..300).contains(&status) => Self::format_ok(val),
            Ok((status, val)) => McpToolCallResult::error(extract_error_msg(status, &val)),
            Err(err) => McpToolCallResult::error(err),
        }
    }

    async fn handle_service_manage(&self, args: &Value) -> McpToolCallResult {
        let Some(host_id) = non_empty_str(args, "hostId") else {
            return McpToolCallResult::error("missing required argument: hostId");
        };
        let Some(service_name) = non_empty_str(args, "serviceName") else {
            return McpToolCallResult::error("missing required argument: serviceName");
        };
        let action = non_empty_str(args, "action").unwrap_or_else(|| "status".to_string());
        let expected_cmd = format!("systemctl {action} {service_name}");

        if action != "status" {
            let review_id = non_empty_str(args, "reviewId");
            let Some(rid) = review_id else {
                let title = format!("Service {action}: {service_name}");
                return match self
                    .propose_review_internal(vec![host_id], title, expected_cmd, "agent")
                    .await
                {
                    Ok(proposal) => self.format_review_required(
                        &proposal,
                        "mutating service action requires human approval",
                    ),
                    Err(e) => McpToolCallResult::error(e),
                };
            };

            let clearance = self.verify_service_review(&rid, &expected_cmd).await;
            if let Err(msg) = clearance {
                return McpToolCallResult::error(msg);
            }
        }

        let payload = json!({
            "hostId": host_id,
            "serviceName": service_name,
            "action": action,
            "reviewId": non_empty_str(args, "reviewId"),
        });
        self.handle_simple(Method::POST, "/v1/ssh/ops/service", Some(&payload))
            .await
    }

    async fn verify_service_review(
        &self,
        review_id: &str,
        expected_cmd: &str,
    ) -> Result<(), String> {
        let (status, val) = self.request_json(Method::GET, "/v1/ssh/reviews", None).await?;
        if !(200..300).contains(&status) {
            return Err(extract_error_msg(status, &val));
        }
        let Some(list) = val.as_array() else {
            return Err("unexpected review list payload".to_string());
        };
        let Some(item) = list
            .iter()
            .find(|r| r.get("id").and_then(Value::as_str) == Some(review_id))
        else {
            return Err(format!("review ticket not found: {review_id}"));
        };
        let st = item.get("status").and_then(Value::as_str).unwrap_or("");
        if st != "approved" && st != "modified" {
            return Err(format!(
                "review ticket {review_id} is '{st}', not approved for execution"
            ));
        }
        let proposed = item
            .get("proposedCommand")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if proposed != expected_cmd.trim() {
            return Err(format!(
                "review ticket {review_id} command mismatch (expected '{expected_cmd}')"
            ));
        }
        Ok(())
    }

    async fn handle_review_propose(&self, args: &Value) -> McpToolCallResult {
        let host_ids = extract_string_vec(args, "hostIds");
        if host_ids.is_empty() {
            return McpToolCallResult::error("missing required argument: hostIds");
        }
        let Some(command) = non_empty_str(args, "command") else {
            return McpToolCallResult::error("missing required argument: command");
        };
        let title = non_empty_str(args, "title")
            .unwrap_or_else(|| command.chars().take(48).collect());
        let actor = non_empty_str(args, "actor").unwrap_or_else(|| "agent".to_string());
        match self
            .propose_review_internal(host_ids, title, command, &actor)
            .await
        {
            Ok(val) => Self::format_ok(val),
            Err(e) => McpToolCallResult::error(e),
        }
    }

    async fn handle_review_status(&self, args: &Value) -> McpToolCallResult {
        let filter_id = non_empty_str(args, "reviewId");
        match self.request_json(Method::GET, "/v1/ssh/reviews", None).await {
            Ok((status, val)) if (200..300).contains(&status) => {
                if let Some(target_id) = filter_id {
                    let found = val.as_array().and_then(|arr| {
                        arr.iter()
                            .find(|r| r.get("id").and_then(Value::as_str) == Some(target_id.as_str()))
                            .cloned()
                    });
                    match found {
                        Some(item) => Self::format_ok(item),
                        None => McpToolCallResult::error(format!("review not found: {target_id}")),
                    }
                } else {
                    Self::format_ok(val)
                }
            }
            Ok((status, val)) => McpToolCallResult::error(extract_error_msg(status, &val)),
            Err(e) => McpToolCallResult::error(e),
        }
    }

    async fn handle_script_exec(&self, args: &Value) -> McpToolCallResult {
        let Some(host_id) = non_empty_str(args, "hostId") else {
            return McpToolCallResult::error("missing required argument: hostId");
        };
        let Some(script) = non_empty_str(args, "scriptContent") else {
            return McpToolCallResult::error("missing required argument: scriptContent");
        };
        let has_review = non_empty_str(args, "reviewId").is_some();
        match self
            .request_json(Method::POST, "/v1/ssh/scripts/exec", Some(args))
            .await
        {
            Ok((status, val)) if (200..300).contains(&status) => Self::format_ok(val),
            Ok((403, val)) if !has_review => {
                let title = format!("Script exec on {host_id}");
                let reason = extract_error_msg(403, &val);
                match self
                    .propose_review_internal(vec![host_id], title, script, "agent")
                    .await
                {
                    Ok(proposal) => self.format_review_required(&proposal, &reason),
                    Err(e) => McpToolCallResult::error(e),
                }
            }
            Ok((status, val)) => McpToolCallResult::error(extract_error_msg(status, &val)),
            Err(e) => McpToolCallResult::error(e),
        }
    }

    async fn handle_batch_exec(&self, args: &Value) -> McpToolCallResult {
        let host_ids = extract_string_vec(args, "hostIds");
        if host_ids.is_empty() {
            return McpToolCallResult::error("missing required argument: hostIds");
        }
        let Some(command) = non_empty_str(args, "command") else {
            return McpToolCallResult::error("missing required argument: command");
        };
        let has_review = non_empty_str(args, "reviewId").is_some();
        match self
            .request_json(Method::POST, "/v1/ssh/ops/batch", Some(args))
            .await
        {
            Ok((status, val)) if (200..300).contains(&status) => Self::format_ok(val),
            Ok((403, val)) if !has_review => {
                let title: String = format!("Batch: {}", command.chars().take(40).collect::<String>());
                let reason = extract_error_msg(403, &val);
                match self
                    .propose_review_internal(host_ids, title, command, "agent")
                    .await
                {
                    Ok(proposal) => self.format_review_required(&proposal, &reason),
                    Err(e) => McpToolCallResult::error(e),
                }
            }
            Ok((status, val)) => McpToolCallResult::error(extract_error_msg(status, &val)),
            Err(e) => McpToolCallResult::error(e),
        }
    }
}

fn non_empty_str(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn extract_string_vec(args: &Value, key: &str) -> Vec<String> {
    args.get(key)
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn extract_error_msg(status: u16, val: &Value) -> String {
    if let Some(msg) = val.get("error").and_then(Value::as_str) {
        return format!("HTTP {status}: {msg}");
    }
    if let Some(raw) = val.get("raw").and_then(Value::as_str) {
        return format!("HTTP {status}: {raw}");
    }
    format!("HTTP {status}")
}

fn encode_path_segment(seg: &str) -> String {
    let mut out = String::with_capacity(seg.len());
    for b in seg.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        http::StatusCode,
        routing::{get, post},
        Json, Router,
    };

    #[test]
    fn lists_all_13_mcp_safe_ssh_tools() {
        let bridge = SshMcpBridge::with_base_url("http://127.0.0.1:8082");
        let tools = bridge.list_tools();
        assert_eq!(tools.len(), 13);
        for t in &tools {
            assert!(t.name.starts_with("ssh_"));
            assert!(!t.description.is_empty());
            assert!(t.input_schema.get("type").and_then(Value::as_str) == Some("object"));
            assert!(SshMcpBridge::handles_tool(&t.name));
        }
        assert!(!SshMcpBridge::handles_tool("memory_search"));
    }

    #[tokio::test]
    async fn script_exec_403_and_service_restart_auto_propose_review() {
        let app = Router::new()
            .route(
                "/v1/ssh/hosts",
                get(|| async { Json(json!([{ "id": "h1", "name": "prod-1" }])) }),
            )
            .route(
                "/v1/ssh/scripts/exec",
                post(|| async {
                    (
                        StatusCode::FORBIDDEN,
                        Json(json!({ "error": "adversarial review required" })),
                    )
                }),
            )
            .route(
                "/v1/ssh/reviews",
                post(|Json(body): Json<Value>| async move {
                    (
                        StatusCode::CREATED,
                        Json(json!({
                            "id": "rev_mock_1",
                            "status": "pending_review",
                            "riskLevel": "critical",
                            "blockedByPolicy": false,
                            "proposedCommand": body.get("command").cloned().unwrap_or(Value::Null),
                            "critiques": [{ "title": "destructive fs" }],
                            "dryRunImpact": { "reversible": false }
                        })),
                    )
                }),
            );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let bridge = SshMcpBridge::with_base_url(format!("http://{addr}"));

        let hosts_res = bridge.call_tool("ssh_hosts_list", json!({})).await.unwrap();
        assert!(!hosts_res.is_error);
        assert!(hosts_res.content[0].text.contains("prod-1"));

        let exec_res = bridge
            .call_tool(
                "ssh_script_exec",
                json!({ "hostId": "h1", "scriptContent": "rm -rf /tmp/x && rm -rf /" }),
            )
            .await
            .unwrap();
        assert!(!exec_res.is_error);
        let structured = exec_res.structured_content.unwrap();
        assert_eq!(structured["status"], "review_required");
        assert_eq!(structured["reviewId"], "rev_mock_1");
        assert_eq!(structured["riskLevel"], "critical");

        let svc_res = bridge
            .call_tool(
                "ssh_service_manage",
                json!({ "hostId": "h1", "serviceName": "nginx", "action": "restart" }),
            )
            .await
            .unwrap();
        assert!(!svc_res.is_error);
        assert_eq!(
            svc_res.structured_content.unwrap()["status"],
            "review_required"
        );

        server.abort();
    }
}
