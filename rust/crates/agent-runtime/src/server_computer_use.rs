//! HTTP routes for MateOne Computer Use and Android ADB automation.

use axum::{
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::android_use::AndroidUseConfigPatch;
use crate::computer_use::{open_permission_settings, ComputerUseConfigPatch};
use crate::server::RuntimeAppState;

pub fn computer_use_routes() -> Router<RuntimeAppState> {
    Router::new()
        .route("/api/local/computer-use/status", get(get_computer_status))
        .route("/api/local/computer-use/config", put(update_computer_config))
        .route(
            "/api/local/computer-use/permissions/open",
            post(open_computer_permission_pane),
        )
        .route("/api/local/computer-use/actions", post(dispatch_computer_action))
        .route("/api/local/android-use/status", get(get_android_status))
        .route("/api/local/android-use/config", put(update_android_config))
        .route("/api/local/android-use/actions", post(dispatch_android_action))
}

async fn get_computer_status(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(state.computer_use.status().await)
}

async fn update_computer_config(
    State(state): State<RuntimeAppState>,
    Json(patch): Json<ComputerUseConfigPatch>,
) -> impl IntoResponse {
    Json(state.computer_use.update_config(patch).await)
}

#[derive(Debug, Deserialize)]
struct OpenPermissionRequest {
    kind: String,
}

async fn open_computer_permission_pane(
    Json(req): Json<OpenPermissionRequest>,
) -> impl IntoResponse {
    match open_permission_settings(&req.kind) {
        Ok(()) => (StatusCode::OK, Json(json!({ "ok": true, "kind": req.kind }))),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": err })),
        ),
    }
}

#[derive(Debug, Deserialize)]
struct GenericActionRequest {
    action: String,
    #[serde(default)]
    payload: Value,
}

async fn dispatch_computer_action(
    State(state): State<RuntimeAppState>,
    Json(req): Json<GenericActionRequest>,
) -> impl IntoResponse {
    let payload = if req.payload.is_null() { json!({}) } else { req.payload };
    match state.computer_use.dispatch_action(&req.action, payload).await {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => {
            let status = if err.starts_with("COMPUTER_USE_DISABLED") || err.starts_with("AGENT_PAUSED") {
                StatusCode::SERVICE_UNAVAILABLE
            } else if err.starts_with("HOST_WINDOW_REFUSED")
                || err.starts_with("HOTKEY_BLOCKED")
                || err.starts_with("PASSWORD_FIELD_REFUSED")
                || err.starts_with("DESKTOP_POINTER_DISABLED")
            {
                StatusCode::FORBIDDEN
            } else if err.starts_with("STALE_SNAPSHOT") {
                StatusCode::CONFLICT
            } else {
                StatusCode::BAD_REQUEST
            };
            (status, Json(json!({ "ok": false, "error": err })))
        }
    }
}

async fn get_android_status(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(state.android_use.status().await)
}

async fn update_android_config(
    State(state): State<RuntimeAppState>,
    Json(patch): Json<AndroidUseConfigPatch>,
) -> impl IntoResponse {
    Json(state.android_use.update_config(patch).await)
}

async fn dispatch_android_action(
    State(state): State<RuntimeAppState>,
    Json(req): Json<GenericActionRequest>,
) -> impl IntoResponse {
    let payload = if req.payload.is_null() { json!({}) } else { req.payload };
    match state.android_use.dispatch_action(&req.action, payload).await {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => {
            let status = if err.starts_with("ANDROID_USE_DISABLED") || err.starts_with("ADB_NOT_FOUND") {
                StatusCode::SERVICE_UNAVAILABLE
            } else {
                StatusCode::BAD_REQUEST
            };
            (status, Json(json!({ "ok": false, "error": err })))
        }
    }
}
