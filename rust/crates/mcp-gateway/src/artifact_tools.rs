use std::time::Duration;

use mateone_core::http_security::configured_local_token;
use reqwest::Method;
use serde_json::{json, Value};

use crate::jsonrpc::{McpToolCallResult, McpToolDefinition};

const ARTIFACT_SERVER_ID: &str = "mateone-artifacts";

pub const ARTIFACT_MCP_TOOL_NAMES: &[&str] = &[
    "artifact_publish",
    "artifact_read",
    "artifact_list",
    "artifact_diff",
    "artifact_delete",
    "artifact_data",
    "artifact_comments",
    "artifact_check",
    "artifact_share",
    "artifact_templates",
    "artifact_blender_compile",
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

/// Built-in MCP bridge exposing MateOne Artifacts & 3D/Blender Studio tools to every Agent.
pub struct ArtifactMcpBridge {
    runtime_base_url: String,
    http: reqwest::Client,
}

impl Default for ArtifactMcpBridge {
    fn default() -> Self {
        Self::new()
    }
}

impl ArtifactMcpBridge {
    pub fn new() -> Self {
        Self::with_base_url(default_runtime_base_url())
    }

    pub fn with_base_url(base_url: impl Into<String>) -> Self {
        let runtime_base_url = base_url.into().trim().trim_end_matches('/').to_string();
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            runtime_base_url,
            http,
        }
    }

    pub fn handles_tool(name: &str) -> bool {
        ARTIFACT_MCP_TOOL_NAMES.contains(&name)
    }

    pub fn list_tools(&self) -> Vec<McpToolDefinition> {
        let sid = Some(ARTIFACT_SERVER_ID.to_string());
        vec![
            McpToolDefinition {
                name: "artifact_publish".into(),
                description: "Publish a new versioned Artifact (HTML app, report, chart, diagram, slides, 3D WebGL scene, or Blender artifact) or append a new version to an existing artifact. Always prefer publishing rich interactive deliverables here instead of dumping raw HTML into chat.".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "id": { "type": "string", "description": "Existing artifact ID to update with a new version; omit to create new." },
                        "baseVersion": { "type": "integer", "description": "Optional optimistic concurrency guard against latest version." },
                        "html": { "type": "string", "description": "Full HTML document for index.html." },
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "kind": { "type": "string", "enum": ["web","react","docs","slides","motion","design","sheets","data","whiteboard","scene3d","blender"] },
                        "label": { "type": "string", "description": "Short version changelog label." },
                        "folder": { "type": "string" },
                        "pinned": { "type": "boolean" },
                        "files": { "type": "object", "description": "Map of relative path -> {mode:'text',content} | {mode:'base64',data} | {mode:'delete'}." },
                        "edits": { "type": "array", "description": "Surgical search-and-replace patches [{path,oldText,newText,replaceAll?}]." },
                        "capabilities": { "type": "object", "description": "Declared runtime capabilities (db, user, downloads, comments, assets, room)." }
                    }
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_read".into(),
                description: "Read an artifact's metadata, version list, storage stats, audit summary, open comments, or a specific file's source.".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "id": { "type": "string" },
                        "path": { "type": "string", "description": "Optional relative file path (e.g. index.html, build_scene.py)." },
                        "version": { "type": "integer", "description": "Optional version number; defaults to latest." }
                    },
                    "required": ["id"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_list".into(),
                description: "List artifacts newest-first (pinned first), optionally filtering by search query, kind (including '3d'), folder, or shared status.".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "query": { "type": "string" },
                        "kind": { "type": "string" },
                        "folder": { "type": "string" },
                        "shared": { "type": "boolean" },
                        "pinned": { "type": "boolean" },
                        "limit": { "type": "integer" }
                    }
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_diff".into(),
                description: "Compute a per-file unified line diff between two versions of an artifact.".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "id": { "type": "string" },
                        "from": { "type": "integer" },
                        "to": { "type": "integer" }
                    },
                    "required": ["id", "from", "to"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_delete".into(),
                description: "Delete an artifact and all its versions, or delete a single uploaded asset if assetId is provided.".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "id": { "type": "string" },
                        "assetId": { "type": "string" }
                    },
                    "required": ["id"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_data".into(),
                description: "Read or mutate an artifact's persistent key-value JSON database (get, list, query, set, update, delete, dump).".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "id": { "type": "string" },
                        "op": { "type": "string", "enum": ["get","list","query","set","update","delete","dump"] },
                        "key": { "type": "string" },
                        "prefix": { "type": "string" },
                        "value": {},
                        "patch": { "type": "object" },
                        "ifVersion": { "type": "integer" },
                        "limit": { "type": "integer" },
                        "cursor": { "type": "string" }
                    },
                    "required": ["id", "op"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_comments".into(),
                description: "List, reply to, resolve, or reopen viewer comment threads on an artifact (including 3D spatial pin annotations with meshName & coordinates).".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "id": { "type": "string" },
                        "action": { "type": "string", "enum": ["list","reply","resolve","reopen"] },
                        "threadId": { "type": "string" },
                        "body": { "type": "string" },
                        "resolvedInVersion": { "type": "integer" },
                        "version": { "type": "integer" }
                    },
                    "required": ["id", "action"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_check".into(),
                description: "Run deterministic static audit checks (HTML5 doctype, title, balanced script tags, valid JSON blocks, broken relative refs, undeclared capabilities, 3D manifest integrity).".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "id": { "type": "string" },
                        "version": { "type": "integer" }
                    },
                    "required": ["id"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_share".into(),
                description: "Create, stop, or import an artifact share link. Only call share/unshare when the user explicitly requests sharing.".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "action": { "type": "string", "enum": ["share","unshare","import"] },
                        "id": { "type": "string" },
                        "url": { "type": "string", "description": "Share link URL when action='import'." },
                        "allowComments": { "type": "boolean" }
                    },
                    "required": ["action"]
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_templates".into(),
                description: "List all built-in 2D, 3D WebGL, and Blender PBR artifact templates and parametric 3D scene presets.".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {}
                }),
                server_id: sid.clone(),
            },
            McpToolDefinition {
                name: "artifact_blender_compile".into(),
                description: "Compile a parametric 3D preset or custom Blender Python (bpy) scene script into a versioned interactive 3D Artifact containing .glb, .blend, optional preview PNG render, and exact mesh/material/bounding-box telemetry.".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {
                        "artifactId": { "type": "string", "description": "Optional existing artifact ID to update with a new compiled version." },
                        "title": { "type": "string" },
                        "preset": { "type": "string", "enum": ["architectural_pavilion","glass_tower","product_showcase","data_cityscape"] },
                        "script": { "type": "string", "description": "Optional custom Blender Python (bpy) script." },
                        "lighting": { "type": "string", "enum": ["studio","sunset","night","clay"] },
                        "renderPreview": { "type": "boolean" },
                        "timeoutSecs": { "type": "integer" },
                        "label": { "type": "string" }
                    }
                }),
                server_id: sid.clone(),
            },
        ]
    }

    async fn call_runtime(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, String> {
        let url = format!("{}{path}", self.runtime_base_url);
        let mut req = self.http.request(method, &url);
        if let Some(tok) = configured_local_token() {
            req = req.header("x-mateone-token", tok);
        }
        if let Some(payload) = body {
            req = req.json(&payload);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("artifact runtime request failed: {e}"))?;
        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| format!("failed reading runtime response: {e}"))?;
        if !status.is_success() {
            return Err(format!("HTTP {status}: {text}"));
        }
        serde_json::from_str(&text).or_else(|_| Ok(json!({ "text": text })))
    }

    pub async fn call_tool(&self, name: &str, args: Value) -> Option<McpToolCallResult> {
        if !Self::handles_tool(name) {
            return None;
        }
        let res = match name {
            "artifact_publish" => {
                let mut payload = args.clone();
                if let Some(obj) = payload.as_object_mut() {
                    obj.entry("agent".to_string())
                        .or_insert_with(|| json!("agent-mcp"));
                }
                self.call_runtime(Method::POST, "/v1/artifacts", Some(payload))
                    .await
            }
            "artifact_read" => {
                let id = match required_str(&args, "id") {
                    Ok(v) => v,
                    Err(e) => return Some(McpToolCallResult::error(e)),
                };
                if let Some(file_path) = args.get("path").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    let clean_fp = file_path.trim().trim_start_matches('/');
                    if clean_fp.contains("..") || clean_fp.contains('\\') || clean_fp.contains('\0') {
                        return Some(McpToolCallResult::error("invalid relative file path"));
                    }
                    let ver_q = args
                        .get("version")
                        .and_then(Value::as_u64)
                        .map(|v| format!("?version={v}"))
                        .unwrap_or_default();
                    let url = format!("/v1/artifacts/{id}/files/{clean_fp}{ver_q}");
                    self.call_runtime(Method::GET, &url, None).await
                } else {
                    self.call_runtime(Method::GET, &format!("/v1/artifacts/{id}"), None)
                        .await
                }
            }
            "artifact_list" => {
                let mut params = Vec::new();
                if let Some(q) = args.get("query").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    params.push(format!("q={}", urlencoding_simple(q)));
                }
                if let Some(k) = args.get("kind").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    params.push(format!("kind={}", urlencoding_simple(k)));
                }
                if let Some(f) = args.get("folder").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    params.push(format!("folder={}", urlencoding_simple(f)));
                }
                if args.get("shared").and_then(Value::as_bool) == Some(true) {
                    params.push("shared=true".into());
                }
                if args.get("pinned").and_then(Value::as_bool) == Some(true) {
                    params.push("pinned=true".into());
                }
                if let Some(lim) = args.get("limit").and_then(Value::as_u64) {
                    params.push(format!("limit={lim}"));
                }
                let qs = if params.is_empty() {
                    String::new()
                } else {
                    format!("?{}", params.join("&"))
                };
                self.call_runtime(Method::GET, &format!("/v1/artifacts{qs}"), None)
                    .await
            }
            "artifact_diff" => {
                let id = match required_str(&args, "id") {
                    Ok(v) => v,
                    Err(e) => return Some(McpToolCallResult::error(e)),
                };
                let from = args.get("from").and_then(Value::as_u64).unwrap_or(1);
                let to = args.get("to").and_then(Value::as_u64).unwrap_or(from);
                self.call_runtime(
                    Method::GET,
                    &format!("/v1/artifacts/{id}/diff?from={from}&to={to}"),
                    None,
                )
                .await
            }
            "artifact_delete" => {
                let id = match required_str(&args, "id") {
                    Ok(v) => v,
                    Err(e) => return Some(McpToolCallResult::error(e)),
                };
                if let Some(aid) = args.get("assetId").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                    self.call_runtime(
                        Method::DELETE,
                        &format!("/v1/artifacts/{id}/assets/{aid}"),
                        None,
                    )
                    .await
                } else {
                    self.call_runtime(Method::DELETE, &format!("/v1/artifacts/{id}"), None)
                        .await
                }
            }
            "artifact_data" => {
                let id = match required_str(&args, "id") {
                    Ok(v) => v,
                    Err(e) => return Some(McpToolCallResult::error(e)),
                };
                self.call_runtime(Method::POST, &format!("/v1/artifacts/{id}/db"), Some(args))
                    .await
            }
            "artifact_comments" => {
                let id = match required_str(&args, "id") {
                    Ok(v) => v,
                    Err(e) => return Some(McpToolCallResult::error(e)),
                };
                let action = args.get("action").and_then(Value::as_str).unwrap_or("list");
                match action {
                    "list" => {
                        let ver_q = args
                            .get("version")
                            .and_then(Value::as_u64)
                            .map(|v| format!("?version={v}"))
                            .unwrap_or_default();
                        self.call_runtime(
                            Method::GET,
                            &format!("/v1/artifacts/{id}/comments{ver_q}"),
                            None,
                        )
                        .await
                    }
                    "reply" => {
                        let tid = match required_str(&args, "threadId") {
                            Ok(v) => v,
                            Err(e) => return Some(McpToolCallResult::error(e)),
                        };
                        let body_txt = match required_str(&args, "body") {
                            Ok(v) => v,
                            Err(e) => return Some(McpToolCallResult::error(e)),
                        };
                        self.call_runtime(
                            Method::POST,
                            &format!("/v1/artifacts/{id}/comments/{tid}/reply"),
                            Some(json!({
                                "body": body_txt,
                                "author": "Agent",
                                "authorKind": "agent",
                                "resolvedInVersion": args.get("resolvedInVersion"),
                            })),
                        )
                        .await
                    }
                    "resolve" | "reopen" => {
                        let tid = match required_str(&args, "threadId") {
                            Ok(v) => v,
                            Err(e) => return Some(McpToolCallResult::error(e)),
                        };
                        self.call_runtime(
                            Method::PATCH,
                            &format!("/v1/artifacts/{id}/comments/{tid}"),
                            Some(json!({ "resolved": action == "resolve" })),
                        )
                        .await
                    }
                    other => Err(format!("unknown artifact_comments action: {other}")),
                }
            }
            "artifact_check" => {
                let id = match required_str(&args, "id") {
                    Ok(v) => v,
                    Err(e) => return Some(McpToolCallResult::error(e)),
                };
                let ver_q = args
                    .get("version")
                    .and_then(Value::as_u64)
                    .map(|v| format!("?version={v}"))
                    .unwrap_or_default();
                self.call_runtime(
                    Method::POST,
                    &format!("/v1/artifacts/{id}/audit{ver_q}"),
                    None,
                )
                .await
            }
            "artifact_share" => {
                let action = args.get("action").and_then(Value::as_str).unwrap_or("");
                match action {
                    "share" => {
                        let id = match required_str(&args, "id") {
                            Ok(v) => v,
                            Err(e) => return Some(McpToolCallResult::error(e)),
                        };
                        let allow_comments = args
                            .get("allowComments")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        self.call_runtime(
                            Method::POST,
                            &format!("/v1/artifacts/{id}/share"),
                            Some(json!({ "allowComments": allow_comments })),
                        )
                        .await
                    }
                    "unshare" => {
                        let id = match required_str(&args, "id") {
                            Ok(v) => v,
                            Err(e) => return Some(McpToolCallResult::error(e)),
                        };
                        self.call_runtime(
                            Method::DELETE,
                            &format!("/v1/artifacts/{id}/share"),
                            None,
                        )
                        .await
                    }
                    "import" => {
                        let url = match required_str(&args, "url") {
                            Ok(v) => v,
                            Err(e) => return Some(McpToolCallResult::error(e)),
                        };
                        self.call_runtime(
                            Method::POST,
                            "/v1/artifacts/import",
                            Some(json!({ "url": url })),
                        )
                        .await
                    }
                    other => Err(format!("unknown artifact_share action: {other}")),
                }
            }
            "artifact_templates" => {
                self.call_runtime(Method::GET, "/v1/artifacts/templates", None)
                    .await
            }
            "artifact_blender_compile" => {
                let mut payload = args.clone();
                if let Some(obj) = payload.as_object_mut() {
                    obj.entry("agent".to_string())
                        .or_insert_with(|| json!("agent-blender"));
                }
                self.call_runtime(
                    Method::POST,
                    "/v1/artifacts/blender/compile",
                    Some(payload),
                )
                .await
            }
            _ => return None,
        };

        Some(match res {
            Ok(val) => McpToolCallResult::text(
                serde_json::to_string_pretty(&val).unwrap_or_else(|_| val.to_string()),
                Some(val),
            ),
            Err(err) => McpToolCallResult::error(err),
        })
    }
}

fn required_str(args: &Value, key: &str) -> Result<String, String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .ok_or_else(|| format!("missing required parameter: {key}"))
}

fn urlencoding_simple(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push('%');
            out.push_str(&format!("{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exposes_eleven_artifact_tools_with_valid_schemas() {
        let bridge = ArtifactMcpBridge::new();
        let tools = bridge.list_tools();
        assert_eq!(tools.len(), 11);
        for t in &tools {
            assert!(ArtifactMcpBridge::handles_tool(&t.name));
            assert_eq!(t.server_id.as_deref(), Some(ARTIFACT_SERVER_ID));
            assert_eq!(t.input_schema["type"], "object");
        }
        assert!(!ArtifactMcpBridge::handles_tool("nonexistent_tool"));
    }

    #[tokio::test]
    async fn validates_required_args_before_network_call() {
        let bridge = ArtifactMcpBridge::with_base_url("http://127.0.0.1:1");
        let res = bridge
            .call_tool("artifact_read", json!({}))
            .await
            .expect("handled");
        assert!(res.is_error);
    }
}
