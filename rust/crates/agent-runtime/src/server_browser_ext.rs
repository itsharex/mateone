//! HTTP & WebSocket endpoints for MateOne's Chrome/Edge MV3 browser extension bridge
//! and unified 3-target browser automation router (`isolated` / `my_browser` / `sidebar`).

use axum::{
    extract::{Path as AxumPath, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{delete, get, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::browser_ext::{
    BrowserAutomationTarget, BrowserExtConfigPatch, DispatchError, PairError,
};
pub use crate::browser_zip::{build_zip_from_dir, open_extension_folder, resolve_chrome_extension_dir};
use crate::server::RuntimeAppState;
use crate::server_browser_ws::ws_upgrade;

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

async fn get_status(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    let dir = resolve_chrome_extension_dir();
    let exists = dir.as_ref().is_some_and(|p| p.is_dir());
    let dir_str = dir.map(|p| p.to_string_lossy().to_string());
    let ext_status = state.browser_ext.get_status(dir_str, exists).await;
    let isolated = state.browser_isolated.status().await;
    let mut val = serde_json::to_value(ext_status).unwrap_or_else(|_| json!({}));
    if let Some(obj) = val.as_object_mut() {
        obj.insert(
            "isolated".to_string(),
            serde_json::to_value(isolated).unwrap_or(Value::Null),
        );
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

fn dispatch_err_response(err: DispatchError) -> (StatusCode, Json<Value>) {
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
        Json(json!({ "ok": false, "error": err.code(), "message": err.message() })),
    )
}

fn normalize_web_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || !trimmed.contains('.')
        || trimmed.chars().any(char::is_whitespace)
        || trimmed.contains("://")
        || trimmed.contains(':')
    {
        return trimmed.to_string();
    }
    format!("https://{trimmed}")
}

fn normalize_browser_action_urls(action: &str, payload: &mut Value) {
    if !matches!(action, "open" | "navigate" | "read" | "batch") {
        return;
    }
    if let Some(obj) = payload.as_object_mut() {
        if let Some(u) = obj.get("url").and_then(Value::as_str).map(normalize_web_url) {
            obj.insert("url".to_string(), Value::String(u));
        }
        if action == "read" {
            if let Some(arr) = obj.get_mut("urls").and_then(Value::as_array_mut) {
                for item in arr {
                    if let Some(u) = item.as_str().map(normalize_web_url) {
                        *item = Value::String(u);
                    }
                }
            }
        }
        if action == "batch" {
            if let Some(steps) = obj.get_mut("steps").and_then(Value::as_array_mut) {
                for step in steps {
                    let step_act = step
                        .get("action")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    if matches!(step_act.as_str(), "open" | "navigate" | "read") {
                        if let Some(sp) = step.get_mut("payload") {
                            normalize_browser_action_urls(&step_act, sp);
                        }
                    }
                }
            }
        }
    }
}

async fn dispatch_isolated_with_fallback(
    state: &RuntimeAppState,
    action: &str,
    payload: Value,
    policy: &crate::browser_ext::BrowserExtPolicy,
    timeout_ms: u64,
    fallback_from: Option<&str>,
) -> (StatusCode, Json<Value>) {
    match state
        .browser_isolated
        .dispatch_action(action, payload, policy, timeout_ms)
        .await
    {
        Ok(mut res) => {
            if let Some(from) = fallback_from {
                if let Some(obj) = res.as_object_mut() {
                    obj.insert("fallbackFrom".to_string(), Value::String(from.to_string()));
                }
            }
            (StatusCode::OK, Json(res))
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": "ISOLATED_BROWSER_ERROR", "message": err })),
        ),
    }
}

async fn dispatch_action(
    State(state): State<RuntimeAppState>,
    Json(req): Json<ActionRequest>,
) -> impl IntoResponse {
    let mut payload = if req.payload.is_null() { json!({}) } else { req.payload };
    normalize_browser_action_urls(&req.action, &mut payload);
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

    let explicit_backend = req
        .backend
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let selected_target = match explicit_backend {
        Some("isolated") => BrowserAutomationTarget::Isolated,
        Some("my_browser") => BrowserAutomationTarget::MyBrowser,
        Some("sidebar") => BrowserAutomationTarget::Sidebar,
        _ => ext_status.target,
    };

    if matches!(req.action.as_str(), "start" | "stop" | "pdf")
        || selected_target == BrowserAutomationTarget::Isolated
    {
        return dispatch_isolated_with_fallback(
            &state,
            &req.action,
            payload,
            &ext_status.policy,
            timeout_ms,
            None,
        )
        .await;
    }

    if selected_target == BrowserAutomationTarget::Sidebar {
        if explicit_backend == Some("sidebar") {
            return (
                StatusCode::NOT_IMPLEMENTED,
                Json(json!({
                    "ok": false,
                    "error": "SIDEBAR_WEBVIEW_UI_ONLY",
                    "message": "Sidebar browser operates inside the desktop workspace side panel. Switch target to 'isolated' or 'my_browser' for headless/agent automation."
                })),
            );
        }
        return dispatch_isolated_with_fallback(
            &state,
            &req.action,
            payload,
            &ext_status.policy,
            timeout_ms,
            Some("sidebar"),
        )
        .await;
    }

    if selected_target == BrowserAutomationTarget::MyBrowser
        && explicit_backend.is_none()
        && ext_status.connected_count == 0
        && state.browser_isolated.status().await.installed
    {
        return dispatch_isolated_with_fallback(
            &state,
            &req.action,
            payload,
            &ext_status.policy,
            timeout_ms,
            Some("my_browser"),
        )
        .await;
    }

    if req.action == "batch" {
        return handle_extension_batch(&state, req.client_id.as_deref(), payload, timeout_ms).await;
    }
    if req.action == "read" {
        return handle_extension_read(&state, req.client_id.as_deref(), payload, timeout_ms).await;
    }

    match state
        .browser_ext
        .dispatch_action(req.client_id.as_deref(), &req.action, payload, timeout_ms)
        .await
    {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => dispatch_err_response(err),
    }
}

async fn handle_extension_batch(
    state: &RuntimeAppState,
    client_id: Option<&str>,
    payload: Value,
    timeout_ms: u64,
) -> (StatusCode, Json<Value>) {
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
        match state.browser_ext.dispatch_action(client_id, act, sp, timeout_ms).await {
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
    (StatusCode::OK, Json(json!({ "ok": true, "backend": "my_browser", "results": results })))
}

async fn handle_extension_read(
    state: &RuntimeAppState,
    client_id: Option<&str>,
    payload: Value,
    timeout_ms: u64,
) -> (StatusCode, Json<Value>) {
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
    let max_chars = payload
        .get("maxChars")
        .and_then(|v| v.as_u64())
        .unwrap_or(8_000)
        .clamp(500, 20_000);
    let mut pages = Vec::with_capacity(urls.len());
    for u in urls {
        let opened = match state
            .browser_ext
            .dispatch_action(client_id, "open", json!({ "url": u, "background": true }), timeout_ms)
            .await
        {
            Ok(v) => v,
            Err(err) => return dispatch_err_response(err),
        };
        let tab_id = opened.get("tabId").cloned();
        let snap_res = state
            .browser_ext
            .dispatch_action(client_id, "snapshot", json!({ "tabId": tab_id, "maxChars": max_chars }), timeout_ms)
            .await;
        // Always close the temporary tab even if snapshot failed to prevent tab leaks.
        if let Some(tid) = tab_id {
            let _ = state
                .browser_ext
                .dispatch_action(client_id, "close", json!({ "tabId": tid }), timeout_ms)
                .await;
        }
        match snap_res {
            Ok(v) => pages.push(v),
            Err(err) => return dispatch_err_response(err),
        }
    }
    (
        StatusCode::OK,
        Json(json!({ "ok": true, "backend": "my_browser", "pages": pages, "untrustedContent": true })),
    )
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
    match open_extension_folder(&dir) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true, "path": dir_str }))),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": "OPEN_FAILED", "message": err, "path": dir_str })),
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
            json!({ "ok": false, "error": "ZIP_FAILED", "message": err })
                .to_string()
                .into_bytes(),
        )
            .into_response(),
    }
}
