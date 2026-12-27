//! HTTP & WebSocket endpoints for MateOne's Chrome/Edge MV3 browser extension bridge.

use std::path::{Path, PathBuf};
use std::process::Command;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path as AxumPath, State,
    },
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{delete, get, post, put},
    Json, Router,
};
use futures::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

use crate::browser_ext::{
    BrowserAutomationTarget, BrowserExtConfigPatch, DispatchError, LiveExtensionConn, PairError,
};
use crate::server::RuntimeAppState;

pub fn browser_ext_routes() -> Router<RuntimeAppState> {
    Router::new()
        .route("/api/local/browser-ext/status", get(get_status))
        .route("/api/local/browser-ext/isolated/status", get(get_isolated_status))
        .route("/api/local/browser-ext/isolated/start", post(start_isolated))
        .route("/api/local/browser-ext/isolated/stop", post(stop_isolated))
        .route("/api/local/browser-ext/config", put(update_config))
        .route("/api/local/browser-ext/pair-code", post(rotate_pair_code))
        .route("/api/local/browser-ext/pair", post(pair_client))
        .route(
            "/api/local/browser-ext/clients/{client_id}",
            delete(revoke_client),
        )
        .route("/api/local/browser-ext/ws", get(ws_upgrade))
        .route("/api/local/browser-ext/actions", post(dispatch_action))
        .route("/api/local/browser-ext/clip", post(submit_clip))
        .route("/api/local/browser-ext/clips", get(list_clips))
        .route("/api/local/browser-ext/clips/{id}", delete(delete_clip))
        .route("/api/local/browser-ext/open-dir", post(open_extension_dir))
        .route(
            "/api/local/browser-ext/download.zip",
            get(download_extension_zip),
        )
}

pub fn resolve_chrome_extension_dir() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(explicit) = std::env::var("MATEONE_CHROME_EXTENSION_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("apps").join("chrome-extension"));
        let mut cursor = cwd.as_path();
        for _ in 0..4 {
            if let Some(parent) = cursor.parent() {
                candidates.push(parent.join("apps").join("chrome-extension"));
                cursor = parent;
            } else {
                break;
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("chrome-extension"));
            if let Some(contents) = exe_dir.parent() {
                candidates.push(contents.join("Resources").join("chrome-extension"));
            }
        }
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        candidates.push(
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("mateone")
                .join("chrome-extension"),
        );
    }

    candidates
        .into_iter()
        .find(|p| p.join("manifest.json").is_file())
}

async fn get_status(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    let dir = resolve_chrome_extension_dir();
    let exists = dir.as_ref().is_some_and(|p| p.is_dir());
    let dir_str = dir.map(|p| p.to_string_lossy().to_string());
    let ext_status = state.browser_ext.get_status(dir_str, exists).await;
    let isolated = state.browser_isolated.status().await;
    let mut val = serde_json::to_value(ext_status).unwrap_or_else(|_| json!({}));
    if let Some(obj) = val.as_object_mut() {
        obj.insert("isolated".to_string(), serde_json::to_value(isolated).unwrap_or(Value::Null));
    }
    Json(val)
}

async fn get_isolated_status(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(state.browser_isolated.status().await)
}

#[derive(Debug, Default, Deserialize)]
struct StartIsolatedRequest {
    #[serde(default)]
    headless: bool,
}

async fn start_isolated(
    State(state): State<RuntimeAppState>,
    Json(req): Json<StartIsolatedRequest>,
) -> impl IntoResponse {
    match state.browser_isolated.start(req.headless).await {
        Ok(st) => (StatusCode::OK, Json(json!({ "ok": true, "isolated": st }))),
        Err(err) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "ok": false, "error": "ISOLATED_START_FAILED", "message": err })),
        ),
    }
}

async fn stop_isolated(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    let st = state.browser_isolated.stop().await;
    Json(json!({ "ok": true, "isolated": st }))
}

async fn update_config(
    State(state): State<RuntimeAppState>,
    Json(patch): Json<BrowserExtConfigPatch>,
) -> impl IntoResponse {
    let cfg = state.browser_ext.update_config(patch).await;
    Json(cfg)
}

async fn rotate_pair_code(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(state.browser_ext.rotate_pair_code().await)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairClientRequest {
    code: String,
    extension_id: String,
    #[serde(default)]
    browser: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    profile_label: Option<String>,
    #[serde(default)]
    client_id: Option<String>,
}

async fn pair_client(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    Json(req): Json<PairClientRequest>,
) -> impl IntoResponse {
    let origin_header = headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .unwrap_or_else(|| format!("chrome-extension://{}", req.extension_id.trim()));

    match state
        .browser_ext
        .pair_client(
            &req.code,
            &req.extension_id,
            &origin_header,
            &req.browser,
            &req.version,
            req.profile_label.as_deref(),
            req.client_id.as_deref(),
        )
        .await
    {
        Ok(resp) => (StatusCode::OK, Json(serde_json::to_value(resp).unwrap_or_default())),
        Err(PairError::InvalidOrigin(msg)) => (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "error": "INVALID_ORIGIN", "message": msg })),
        ),
        Err(PairError::InvalidCode) => (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "INVALID_PAIR_CODE", "message": "Invalid or expired pairing code." })),
        ),
        Err(PairError::RateLimited) => (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "ok": false, "error": "RATE_LIMITED", "message": "Too many failed pairing attempts. Try again in 60 seconds." })),
        ),
        Err(PairError::TooManyClients) => (
            StatusCode::CONFLICT,
            Json(json!({ "ok": false, "error": "TOO_MANY_CLIENTS", "message": "Maximum paired browser profiles reached." })),
        ),
    }
}

async fn revoke_client(
    State(state): State<RuntimeAppState>,
    AxumPath(client_id): AxumPath<String>,
) -> impl IntoResponse {
    let removed = state.browser_ext.revoke_client(&client_id).await;
    if removed {
        (StatusCode::OK, Json(json!({ "ok": true, "clientId": client_id })))
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "CLIENT_NOT_FOUND", "message": "Paired browser client not found." })),
        )
    }
}

async fn ws_upgrade(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    // Reject unexpected non-extension origins before upgrading; client identity & session
    // token are authenticated inside the first WebSocket frame so tokens never appear in URLs.
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    if let Some(ref o) = origin {
        if !crate::browser_ext::is_valid_extension_origin(o)
            && !mateone_core::http_security::is_allowed_local_origin_env(o)
        {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "ok": false, "error": "INVALID_ORIGIN", "message": "Forbidden WebSocket origin." })),
            )
                .into_response();
        }
    }
    ws.on_upgrade(move |socket| handle_extension_ws(socket, state, origin))
}

async fn handle_extension_ws(
    socket: WebSocket,
    state: RuntimeAppState,
    origin: Option<String>,
) {
    let (mut ws_tx, mut ws_rx) = socket.split();

    // Enforce 5-second first-frame authentication timeout before registering a live connection.
    let auth_frame = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while let Some(Ok(msg)) = ws_rx.next().await {
            if let Message::Text(text) = msg {
                return Some(text.to_string());
            }
            if matches!(msg, Message::Close(_)) {
                return None;
            }
        }
        None
    })
    .await;

    let Some(raw_auth) = auth_frame.ok().flatten() else {
        let _ = ws_tx
            .send(Message::Text(
                json!({ "type": "auth_error", "error": "AUTH_TIMEOUT" })
                    .to_string()
                    .into(),
            ))
            .await;
        let _ = ws_tx.close().await;
        return;
    };

    let Ok(auth_val) = serde_json::from_str::<Value>(&raw_auth) else {
        let _ = ws_tx
            .send(Message::Text(
                json!({ "type": "auth_error", "error": "INVALID_AUTH_FRAME" })
                    .to_string()
                    .into(),
            ))
            .await;
        let _ = ws_tx.close().await;
        return;
    };

    if auth_val.get("type").and_then(|v| v.as_str()) != Some("auth") {
        let _ = ws_tx
            .send(Message::Text(
                json!({ "type": "auth_error", "error": "AUTH_REQUIRED" })
                    .to_string()
                    .into(),
            ))
            .await;
        let _ = ws_tx.close().await;
        return;
    }

    let client_id = auth_val
        .get("clientId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let token = auth_val
        .get("token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let paired = match state
        .browser_ext
        .authenticate_ws(&client_id, &token, origin.as_deref())
        .await
    {
        Ok(c) => c,
        Err(msg) => {
            let _ = ws_tx
                .send(Message::Text(
                    json!({ "type": "auth_error", "error": "UNAUTHORIZED", "message": msg })
                        .to_string()
                        .into(),
                ))
                .await;
            let _ = ws_tx.close().await;
            return;
        }
    };

    let conn_id = Uuid::new_v4().to_string();
    let boot_id = auth_val
        .get("bootId")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let version = auth_val
        .get("version")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| paired.version.clone());
    let browser = auth_val
        .get("browser")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| paired.browser.clone());
    let profile_label = auth_val
        .get("profileLabel")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| paired.profile_label.clone());
    let paused = auth_val
        .get("paused")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let agent_tab_count = auth_val
        .get("agentTabCount")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as usize;

    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
    let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

    state
        .browser_ext
        .register_live_conn(
            paired.client_id.clone(),
            LiveExtensionConn {
                conn_id: conn_id.clone(),
                sender: out_tx.clone(),
                shutdown_tx: Some(shutdown_tx),
                boot_id,
                version,
                browser,
                profile_label,
                paused,
                agent_tab_count,
                last_seen: std::time::Instant::now(),
                last_seen_at: chrono::Utc::now(),
            },
        )
        .await;

    let _ = out_tx.send(
        json!({
            "type": "auth_ok",
            "ts": chrono::Utc::now().timestamp_millis(),
        })
        .to_string(),
    );

    let client_id = paired.client_id;
    let writer = tokio::spawn(async move {
        while let Some(msg) = out_rx.recv().await {
            if ws_tx.send(Message::Text(msg.into())).await.is_err() {
                break;
            }
        }
    });

    loop {
        tokio::select! {
            _ = &mut shutdown_rx => {
                break;
            }
            maybe_msg = ws_rx.next() => {
                let Some(Ok(msg)) = maybe_msg else {
                    break;
                };
                match msg {
                    Message::Text(text) => {
                        let Ok(val) = serde_json::from_str::<Value>(&text) else {
                            continue;
                        };
                        match val.get("type").and_then(|v| v.as_str()).unwrap_or("") {
                            "hello" | "state" => {
                                state.browser_ext.update_live_state(
                                    &client_id,
                                    &conn_id,
                                    val.get("bootId").and_then(|v| v.as_str()).map(str::to_string),
                                    val.get("version").and_then(|v| v.as_str()).map(str::to_string),
                                    val.get("browser").and_then(|v| v.as_str()).map(str::to_string),
                                    val.get("profileLabel").and_then(|v| v.as_str()).map(str::to_string),
                                    val.get("paused").and_then(|v| v.as_bool()),
                                    val.get("agentTabCount").and_then(|v| v.as_u64()).map(|n| n as usize),
                                ).await;
                            }
                            "ping" => {
                                state.browser_ext.update_live_state(
                                    &client_id,
                                    &conn_id,
                                    None,
                                    None,
                                    None,
                                    None,
                                    val.get("paused").and_then(|v| v.as_bool()),
                                    val.get("agentTabCount").and_then(|v| v.as_u64()).map(|n| n as usize),
                                ).await;
                                let pong = json!({
                                    "type": "pong",
                                    "ts": chrono::Utc::now().timestamp_millis(),
                                }).to_string();
                                let _ = out_tx.send(pong);
                            }
                            "job_result" => {
                                if let Some(job_id) = val.get("id").and_then(|v| v.as_str()) {
                                    let result = val.get("result").cloned().unwrap_or_else(|| json!({ "ok": false, "error": "EMPTY_RESULT" }));
                                    state.browser_ext.resolve_job_result(job_id, result).await;
                                }
                            }
                            _ => {}
                        }
                    }
                    Message::Close(_) => break,
                    Message::Ping(_) => {
                        state.browser_ext.update_live_state(&client_id, &conn_id, None, None, None, None, None, None).await;
                    }
                    _ => {}
                }
            }
        }
    }

    writer.abort();
    state.browser_ext.unregister_live_conn(&client_id, &conn_id).await;
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActionRequest {
    action: String,
    #[serde(default)]
    payload: Value,
    #[serde(default)]
    client_id: Option<String>,
    #[serde(default)]
    timeout_ms: Option<u64>,
    #[serde(default)]
    backend: Option<String>,
}

async fn dispatch_action(
    State(state): State<RuntimeAppState>,
    Json(req): Json<ActionRequest>,
) -> impl IntoResponse {
    let payload = if req.payload.is_null() {
        json!({})
    } else {
        req.payload
    };
    let timeout_ms = req.timeout_ms.unwrap_or(20_000);
    let ext_status = state.browser_ext.get_status(None, false).await;
    if !ext_status.enabled {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "ok": false,
                "error": "BROWSER_AUTOMATION_DISABLED",
                "message": "Browser automation is disabled in MateOne Settings."
            })),
        );
    }

    let selected_target = match req.backend.as_deref().map(str::trim) {
        Some("isolated") => BrowserAutomationTarget::Isolated,
        Some("my_browser") => BrowserAutomationTarget::MyBrowser,
        Some("sidebar") => BrowserAutomationTarget::Sidebar,
        _ => ext_status.target,
    };

    if matches!(req.action.as_str(), "start" | "stop" | "pdf")
        || selected_target == BrowserAutomationTarget::Isolated
    {
        return match state
            .browser_isolated
            .dispatch_action(&req.action, payload, &ext_status.policy, timeout_ms)
            .await
        {
            Ok(res) => (StatusCode::OK, Json(res)),
            Err(err) => (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "ok": false, "error": "ISOLATED_BROWSER_ERROR", "message": err })),
            ),
        };
    }

    if selected_target == BrowserAutomationTarget::Sidebar {
        return (
            StatusCode::NOT_IMPLEMENTED,
            Json(json!({
                "ok": false,
                "error": "SIDEBAR_WEBVIEW_UI_ONLY",
                "message": "Sidebar browser operates inside the desktop workspace side panel. Switch target to 'isolated' or 'my_browser' for headless/agent automation."
            })),
        );
    }

    // Batch & Read support on My Browser (extension) target
    if req.action == "batch" {
        let Some(steps) = payload.get("steps").and_then(|v| v.as_array()) else {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "INVALID_REQUEST", "message": "batch requires steps array." })),
            );
        };
        if steps.is_empty() || steps.len() > 12 {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "INVALID_REQUEST", "message": "batch supports 1..=12 steps." })),
            );
        }
        let mut results = Vec::with_capacity(steps.len());
        let mut last_tab_id: Option<Value> = payload.get("tabId").cloned();
        for (idx, step) in steps.iter().enumerate() {
            let Some(act) = step.get("action").and_then(|v| v.as_str()) else {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": "INVALID_REQUEST", "message": format!("step {idx} missing action") })),
                );
            };
            if act == "batch" || act == "read" {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": "INVALID_REQUEST", "message": "nested batch/read forbidden" })),
                );
            }
            let mut sp = step.get("payload").cloned().unwrap_or_else(|| json!({}));
            if let Some(obj) = sp.as_object_mut() {
                if !obj.contains_key("tabId") {
                    if let Some(ref tid) = last_tab_id {
                        obj.insert("tabId".to_string(), tid.clone());
                    }
                }
            }
            match state
                .browser_ext
                .dispatch_action(req.client_id.as_deref(), act, sp, timeout_ms)
                .await
            {
                Ok(res) => {
                    if let Some(tid) = res.get("tabId") {
                        last_tab_id = Some(tid.clone());
                    }
                    let failed = res.get("ok").and_then(|v| v.as_bool()) == Some(false);
                    results.push(json!({ "step": idx, "action": act, "result": res }));
                    if failed {
                        return (
                            StatusCode::OK,
                            Json(json!({ "ok": false, "backend": "my_browser", "stoppedAt": idx, "results": results })),
                        );
                    }
                }
                Err(err) => {
                    return (
                        StatusCode::BAD_GATEWAY,
                        Json(json!({ "ok": false, "error": err.code(), "message": err.message(), "stoppedAt": idx, "results": results })),
                    );
                }
            }
        }
        return (
            StatusCode::OK,
            Json(json!({ "ok": true, "backend": "my_browser", "results": results })),
        );
    }

    if req.action == "read" {
        let urls: Vec<String> = if let Some(arr) = payload.get("urls").and_then(|v| v.as_array()) {
            arr.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()
        } else if let Some(u) = payload.get("url").and_then(|v| v.as_str()) {
            vec![u.to_string()]
        } else {
            Vec::new()
        };
        if urls.is_empty() || urls.len() > 4 {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "INVALID_REQUEST", "message": "read supports 1..=4 URLs." })),
            );
        }
        let max_chars = payload.get("maxChars").and_then(|v| v.as_u64()).unwrap_or(8_000).clamp(500, 20_000);
        let mut pages = Vec::with_capacity(urls.len());
        for u in urls {
            let opened = match state.browser_ext.dispatch_action(req.client_id.as_deref(), "open", json!({ "url": u, "background": true }), timeout_ms).await {
                Ok(v) => v,
                Err(err) => return (StatusCode::BAD_GATEWAY, Json(json!({ "ok": false, "error": err.code(), "message": err.message() }))),
            };
            let tab_id = opened.get("tabId").cloned();
            let snap = match state.browser_ext.dispatch_action(req.client_id.as_deref(), "snapshot", json!({ "tabId": tab_id, "maxChars": max_chars }), timeout_ms).await {
                Ok(v) => v,
                Err(err) => return (StatusCode::BAD_GATEWAY, Json(json!({ "ok": false, "error": err.code(), "message": err.message() }))),
            };
            if let Some(tid) = tab_id {
                let _ = state.browser_ext.dispatch_action(req.client_id.as_deref(), "close", json!({ "tabId": tid }), timeout_ms).await;
            }
            pages.push(snap);
        }
        return (StatusCode::OK, Json(json!({ "ok": true, "backend": "my_browser", "pages": pages, "untrustedContent": true })));
    }

    match state
        .browser_ext
        .dispatch_action(req.client_id.as_deref(), &req.action, payload, timeout_ms)
        .await
    {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => {
            let status = match &err {
                DispatchError::PolicyDenied(_) => StatusCode::FORBIDDEN,
                DispatchError::Disabled | DispatchError::Disconnected(_) | DispatchError::Paused(_) => {
                    StatusCode::SERVICE_UNAVAILABLE
                }
                DispatchError::MultipleClients(_) => StatusCode::CONFLICT,
                DispatchError::NotFound(_) => StatusCode::NOT_FOUND,
                DispatchError::Timeout(_) => StatusCode::GATEWAY_TIMEOUT,
                DispatchError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
            };
            (
                status,
                Json(json!({
                    "ok": false,
                    "error": err.code(),
                    "message": err.message(),
                })),
            )
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClipRequest {
    #[serde(default)]
    op: String,
    url: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    selection: String,
    #[serde(default)]
    page_text: String,
}

async fn submit_clip(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    Json(req): Json<ClipRequest>,
) -> impl IntoResponse {
    let client_id = headers
        .get("x-mateone-client-id")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim();
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer ").or_else(|| h.strip_prefix("bearer ")))
        .unwrap_or("")
        .trim();
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());

    if client_id.is_empty() || token.is_empty() {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "UNAUTHORIZED", "message": "Missing paired browser credentials." })),
        );
    }

    if let Err(msg) = state.browser_ext.authenticate_ws(client_id, token, origin).await {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "UNAUTHORIZED", "message": msg })),
        );
    }

    match state
        .browser_ext
        .add_clip(client_id, &req.op, &req.url, &req.title, &req.selection, &req.page_text)
        .await
    {
        Ok(item) => (StatusCode::OK, Json(json!({ "ok": true, "clip": item }))),
        Err(err) => (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "error": "POLICY_DENIED", "message": err })),
        ),
    }
}

async fn list_clips(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(json!({ "ok": true, "clips": state.browser_ext.list_clips().await }))
}

async fn delete_clip(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> impl IntoResponse {
    let removed = state.browser_ext.delete_clip(&id).await;
    if removed {
        (StatusCode::OK, Json(json!({ "ok": true, "id": id })))
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": "NOT_FOUND", "message": "Clip not found." })),
        )
    }
}

async fn open_extension_dir() -> impl IntoResponse {
    let Some(dir) = resolve_chrome_extension_dir() else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({
                "ok": false,
                "error": "EXTENSION_DIR_NOT_FOUND",
                "message": "Could not locate apps/chrome-extension directory."
            })),
        );
    };
    let dir_str = dir.to_string_lossy().to_string();
    let spawn_res = if cfg!(target_os = "macos") {
        Command::new("open").arg(&dir).spawn()
    } else if cfg!(target_os = "windows") {
        Command::new("explorer").arg(&dir).spawn()
    } else {
        Command::new("xdg-open").arg(&dir).spawn()
    };
    match spawn_res {
        Ok(_) => (StatusCode::OK, Json(json!({ "ok": true, "path": dir_str }))),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": "OPEN_FAILED", "message": err.to_string(), "path": dir_str })),
        ),
    }
}

async fn download_extension_zip() -> impl IntoResponse {
    let Some(dir) = resolve_chrome_extension_dir() else {
        return (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "application/json")],
            b"{\"ok\":false,\"error\":\"EXTENSION_DIR_NOT_FOUND\"}".to_vec(),
        )
            .into_response();
    };
    match build_zip_from_dir(&dir) {
        Ok(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "application/zip"),
                (
                    header::CONTENT_DISPOSITION,
                    "attachment; filename=\"mateone-chrome-extension.zip\"",
                ),
                (header::CACHE_CONTROL, "no-store"),
            ],
            bytes,
        )
            .into_response(),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            [(header::CONTENT_TYPE, "application/json")],
            json!({ "ok": false, "error": "ZIP_FAILED", "message": err }).to_string().into_bytes(),
        )
            .into_response(),
    }
}

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

fn collect_extension_files(root: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) -> Result<(), String> {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "tests" || name == "node_modules" {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            collect_extension_files(root, &path, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .replace('\\', "/");
            let data = std::fs::read(&path).map_err(|e| e.to_string())?;
            out.push((rel, data));
        }
    }
    Ok(())
}

/// Minimal pure-Rust ZIP builder (Store method 0 + IEEE CRC-32) with zero extra dependencies.
pub fn build_zip_from_dir(dir: &Path) -> Result<Vec<u8>, String> {
    let mut files = Vec::new();
    collect_extension_files(dir, dir, &mut files)?;

    let mut archive: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    let file_count = files.len() as u16;

    for (rel_path, data) in &files {
        let name_bytes = format!("mateone-chrome-extension/{rel_path}").into_bytes();
        let name_len = name_bytes.len() as u16;
        let crc = crc32_ieee(data);
        let size = data.len() as u32;
        let local_offset = archive.len() as u32;

        // Local file header
        archive.extend_from_slice(&0x0403_4B50u32.to_le_bytes());
        archive.extend_from_slice(&20u16.to_le_bytes()); // version needed
        archive.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        archive.extend_from_slice(&0u16.to_le_bytes()); // compression: store
        archive.extend_from_slice(&0u16.to_le_bytes()); // mod time
        archive.extend_from_slice(&0x0021u16.to_le_bytes()); // mod date
        archive.extend_from_slice(&crc.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&size.to_le_bytes());
        archive.extend_from_slice(&name_len.to_le_bytes());
        archive.extend_from_slice(&0u16.to_le_bytes()); // extra len
        archive.extend_from_slice(&name_bytes);
        archive.extend_from_slice(data);

        // Central directory entry
        central.extend_from_slice(&0x0201_4B50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes()); // version made by
        central.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        central.extend_from_slice(&0u16.to_le_bytes()); // compression: store
        central.extend_from_slice(&0u16.to_le_bytes()); // mod time
        central.extend_from_slice(&0x0021u16.to_le_bytes()); // mod date
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&name_len.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes()); // extra len
        central.extend_from_slice(&0u16.to_le_bytes()); // comment len
        central.extend_from_slice(&0u16.to_le_bytes()); // disk start
        central.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        central.extend_from_slice(&local_offset.to_le_bytes());
        central.extend_from_slice(&name_bytes);
    }

    let cd_offset = archive.len() as u32;
    let cd_size = central.len() as u32;
    archive.extend_from_slice(&central);

    // End of central directory record
    archive.extend_from_slice(&0x0605_4B50u32.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());
    archive.extend_from_slice(&file_count.to_le_bytes());
    archive.extend_from_slice(&file_count.to_le_bytes());
    archive.extend_from_slice(&cd_size.to_le_bytes());
    archive.extend_from_slice(&cd_offset.to_le_bytes());
    archive.extend_from_slice(&0u16.to_le_bytes());

    Ok(archive)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_zip_from_dir_produces_valid_archive_excluding_tests() {
        let dir = std::env::temp_dir().join(format!("mateone-zip-test-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(dir.join("tests")).unwrap();
        std::fs::write(dir.join("manifest.json"), b"{\"manifest_version\":3}").unwrap();
        std::fs::write(dir.join("tests/ignore.mjs"), b"secret").unwrap();
        std::fs::write(dir.join(".hidden"), b"hidden").unwrap();

        let bytes = build_zip_from_dir(&dir).expect("zip ok");
        assert!(bytes.starts_with(b"PK\x03\x04"));
        let as_lossy = String::from_utf8_lossy(&bytes);
        assert!(as_lossy.contains("mateone-chrome-extension/manifest.json"));
        assert!(!as_lossy.contains("ignore.mjs"));
        assert!(!as_lossy.contains(".hidden"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
