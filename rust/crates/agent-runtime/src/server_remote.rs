use std::convert::Infallible;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path as AxumPath, Query, State,
    },
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse,
    },
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use futures::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::process::Command;
use tokio::sync::broadcast;

use crate::remote_access::{
    authorize_peer_ssh_key_in_file, capture_desktop_snapshot, default_authorized_keys_path,
    install_unattended_in_dir, probe_local_hardware_cached, revoke_peer_ssh_key_in_file,
    send_wol_magic_packet, unattended_status_in_dir, uninstall_unattended_in_dir, user_home_dir,
    LocalHardwareInfo, PairedPeerView, PairingCodeRecord, RemoteAccessConfig,
    RemoteAccessManager, RemoteConfigPatch, RemotePresenceEvent, TrafficSummaryRow, TunnelStatus,
    UnattendedStartupStatus,
};
use crate::remote_gateway::{GatewayStatus, RemoteGatewayManager};
use crate::server::RuntimeAppState;

pub struct RemoteAccessRuntime {
    pub access: Arc<RemoteAccessManager>,
    pub gateway: Arc<RemoteGatewayManager>,
    term_kill_tx: broadcast::Sender<Option<String>>,
    active_terminal_count: Arc<AtomicUsize>,
}

struct ActiveTerminalGuard(Arc<AtomicUsize>);

impl ActiveTerminalGuard {
    fn acquire(counter: &Arc<AtomicUsize>) -> Self {
        counter.fetch_add(1, Ordering::Relaxed);
        Self(Arc::clone(counter))
    }
}

impl Drop for ActiveTerminalGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

impl RemoteAccessRuntime {
    pub fn open_beside(db_path: &Path) -> Self {
        let access = Arc::new(RemoteAccessManager::open_beside(db_path));
        let gateway = Arc::new(RemoteGatewayManager::new());
        let (term_kill_tx, _) = broadcast::channel(16);
        Self {
            access,
            gateway,
            term_kill_tx,
            active_terminal_count: Arc::new(AtomicUsize::new(0)),
        }
    }

    pub fn kill_all_terminals(&self) {
        let _ = self.term_kill_tx.send(None);
    }

    pub fn kill_peer_terminals(&self, peer_id: &str) {
        let _ = self.term_kill_tx.send(Some(peer_id.to_string()));
    }

    pub fn subscribe_terminal_kill(&self) -> broadcast::Receiver<Option<String>> {
        self.term_kill_tx.subscribe()
    }

    pub fn active_terminal_count(&self) -> usize {
        self.active_terminal_count.load(Ordering::Relaxed)
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RemoteOverviewResponse {
    config: RemoteAccessConfig,
    hardware: LocalHardwareInfo,
    gateway: GatewayStatus,
    tunnel: TunnelStatus,
    unattended: UnattendedStartupStatus,
    pair_code: PairingCodeRecord,
    peers: Vec<PairedPeerView>,
    traffic: Vec<TrafficSummaryRow>,
    access_urls: AccessUrlsView,
    active_terminal_count: usize,
    recent_events: Vec<RemotePresenceEvent>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AccessUrlsView {
    lan_urls: Vec<String>,
    tailscale_url: Option<String>,
    tunnel_url: Option<String>,
    custom_public_url: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateConfigBody {
    #[serde(default)]
    device_name: Option<String>,
    #[serde(default)]
    remote_control_enabled: Option<bool>,
    #[serde(default)]
    remote_desktop_enabled: Option<bool>,
    #[serde(default)]
    remote_terminal_enabled: Option<bool>,
    #[serde(default)]
    remote_power_enabled: Option<bool>,
    #[serde(default)]
    remote_ssh_enabled: Option<bool>,
    #[serde(default)]
    gateway_port: Option<u16>,
    #[serde(default)]
    gateway_bind_host: Option<String>,
    #[serde(default)]
    custom_public_url: Option<String>,
    #[serde(default)]
    relay_url: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GatewayStartBody {
    #[serde(default)]
    port: Option<u16>,
    #[serde(default)]
    bind_host: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnattendedBody {
    enabled: bool,
    #[serde(default)]
    gateway_port: Option<u16>,
}

#[derive(Debug, Deserialize)]
struct TrafficQuery {
    #[serde(default = "default_window")]
    window: String,
}

fn default_window() -> String {
    "5m".to_string()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PowerChallengeBody {
    action: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PowerExecuteBody {
    challenge_id: String,
    action: String,
    #[serde(default)]
    dry_run: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WolBody {
    mac_address: String,
    #[serde(default)]
    broadcast_addr: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdatePeerBody {
    #[serde(default)]
    device_name: Option<String>,
    #[serde(default)]
    mac_address: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthorizeKeyBody {
    peer_id: String,
    public_key: String,
}

pub fn remote_routes() -> Router<RuntimeAppState> {
    Router::new()
        .route("/v1/remote/overview", get(get_overview))
        .route("/v1/remote/stream", get(stream_remote_events))
        .route("/v1/remote/events", get(get_events))
        .route("/v1/remote/probe", get(get_probe))
        .route("/v1/remote/config", put(update_config))
        .route("/v1/remote/gateway/start", post(start_gateway))
        .route("/v1/remote/gateway/stop", post(stop_gateway))
        .route("/v1/remote/pair-code", post(issue_pair_code))
        .route("/v1/remote/token/rotate", post(rotate_token))
        .route("/v1/remote/peers/{peer_id}", patch(rename_peer).delete(delete_peer))
        .route("/v1/remote/peers/{peer_id}/disconnect", post(disconnect_peer))
        .route("/v1/remote/peers/{peer_id}/revoke", post(revoke_peer))
        .route("/v1/remote/disconnect-all", post(disconnect_all))
        .route("/v1/remote/unattended", post(set_unattended))
        .route("/v1/remote/tunnel/start", post(start_tunnel))
        .route("/v1/remote/tunnel/stop", post(stop_tunnel))
        .route("/v1/remote/traffic", get(get_traffic))
        .route("/v1/remote/desktop/snapshot", get(get_desktop_snapshot))
        .route("/v1/remote/terminal/ws", get(remote_terminal_ws))
        .route("/v1/remote/power/challenge", post(create_power_challenge))
        .route("/v1/remote/power/execute", post(run_power_action))
        .route("/v1/remote/wol", post(send_wol))
        .route("/v1/remote/ssh/authorize-key", post(authorize_ssh_key))
        .route("/v1/remote/ssh/authorize-key/{peer_id}", delete(revoke_ssh_key))
}

async fn build_overview(state: &RuntimeAppState) -> RemoteOverviewResponse {
    let config = state.remote_access.access.config();
    let hardware = probe_local_hardware_cached().await;
    let gateway = state.remote_access.gateway.status(config.gateway_port);
    let active_port = gateway.port;
    let tunnel = state.remote_access.access.tunnel.status(active_port);
    let unattended = user_home_dir()
        .map(|h| unattended_status_in_dir(&h))
        .unwrap_or_else(|| UnattendedStartupStatus {
            installed: false,
            platform: std::env::consts::OS.to_string(),
            mechanism: "OS startup".to_string(),
            config_path: String::new(),
            binary_path: "mateone".to_string(),
        });
    let pair_code = state.remote_access.access.current_or_issue_pair_code();
    let peers = state.remote_access.access.list_peers();
    let traffic = state.remote_access.access.telemetry.summarize("5m");
    let lan_urls = hardware
        .lan_ipv4s
        .iter()
        .map(|ip| format!("http://{ip}:{active_port}"))
        .collect();
    let tailscale_url = hardware
        .tailscale_ip
        .as_ref()
        .map(|ip| format!("http://{ip}:{active_port}"));
    let tunnel_url = tunnel.public_url.clone();
    let custom_public_url = config.custom_public_url.clone();
    let active_terminal_count = state.remote_access.active_terminal_count();
    let recent_events = state.remote_access.access.recent_events();
    RemoteOverviewResponse {
        config,
        hardware,
        gateway,
        tunnel,
        unattended,
        pair_code,
        peers,
        traffic,
        access_urls: AccessUrlsView {
            lan_urls,
            tailscale_url,
            tunnel_url,
            custom_public_url,
        },
        active_terminal_count,
        recent_events,
    }
}

/// Automatically resumes the single-port home remote access gateway on daemon startup
/// whenever the user previously enabled it (e.g., unattended reboot recovery).
pub fn spawn_gateway_autostart_if_enabled(state: RuntimeAppState) {
    crate::remote_platform::warm_local_hardware_cache();
    let cfg = state.remote_access.access.config();
    if !cfg.gateway_enabled {
        return;
    }
    let access = Arc::clone(&state.remote_access.access);
    let gw = Arc::clone(&state.remote_access.gateway);
    let bind_host = cfg.gateway_bind_host;
    let port = cfg.gateway_port;
    tokio::spawn(async move {
        if let Err(err) = gw.start(access, state, &bind_host, port).await {
            tracing::warn!("remote gateway autostart failed on {bind_host}:{port}: {err}");
        }
    });
}

fn spawn_relay_presence_sync(state: RuntimeAppState) {
    let cfg = state.remote_access.access.config();
    let relay_base = cfg
        .relay_url
        .clone()
        .unwrap_or_else(|| {
            let p = std::env::var("MATEONE_RELAY_PORT").unwrap_or_else(|_| "8083".to_string());
            format!("http://127.0.0.1:{p}")
        })
        .trim_end_matches('/')
        .to_string();
    let client = state.http.clone();
    tokio::spawn(async move {
        let payload = json!({
            "device_id": cfg.device_id,
            "user_id": "local",
            "device_name": cfg.device_name,
            "platform": std::env::consts::OS,
            "app": "mateone",
            "app_version": env!("CARGO_PKG_VERSION"),
            "remote_control_enabled": cfg.remote_control_enabled,
            "remote_desktop_enabled": cfg.remote_desktop_enabled,
            "busy": false,
            "online": true,
            "last_seen_at_ms": chrono::Utc::now().timestamp_millis(),
            "device_info": null,
            "capabilities": ["remote-terminal", "remote-desktop", "ssh-peer"]
        });
        let _ = client
            .post(format!("{relay_base}/v1/relay/devices"))
            .json(&payload)
            .send()
            .await;
    });
}

async fn get_overview(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(build_overview(&state).await)
}

async fn get_events(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(json!({ "events": state.remote_access.access.recent_events() }))
}

async fn stream_remote_events(
    State(state): State<RuntimeAppState>,
) -> Sse<impl futures::Stream<Item = Result<Event, Infallible>>> {
    let rx = state.remote_access.access.subscribe_stream();
    let stream = futures::stream::unfold(rx, |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(payload) => {
                    return Some((Ok(Event::default().event("remote_update").data(payload)), rx));
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });
    Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)).text("ping"))
}

async fn get_probe(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    let cfg = state.remote_access.access.config();
    let gw = state.remote_access.gateway.status(cfg.gateway_port);
    let gateway_rtt_ms: Option<u64> = if gw.running {
        let start = Instant::now();
        let addr = format!("127.0.0.1:{}", gw.port);
        match tokio::time::timeout(Duration::from_millis(800), TcpStream::connect(&addr)).await {
            Ok(Ok(_)) => Some(start.elapsed().as_millis().max(1) as u64),
            _ => None,
        }
    } else {
        None
    };

    let (relay_reachable, relay_rtt_ms): (bool, Option<u64>) = if let Some(relay) = cfg.relay_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let url = format!("{}/health", relay.trim_end_matches('/'));
        let start = Instant::now();
        match tokio::time::timeout(Duration::from_secs(2), state.http.get(&url).send()).await {
            Ok(Ok(resp)) => (
                resp.status().is_success() || resp.status().as_u16() == 404,
                Some(start.elapsed().as_millis().max(1) as u64),
            ),
            _ => (false, None),
        }
    } else {
        (false, None)
    };

    Json(json!({
        "gatewayRttMs": gateway_rtt_ms,
        "relayReachable": relay_reachable,
        "relayRttMs": relay_rtt_ms,
        "activeTerminalCount": state.remote_access.active_terminal_count(),
        "probedAtMs": chrono::Utc::now().timestamp_millis(),
    }))
}

async fn update_config(
    State(state): State<RuntimeAppState>,
    Json(body): Json<UpdateConfigBody>,
) -> impl IntoResponse {
    let patch = RemoteConfigPatch {
        device_name: body.device_name,
        remote_control_enabled: body.remote_control_enabled,
        remote_desktop_enabled: body.remote_desktop_enabled,
        remote_terminal_enabled: body.remote_terminal_enabled,
        remote_power_enabled: body.remote_power_enabled,
        remote_ssh_enabled: body.remote_ssh_enabled,
        gateway_port: body.gateway_port,
        gateway_bind_host: body.gateway_bind_host,
        custom_public_url: body.custom_public_url,
        relay_url: body.relay_url,
    };
    let res = state.remote_access.access.update_config(patch);
    match res {
        Ok(cfg) => {
            if !cfg.remote_control_enabled || !cfg.remote_terminal_enabled {
                state.remote_access.kill_all_terminals();
            }
            spawn_relay_presence_sync(state.clone());
            Json(build_overview(&state).await).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn start_gateway(
    State(state): State<RuntimeAppState>,
    body: Option<Json<GatewayStartBody>>,
) -> impl IntoResponse {
    let cur = state.remote_access.access.config();
    let req = body.map(|Json(b)| b);
    let port = req.as_ref().and_then(|b| b.port).unwrap_or(cur.gateway_port);
    let bind_host = req
        .as_ref()
        .and_then(|b| b.bind_host.clone())
        .unwrap_or(cur.gateway_bind_host.clone());
    if port != cur.gateway_port || bind_host != cur.gateway_bind_host {
        let _ = state.remote_access.access.update_config(RemoteConfigPatch {
            gateway_port: Some(port),
            gateway_bind_host: Some(bind_host.clone()),
            ..Default::default()
        });
    }
    match state
        .remote_access
        .gateway
        .start(Arc::clone(&state.remote_access.access), state.clone(), &bind_host, port)
        .await
    {
        Ok(_gw) => {
            state
                .remote_access
                .access
                .record_event("gateway_started", None, None, Some(&format!("{bind_host}:{port}")));
            Json(build_overview(&state).await).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn stop_gateway(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    state.remote_access.gateway.stop().await;
    state.remote_access.access.tunnel.stop();
    let _ = state.remote_access.access.set_gateway_enabled(false);
    state.remote_access.kill_all_terminals();
    state
        .remote_access
        .access
        .record_event("gateway_stopped", None, None, None);
    Json(build_overview(&state).await)
}

async fn issue_pair_code(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(state.remote_access.access.issue_fresh_pair_code())
}

async fn rotate_token(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    match state.remote_access.access.rotate_access_token() {
        Ok(tok) => Json(json!({ "accessToken": tok })).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn disconnect_peer(
    State(state): State<RuntimeAppState>,
    AxumPath(peer_id): AxumPath<String>,
) -> impl IntoResponse {
    match state.remote_access.access.disconnect_peer(&peer_id) {
        Ok(Some(peer)) => {
            state.remote_access.kill_peer_terminals(&peer_id);
            Json(json!({ "disconnected": true, "peer": peer })).into_response()
        }
        Ok(None) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "PEER_NOT_FOUND" })),
        )
            .into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn rename_peer(
    State(state): State<RuntimeAppState>,
    AxumPath(peer_id): AxumPath<String>,
    Json(body): Json<UpdatePeerBody>,
) -> impl IntoResponse {
    match state.remote_access.access.update_peer(
        &peer_id,
        body.device_name.as_deref(),
        body.mac_address.as_deref(),
    ) {
        Ok(Some(peer)) => Json(json!({ "peer": peer })).into_response(),
        Ok(None) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "PEER_NOT_FOUND" })),
        )
            .into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn delete_peer(
    State(state): State<RuntimeAppState>,
    AxumPath(peer_id): AxumPath<String>,
) -> impl IntoResponse {
    match state.remote_access.access.delete_peer(&peer_id) {
        Ok(deleted) => {
            if deleted {
                state.remote_access.kill_peer_terminals(&peer_id);
            }
            Json(json!({ "deleted": deleted })).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn revoke_peer(
    State(state): State<RuntimeAppState>,
    AxumPath(peer_id): AxumPath<String>,
) -> impl IntoResponse {
    match state.remote_access.access.revoke_peer(&peer_id) {
        Ok(revoked) => {
            if revoked {
                state.remote_access.kill_peer_terminals(&peer_id);
            }
            Json(json!({ "revoked": revoked })).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn disconnect_all(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    let count = state.remote_access.access.disconnect_all_peers();
    state.remote_access.kill_all_terminals();
    Json(json!({ "disconnected": count }))
}

async fn set_unattended(
    State(state): State<RuntimeAppState>,
    Json(body): Json<UnattendedBody>,
) -> impl IntoResponse {
    let Some(home) = user_home_dir() else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "HOME unavailable" }))).into_response();
    };
    let port = body
        .gateway_port
        .unwrap_or_else(|| state.remote_access.access.config().gateway_port);
    let res = if body.enabled {
        install_unattended_in_dir(&home, port, None)
    } else {
        uninstall_unattended_in_dir(&home)
    };
    match res {
        Ok(status) => Json(status).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn start_tunnel(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    let cfg = state.remote_access.access.config();
    let port = state.remote_access.gateway.status(cfg.gateway_port).port;
    match state.remote_access.access.tunnel.start_cloudflared(port) {
        Ok(st) => {
            state
                .remote_access
                .access
                .record_event("tunnel_started", None, None, st.public_url.as_deref());
            Json(st).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn stop_tunnel(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    state.remote_access.access.tunnel.stop();
    state
        .remote_access
        .access
        .record_event("tunnel_stopped", None, None, None);
    let port = state.remote_access.access.config().gateway_port;
    Json(state.remote_access.access.tunnel.status(port))
}

async fn get_traffic(
    State(state): State<RuntimeAppState>,
    Query(q): Query<TrafficQuery>,
) -> impl IntoResponse {
    Json(json!({
        "window": q.window,
        "rows": state.remote_access.access.telemetry.summarize(&q.window),
    }))
}

async fn get_desktop_snapshot(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let access = Arc::clone(&state.remote_access.access);
    if let Some(pid) = headers
        .get("x-mateone-peer-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        access.mark_peer_activity(Some(pid), "viewing");
    }
    match tokio::task::spawn_blocking(move || capture_desktop_snapshot(&access)).await {
        Ok(Ok(snap)) => Json(snap).into_response(),
        Ok(Err(e)) => {
            let code = if e == "REMOTE_DESKTOP_DISABLED" {
                StatusCode::FORBIDDEN
            } else {
                StatusCode::SERVICE_UNAVAILABLE
            };
            (code, Json(json!({ "error": e }))).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn create_power_challenge(
    State(state): State<RuntimeAppState>,
    Json(body): Json<PowerChallengeBody>,
) -> impl IntoResponse {
    match state.remote_access.access.issue_power_challenge(&body.action) {
        Ok(ch) => Json(ch).into_response(),
        Err(e) => {
            let code = if e == "REMOTE_POWER_DISABLED" {
                StatusCode::FORBIDDEN
            } else {
                StatusCode::BAD_REQUEST
            };
            (code, Json(json!({ "error": e }))).into_response()
        }
    }
}

async fn run_power_action(
    State(state): State<RuntimeAppState>,
    Json(body): Json<PowerExecuteBody>,
) -> impl IntoResponse {
    match state
        .remote_access
        .access
        .execute_power_action(&body.challenge_id, &body.action, body.dry_run)
    {
        Ok(res) => Json(res).into_response(),
        Err(e) => {
            let code = if e == "REMOTE_POWER_DISABLED" {
                StatusCode::FORBIDDEN
            } else {
                StatusCode::BAD_REQUEST
            };
            (code, Json(json!({ "error": e }))).into_response()
        }
    }
}

async fn send_wol(Json(body): Json<WolBody>) -> impl IntoResponse {
    match send_wol_magic_packet(&body.mac_address, body.broadcast_addr.as_deref()) {
        Ok(target) => Json(json!({ "sent": true, "target": target })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn authorize_ssh_key(
    State(state): State<RuntimeAppState>,
    Json(body): Json<AuthorizeKeyBody>,
) -> impl IntoResponse {
    if !state.remote_access.access.config().remote_ssh_enabled {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "REMOTE_SSH_DISABLED" })),
        )
            .into_response();
    }
    let Some(path) = default_authorized_keys_path() else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "HOME unavailable" })),
        )
            .into_response();
    };
    match authorize_peer_ssh_key_in_file(&path, &body.peer_id, &body.public_key) {
        Ok(()) => {
            let _ = state
                .remote_access
                .access
                .mark_peer_ssh_key_installed(&body.peer_id, true);
            Json(json!({ "authorized": true, "peerId": body.peer_id })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

async fn revoke_ssh_key(
    State(state): State<RuntimeAppState>,
    AxumPath(peer_id): AxumPath<String>,
) -> impl IntoResponse {
    let Some(path) = default_authorized_keys_path() else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "HOME unavailable" })),
        )
            .into_response();
    };
    match revoke_peer_ssh_key_in_file(&path, &peer_id) {
        Ok(removed) => {
            let _ = state
                .remote_access
                .access
                .mark_peer_ssh_key_installed(&peer_id, false);
            Json(json!({ "removed": removed, "peerId": peer_id })).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

pub(crate) async fn remote_terminal_ws(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    let peer_id = headers
        .get("x-mateone-peer-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    remote_terminal_ws_with_transport(state, ws, "lan", peer_id).await
}

pub(crate) async fn remote_terminal_ws_with_transport(
    state: RuntimeAppState,
    ws: WebSocketUpgrade,
    transport: &'static str,
    peer_id: Option<String>,
) -> impl IntoResponse {
    if !state.remote_access.access.is_remote_control_enabled_fast()
        || !state.remote_access.access.is_remote_terminal_enabled_fast()
    {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "REMOTE_TERMINAL_DISABLED" })),
        )
            .into_response();
    }
    ws.on_upgrade(move |socket| handle_remote_terminal(state, socket, transport, peer_id))
        .into_response()
}

struct PeerActivityGuard {
    access: Arc<RemoteAccessManager>,
    peer_id: Option<String>,
}

impl Drop for PeerActivityGuard {
    fn drop(&mut self) {
        if let Some(ref pid) = self.peer_id {
            self.access.mark_peer_activity(Some(pid), "idle");
        }
    }
}

async fn handle_remote_terminal(
    state: RuntimeAppState,
    socket: WebSocket,
    transport: &'static str,
    peer_id: Option<String>,
) {
    let _active_guard = ActiveTerminalGuard::acquire(&state.remote_access.active_terminal_count);
    let _activity_guard = PeerActivityGuard {
        access: Arc::clone(&state.remote_access.access),
        peer_id: peer_id.clone(),
    };
    if let Some(ref pid) = peer_id {
        state.remote_access.access.mark_peer_activity(Some(pid), "executing");
    }
    let (mut ws_tx, mut ws_rx) = socket.split();
    let mut kill_rx = state.remote_access.subscribe_terminal_kill();
    let telemetry = Arc::clone(&state.remote_access.access.telemetry);

    let (prog, args): (&str, &[&str]) = if cfg!(target_os = "windows") {
        ("cmd.exe", &["/Q"])
    } else if std::path::Path::new("/bin/zsh").exists() {
        ("/bin/zsh", &["-f", "-s"])
    } else {
        ("/bin/sh", &["-s"])
    };

    let mut child = match Command::new(prog)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("TERM", "dumb")
        .env("NO_COLOR", "1")
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            let _ = ws_tx
                .send(Message::Text(
                    json!({ "type": "error", "data": format!("Failed to spawn shell: {e}") })
                        .to_string()
                        .into(),
                ))
                .await;
            return;
        }
    };

    let Some(mut stdin) = child.stdin.take() else {
        let _ = child.kill().await;
        return;
    };
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let (out_tx, mut out_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    if let Some(mut so) = stdout {
        let tx = out_tx.clone();
        let tel = Arc::clone(&telemetry);
        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            while let Ok(n) = so.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                tel.record(transport, n as u64, 0);
                let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                if tx.send(json!({ "type": "output", "data": text }).to_string()).is_err() {
                    break;
                }
            }
        });
    }
    if let Some(mut se) = stderr {
        let tx = out_tx.clone();
        let tel = Arc::clone(&telemetry);
        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            while let Ok(n) = se.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                tel.record(transport, n as u64, 0);
                let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                if tx.send(json!({ "type": "output", "data": text }).to_string()).is_err() {
                    break;
                }
            }
        });
    }
    drop(out_tx);

    let _ = ws_tx
        .send(Message::Text(
            json!({ "type": "ready", "shell": prog }).to_string().into(),
        ))
        .await;

    loop {
        tokio::select! {
            kill_target = kill_rx.recv() => {
                match kill_target {
                    Ok(None) => {
                        let _ = ws_tx.send(Message::Text(json!({ "type": "closed", "reason": "disabled" }).to_string().into())).await;
                        break;
                    }
                    Ok(Some(ref target_id)) if peer_id.as_deref() == Some(target_id.as_str()) => {
                        let _ = ws_tx.send(Message::Text(json!({ "type": "closed", "reason": "revoked" }).to_string().into())).await;
                        break;
                    }
                    Ok(Some(_)) => continue,
                    Err(_) => break,
                }
            }
            out = out_rx.recv() => {
                match out {
                    Some(msg) => {
                        if ws_tx.send(Message::Text(msg.into())).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                }
            }
            incoming = ws_rx.next() => {
                match incoming {
                    Some(Ok(Message::Text(txt))) => {
                        let data_str = if let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) {
                            let kind = v.get("type").and_then(serde_json::Value::as_str).unwrap_or("");
                            if kind == "ping" {
                                let _ = ws_tx.send(Message::Text(json!({ "type": "pong" }).to_string().into())).await;
                                continue;
                            }
                            if kind == "input" {
                                v.get("data").and_then(serde_json::Value::as_str).unwrap_or("").to_string()
                            } else {
                                txt.to_string()
                            }
                        } else {
                            txt.to_string()
                        };
                        if !data_str.is_empty() {
                            let echoed = if data_str.ends_with('\n') {
                                format!("$ {data_str}")
                            } else {
                                format!("$ {data_str}\n")
                            };
                            let _ = ws_tx
                                .send(Message::Text(
                                    json!({ "type": "output", "data": echoed })
                                        .to_string()
                                        .into(),
                                ))
                                .await;
                            telemetry.record(transport, 0, data_str.len() as u64);
                            if stdin.write_all(data_str.as_bytes()).await.is_err() {
                                break;
                            }
                            let _ = stdin.flush().await;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }

    let _ = child.kill().await;
    let _ = child.wait().await;
}
