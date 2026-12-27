//! WebSocket upgrade and first-frame authenticated extension session handler.

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use futures::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

use crate::browser_ext::LiveExtensionConn;
use crate::server::RuntimeAppState;

pub async fn ws_upgrade(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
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

async fn handle_extension_ws(socket: WebSocket, state: RuntimeAppState, origin: Option<String>) {
    let (mut ws_tx, mut ws_rx) = socket.split();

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
            .send(Message::Text(json!({ "type": "auth_error", "error": "AUTH_TIMEOUT" }).to_string().into()))
            .await;
        let _ = ws_tx.close().await;
        return;
    };

    let Ok(auth_val) = serde_json::from_str::<Value>(&raw_auth) else {
        let _ = ws_tx
            .send(Message::Text(json!({ "type": "auth_error", "error": "INVALID_AUTH_FRAME" }).to_string().into()))
            .await;
        let _ = ws_tx.close().await;
        return;
    };

    if auth_val.get("type").and_then(|v| v.as_str()) != Some("auth") {
        let _ = ws_tx
            .send(Message::Text(json!({ "type": "auth_error", "error": "AUTH_REQUIRED" }).to_string().into()))
            .await;
        let _ = ws_tx.close().await;
        return;
    }

    let client_id = auth_val.get("clientId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let token = auth_val.get("token").and_then(|v| v.as_str()).unwrap_or("").to_string();

    let paired = match state.browser_ext.authenticate_ws(&client_id, &token, origin.as_deref()).await {
        Ok(c) => c,
        Err(msg) => {
            let _ = ws_tx
                .send(Message::Text(json!({ "type": "auth_error", "error": "UNAUTHORIZED", "message": msg }).to_string().into()))
                .await;
            let _ = ws_tx.close().await;
            return;
        }
    };

    let conn_id = Uuid::new_v4().to_string();
    let opt_str = |key: &str| {
        auth_val
            .get(key)
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
    };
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
                boot_id: auth_val.get("bootId").and_then(|v| v.as_str()).map(str::to_string),
                version: opt_str("version").unwrap_or_else(|| paired.version.clone()),
                browser: opt_str("browser").unwrap_or_else(|| paired.browser.clone()),
                profile_label: opt_str("profileLabel").unwrap_or_else(|| paired.profile_label.clone()),
                paused: auth_val.get("paused").and_then(|v| v.as_bool()).unwrap_or(false),
                agent_tab_count: auth_val.get("agentTabCount").and_then(|v| v.as_u64()).unwrap_or(0) as usize,
                last_seen: std::time::Instant::now(),
                last_seen_at: chrono::Utc::now(),
            },
        )
        .await;

    let _ = out_tx.send(json!({ "type": "auth_ok", "ts": chrono::Utc::now().timestamp_millis() }).to_string());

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
            _ = &mut shutdown_rx => break,
            maybe_msg = ws_rx.next() => {
                let Some(Ok(msg)) = maybe_msg else { break; };
                match msg {
                    Message::Text(text) => {
                        let Ok(val) = serde_json::from_str::<Value>(&text) else { continue; };
                        match val.get("type").and_then(|v| v.as_str()).unwrap_or("") {
                            "hello" | "state" => {
                                state.browser_ext.update_live_state(
                                    &client_id, &conn_id,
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
                                    &client_id, &conn_id,
                                    None, None, None, None,
                                    val.get("paused").and_then(|v| v.as_bool()),
                                    val.get("agentTabCount").and_then(|v| v.as_u64()).map(|n| n as usize),
                                ).await;
                                let _ = out_tx.send(json!({ "type": "pong", "ts": chrono::Utc::now().timestamp_millis() }).to_string());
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
