use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};

use axum::{
    body::{Body, Bytes},
    extract::{ConnectInfo, Path as AxumPath, Query, State},
    http::{header, HeaderMap, HeaderValue, Method, Request, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{any, get, post},
    Json, Router,
};
use futures::StreamExt;
use mateone_collections::{Mutex, RwLock};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::net::TcpListener;
use tokio::sync::{mpsc, watch};
use tokio_stream::wrappers::ReceiverStream;

use crate::remote_access::{PairedPeerView, RemoteAccessManager};
use crate::server::RuntimeAppState;

const SESSION_COOKIE_NAME: &str = "mateone_remote_session";
const MAX_PROXY_REQ_BYTES: u64 = 50 * 1024 * 1024;
const REQ_STREAM_CHANNEL_CAP: usize = 8;

#[derive(Debug, Clone, Copy)]
pub struct GatewayUpstreamPorts {
    pub bridge_port: u16,
    pub runtime_port: u16,
    pub relay_port: u16,
    pub mcp_port: u16,
}

impl GatewayUpstreamPorts {
    pub fn from_env() -> Self {
        Self {
            bridge_port: env_port("MATEONE_BRIDGE_PORT", 8081),
            runtime_port: env_port("MATEONE_RUNTIME_PORT", 8082),
            relay_port: env_port("MATEONE_RELAY_PORT", 8083),
            mcp_port: env_port("MATEONE_MCP_PORT", 8084),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayStatus {
    pub running: bool,
    pub bind_addr: Option<String>,
    pub port: u16,
    pub web_dir: Option<String>,
}

#[derive(Clone)]
struct GatewayInnerState {
    access: Arc<RemoteAccessManager>,
    runtime_state: RuntimeAppState,
    http: reqwest::Client,
    canonical_web_dir: Option<Arc<PathBuf>>,
    bridge_port: u16,
    runtime_port: u16,
    relay_port: u16,
    mcp_port: u16,
}

pub struct RemoteGatewayManager {
    shutdown_tx: Mutex<Option<watch::Sender<bool>>>,
    running_addr: RwLock<Option<String>>,
    running_port: RwLock<u16>,
    web_dir: RwLock<Option<PathBuf>>,
}

impl Default for RemoteGatewayManager {
    fn default() -> Self {
        Self::new()
    }
}

impl RemoteGatewayManager {
    pub fn new() -> Self {
        Self {
            shutdown_tx: Mutex::new(None),
            running_addr: RwLock::new(None),
            running_port: RwLock::new(0),
            web_dir: RwLock::new(None),
        }
    }

    pub fn status(&self, fallback_port: u16) -> GatewayStatus {
        let addr = self.running_addr.read().clone();
        let port = *self.running_port.read();
        let web_dir = self.web_dir.read().as_ref().map(|p| p.display().to_string());
        GatewayStatus {
            running: addr.is_some(),
            bind_addr: addr,
            port: if port > 0 { port } else { fallback_port },
            web_dir,
        }
    }

    pub async fn start(
        &self,
        access: Arc<RemoteAccessManager>,
        runtime_state: RuntimeAppState,
        bind_host: &str,
        port: u16,
    ) -> Result<GatewayStatus, String> {
        self.start_with_options(
            access,
            runtime_state,
            bind_host,
            port,
            resolve_web_dist_dir(),
            GatewayUpstreamPorts::from_env(),
        )
        .await
    }

    pub async fn start_with_options(
        &self,
        access: Arc<RemoteAccessManager>,
        runtime_state: RuntimeAppState,
        bind_host: &str,
        port: u16,
        web_dir_override: Option<PathBuf>,
        ports: GatewayUpstreamPorts,
    ) -> Result<GatewayStatus, String> {
        self.stop().await;

        let ip: std::net::IpAddr = bind_host
            .trim()
            .parse()
            .map_err(|e| format!("invalid bind host '{bind_host}': {e}"))?;
        let addr = SocketAddr::new(ip, port);
        let listener = TcpListener::bind(addr)
            .await
            .map_err(|e| format!("failed to bind gateway {addr}: {e}"))?;
        let local_addr = listener
            .local_addr()
            .map_err(|e| format!("local_addr failed: {e}"))?;

        let web_dir = web_dir_override.map(|p| std::fs::canonicalize(&p).unwrap_or(p));
        let http = build_tuned_proxy_client()?;

        let inner = GatewayInnerState {
            access: Arc::clone(&access),
            runtime_state,
            http,
            canonical_web_dir: web_dir.clone().map(Arc::new),
            bridge_port: ports.bridge_port,
            runtime_port: ports.runtime_port,
            relay_port: ports.relay_port,
            mcp_port: ports.mcp_port,
        };

        let router = build_gateway_router(inner);
        let (tx, mut rx) = watch::channel(false);
        *self.shutdown_tx.lock() = Some(tx);
        *self.running_addr.write() = Some(local_addr.to_string());
        *self.running_port.write() = local_addr.port();
        *self.web_dir.write() = web_dir;
        let _ = access.set_gateway_enabled(true);

        tracing::info!("mateone remote gateway listening on http://{local_addr}");

        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async move {
                while !*rx.borrow() {
                    if rx.changed().await.is_err() {
                        break;
                    }
                }
            })
            .await;
        });

        Ok(self.status(local_addr.port()))
    }

    pub async fn stop(&self) {
        if let Some(tx) = self.shutdown_tx.lock().take() {
            let _ = tx.send(true);
        }
        *self.running_addr.write() = None;
        *self.running_port.write() = 0;
    }
}

impl Drop for RemoteGatewayManager {
    fn drop(&mut self) {
        if let Some(tx) = self.shutdown_tx.lock().take() {
            let _ = tx.send(true);
        }
    }
}

fn build_tuned_proxy_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .tcp_nodelay(true)
        .pool_max_idle_per_host(32)
        .pool_idle_timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| format!("build proxy client failed: {e}"))
}

fn env_port(key: &str, default: u16) -> u16 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .filter(|&p| p > 0)
        .unwrap_or(default)
}

pub fn resolve_web_dist_dir() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(env_dir) = std::env::var("MATEONE_WEB_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("web-dist"));
            if let Some(prefix) = exe_dir.parent() {
                candidates.push(prefix.join("share").join("mateone").join("web-dist"));
            }
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let trimmed = home.trim();
        if !trimmed.is_empty() {
            candidates.push(
                PathBuf::from(trimmed)
                    .join(".local")
                    .join("share")
                    .join("mateone")
                    .join("web-dist"),
            );
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("apps").join("web").join("dist"));
        candidates.push(cwd.join("..").join("..").join("apps").join("web").join("dist"));
        candidates.push(cwd.join("web-dist"));
    }
    candidates
        .into_iter()
        .find(|d| d.join("index.html").is_file())
        .map(|d| std::fs::canonicalize(&d).unwrap_or(d))
}

fn build_gateway_router(state: GatewayInnerState) -> Router {
    Router::new()
        .route("/_gw/auth/status", get(gw_auth_status))
        .route("/_gw/auth/claim", post(gw_auth_claim))
        .route("/_gw/auth/logout", post(gw_auth_logout))
        .route("/_gw/runtime/v1/ssh/pty/{session_id}/ws", get(gw_ssh_pty_ws))
        .route("/_gw/runtime/v1/remote/terminal/ws", get(gw_remote_terminal_ws))
        .route("/_gw/bridge/{*path}", any(proxy_bridge))
        .route("/_gw/runtime/{*path}", any(proxy_runtime))
        .route("/_gw/relay/{*path}", any(proxy_relay))
        .route("/_gw/mcp/{*path}", any(proxy_mcp))
        .route("/s/{*path}", get(proxy_public_artifact_path))
        .route("/_blob/{*path}", get(proxy_public_artifact_path))
        .fallback(serve_gateway_static)
        .with_state(state)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaimBody {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    access_token: Option<String>,
    #[serde(default)]
    device_name: Option<String>,
    #[serde(default)]
    platform: Option<String>,
}

fn extract_cookie_token(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let trimmed = part.trim();
        if let Some(val) = trimmed.strip_prefix(&format!("{SESSION_COOKIE_NAME}=")) {
            let v = val.trim();
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

fn extract_request_token(headers: &HeaderMap, query: Option<&str>) -> Option<String> {
    if let Some(tok) = headers
        .get("x-mateone-remote-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(tok.to_string());
    }
    if let Some(tok) = extract_cookie_token(headers) {
        return Some(tok);
    }
    if let Some(q) = query {
        for pair in q.split('&') {
            if let Some(val) = pair.strip_prefix("remote_token=") {
                if !val.trim().is_empty() {
                    return Some(val.trim().to_string());
                }
            }
        }
    }
    None
}

fn detect_transport(headers: &HeaderMap) -> &'static str {
    if headers.contains_key("cf-connecting-ip")
        || headers.contains_key("x-forwarded-for")
        || headers.contains_key("cf-ray")
    {
        "tunnel"
    } else {
        "lan"
    }
}

fn detect_remote_ip(headers: &HeaderMap, peer_addr: SocketAddr) -> String {
    for name in ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"] {
        if let Some(val) = headers.get(name).and_then(|v| v.to_str().ok()) {
            let first = val.split(',').next().unwrap_or("").trim();
            if !first.is_empty() {
                return first.to_string();
            }
        }
    }
    peer_addr.ip().to_string()
}

fn authenticate_request(
    access: &RemoteAccessManager,
    headers: &HeaderMap,
    query: Option<&str>,
) -> Result<(PairedPeerView, &'static str), Response> {
    let transport = detect_transport(headers);
    let Some(token) = extract_request_token(headers, query) else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "UNAUTHORIZED", "message": "Remote authentication required" })),
        )
            .into_response());
    };
    let Some(peer) = access.verify_session_or_token(&token, transport) else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "INVALID_SESSION", "message": "Remote session revoked or expired" })),
        )
            .into_response());
    };
    if !access.is_remote_control_enabled_fast() {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "REMOTE_CONTROL_DISABLED", "message": "Remote control is paused on host" })),
        )
            .into_response());
    }
    Ok((peer, transport))
}

async fn gw_auth_status(
    State(state): State<GatewayInnerState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let cfg = state.access.config();
    let transport = detect_transport(&headers);
    let peer = extract_request_token(&headers, None)
        .and_then(|tok| state.access.verify_session_or_token(&tok, transport));
    Json(json!({
        "authenticated": peer.is_some(),
        "remoteControlEnabled": cfg.remote_control_enabled,
        "remoteDesktopEnabled": cfg.remote_desktop_enabled,
        "remoteTerminalEnabled": cfg.remote_terminal_enabled,
        "deviceId": cfg.device_id,
        "deviceName": cfg.device_name,
        "peerId": peer.as_ref().map(|p| p.peer_id.as_str()),
        "peerName": peer.as_ref().map(|p| p.device_name.as_str()),
    }))
}

async fn gw_auth_claim(
    State(state): State<GatewayInnerState>,
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<ClaimBody>,
) -> Response {
    let transport = detect_transport(&headers);
    let remote_ip = detect_remote_ip(&headers, peer_addr);
    match state.access.claim_auth(
        body.code.as_deref(),
        body.access_token.as_deref(),
        body.device_name.as_deref().unwrap_or("Remote Browser"),
        body.platform.as_deref().unwrap_or("web"),
        &remote_ip,
        transport,
    ) {
        Ok(res) => {
            let cookie = format!(
                "{SESSION_COOKIE_NAME}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000",
                res.session_token
            );
            let cfg = state.access.config();
            let mut resp = Json(json!({
                "authenticated": true,
                "peer": res.peer,
                "remoteControlEnabled": cfg.remote_control_enabled,
                "deviceName": cfg.device_name,
            }))
            .into_response();
            if let Ok(hv) = HeaderValue::from_str(&cookie) {
                resp.headers_mut().insert(header::SET_COOKIE, hv);
            }
            resp
        }
        Err(code) if code == "RATE_LIMITED" => (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": code, "message": "Too many failed pairing attempts. Please retry shortly." })),
        )
            .into_response(),
        Err(code) => (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": code, "message": "Invalid pairing code or access token" })),
        )
            .into_response(),
    }
}

async fn gw_auth_logout(State(state): State<GatewayInnerState>, headers: HeaderMap) -> Response {
    if let Some(tok) = extract_cookie_token(&headers) {
        let _ = state.access.revoke_by_session_token(&tok);
    }
    let clear = format!("{SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    let mut resp = Json(json!({ "loggedOut": true })).into_response();
    if let Ok(hv) = HeaderValue::from_str(&clear) {
        resp.headers_mut().insert(header::SET_COOKIE, hv);
    }
    resp
}

async fn gw_ssh_pty_ws(
    State(state): State<GatewayInnerState>,
    headers: HeaderMap,
    uri: Uri,
    ws: axum::extract::ws::WebSocketUpgrade,
    AxumPath(session_id): AxumPath<String>,
    q: Query<crate::server_ssh::PtyWsQuery>,
) -> Response {
    if let Err(resp) = authenticate_request(&state.access, &headers, uri.query()) {
        return resp;
    }
    crate::server_ssh::pty_ws(State(state.runtime_state), ws, AxumPath(session_id), q)
        .await
        .into_response()
}

async fn gw_remote_terminal_ws(
    State(state): State<GatewayInnerState>,
    headers: HeaderMap,
    uri: Uri,
    ws: axum::extract::ws::WebSocketUpgrade,
) -> Response {
    let (peer, transport) = match authenticate_request(&state.access, &headers, uri.query()) {
        Ok(ok) => ok,
        Err(resp) => return resp,
    };
    let peer_id = if peer.peer_id == "master_token" {
        None
    } else {
        Some(peer.peer_id)
    };
    crate::server_remote::remote_terminal_ws_with_transport(
        state.runtime_state,
        ws,
        transport,
        peer_id,
    )
    .await
    .into_response()
}

async fn proxy_public_artifact_path(
    State(state): State<GatewayInnerState>,
    req: Request<Body>,
) -> Response {
    let path_q = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/");
    let url = format!("http://127.0.0.1:{}{}", state.runtime_port, path_q);
    match state.http.get(&url).send().await {
        Ok(resp) => {
            let status = resp.status();
            let mut out_headers = HeaderMap::new();
            for name in [
                header::CONTENT_TYPE,
                header::CONTENT_SECURITY_POLICY,
                header::X_CONTENT_TYPE_OPTIONS,
                header::REFERRER_POLICY,
                header::ACCESS_CONTROL_ALLOW_ORIGIN,
                header::CACHE_CONTROL,
            ] {
                if let Some(v) = resp.headers().get(&name) {
                    out_headers.insert(name, v.clone());
                }
            }
            match resp.bytes().await {
                Ok(bytes) => (status, out_headers, bytes).into_response(),
                Err(_) => (StatusCode::BAD_GATEWAY, "upstream read failed").into_response(),
            }
        }
        Err(_) => (StatusCode::BAD_GATEWAY, "runtime unavailable").into_response(),
    }
}

async fn proxy_bridge(
    State(state): State<GatewayInnerState>,
    AxumPath(path): AxumPath<String>,
    req: Request<Body>,
) -> Response {
    let port = state.bridge_port;
    proxy_to_local(state, port, &path, req).await
}

async fn proxy_runtime(
    State(state): State<GatewayInnerState>,
    AxumPath(path): AxumPath<String>,
    req: Request<Body>,
) -> Response {
    let port = state.runtime_port;
    proxy_to_local(state, port, &path, req).await
}

async fn proxy_relay(
    State(state): State<GatewayInnerState>,
    AxumPath(path): AxumPath<String>,
    req: Request<Body>,
) -> Response {
    let port = state.relay_port;
    proxy_to_local(state, port, &path, req).await
}

async fn proxy_mcp(
    State(state): State<GatewayInnerState>,
    AxumPath(path): AxumPath<String>,
    req: Request<Body>,
) -> Response {
    let port = state.mcp_port;
    proxy_to_local(state, port, &path, req).await
}

async fn proxy_to_local(
    state: GatewayInnerState,
    upstream_port: u16,
    path: &str,
    req: Request<Body>,
) -> Response {
    let query = req.uri().query().map(str::to_string);
    let (peer, transport) =
        match authenticate_request(&state.access, req.headers(), query.as_deref()) {
            Ok(ok) => ok,
            Err(resp) => return resp,
        };

    if let Some(cl) = req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok())
    {
        if cl > MAX_PROXY_REQ_BYTES {
            return (StatusCode::PAYLOAD_TOO_LARGE, "Request body too large").into_response();
        }
    }

    let clean_path = path.trim_start_matches('/');
    let target = match &query {
        Some(q) if !q.is_empty() => format!("http://127.0.0.1:{upstream_port}/{clean_path}?{q}"),
        _ => format!("http://127.0.0.1:{upstream_port}/{clean_path}"),
    };

    let method = match reqwest::Method::from_bytes(req.method().as_str().as_bytes()) {
        Ok(m) => m,
        Err(_) => return (StatusCode::BAD_REQUEST, "Invalid HTTP method").into_response(),
    };

    let req_headers = req.headers().clone();
    let has_body = !matches!(method, reqwest::Method::GET | reqwest::Method::HEAD);
    let mut out_req = state.http.request(method, &target);
    for (name, val) in &req_headers {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "host"
                | "connection"
                | "content-length"
                | "origin"
                | "cookie"
                | "accept-encoding"
                | "x-mateone-peer-id"
        ) {
            continue;
        }
        out_req = out_req.header(name.as_str(), val.as_bytes());
    }
    if peer.peer_id != "master_token" {
        out_req = out_req.header("x-mateone-peer-id", peer.peer_id.as_str());
    }

    if has_body {
        // Zero-buffering streaming request forwarder with lock-free RX accounting and 50 MiB cap.
        let mut data_stream = req.into_body().into_data_stream();
        let (tx, rx) = mpsc::channel::<Result<Bytes, std::io::Error>>(REQ_STREAM_CHANNEL_CAP);
        let access_rx = Arc::clone(&state.access);
        let total_rx = Arc::new(AtomicU64::new(0));
        tokio::spawn(async move {
            while let Some(chunk) = data_stream.next().await {
                match chunk {
                    Ok(bytes) => {
                        let new_total =
                            total_rx.fetch_add(bytes.len() as u64, Ordering::Relaxed)
                                + bytes.len() as u64;
                        if new_total > MAX_PROXY_REQ_BYTES {
                            let _ = tx
                                .send(Err(std::io::Error::new(
                                    std::io::ErrorKind::InvalidData,
                                    "request body exceeds 50 MiB limit",
                                )))
                                .await;
                            break;
                        }
                        access_rx.telemetry.record(transport, 0, bytes.len() as u64);
                        if tx.send(Ok(bytes)).await.is_err() {
                            break;
                        }
                    }
                    Err(e) => {
                        let _ = tx.send(Err(std::io::Error::other(e.to_string()))).await;
                        break;
                    }
                }
            }
        });
        out_req = out_req.body(reqwest::Body::wrap_stream(ReceiverStream::new(rx)));
    }

    let upstream = match out_req.send().await {
        Ok(r) => r,
        Err(e) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": "UPSTREAM_UNREACHABLE", "message": e.to_string() })),
            )
                .into_response();
        }
    };

    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut builder = Response::builder().status(status);
    for (name, val) in upstream.headers() {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "transfer-encoding" | "connection" | "content-encoding" | "content-length"
        ) {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (
            header::HeaderName::from_bytes(name.as_str().as_bytes()),
            HeaderValue::from_bytes(val.as_bytes()),
        ) {
            builder = builder.header(hn, hv);
        }
    }
    builder = builder.header("x-accel-buffering", "no");

    let access_ref = Arc::clone(&state.access);
    let byte_stream = upstream.bytes_stream().map(move |chunk| {
        if let Ok(ref b) = chunk {
            access_ref.telemetry.record(transport, b.len() as u64, 0);
        }
        chunk.map_err(std::io::Error::other)
    });

    builder
        .body(Body::from_stream(byte_stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json" | "map") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

fn resolve_safe_asset(canonical_root: &Path, request_path: &str) -> Result<Option<PathBuf>, StatusCode> {
    let trimmed = request_path.split('?').next().unwrap_or("");
    let lower = trimmed.to_ascii_lowercase();
    if trimmed.contains('\0')
        || trimmed.contains('\\')
        || lower.contains("%2e%2e")
        || lower.contains("%2f")
        || lower.contains("%5c")
    {
        return Err(StatusCode::FORBIDDEN);
    }
    let rel_str = trimmed.trim_start_matches('/');
    for comp in Path::new(rel_str).components() {
        if matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err(StatusCode::FORBIDDEN);
        }
    }
    let candidate = if rel_str.is_empty() {
        canonical_root.join("index.html")
    } else {
        canonical_root.join(rel_str)
    };
    if !candidate.exists() {
        return Ok(None);
    }
    let Ok(canonical_target) = std::fs::canonicalize(&candidate) else {
        return Ok(None);
    };
    if !canonical_target.starts_with(canonical_root) {
        return Err(StatusCode::FORBIDDEN);
    }
    if canonical_target.is_dir() {
        let index = canonical_target.join("index.html");
        return Ok(index.is_file().then_some(index));
    }
    Ok(Some(canonical_target))
}

fn weak_etag_from_meta(meta: &std::fs::Metadata) -> String {
    let len = meta.len();
    let nanos = meta
        .modified()
        .ok()
        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("W/\"{len:x}-{nanos:x}\"")
}

fn inject_gateway_boot_hint(bytes: Vec<u8>, device_id: &str, device_name: &str) -> Vec<u8> {
    let Ok(html) = String::from_utf8(bytes.clone()) else {
        return bytes;
    };
    let hint = json!({
        "enabled": true,
        "deviceId": device_id,
        "deviceName": device_name,
    });
    let snippet = format!("<script>window.__MATEONE_REMOTE_GATEWAY__={hint};</script>");
    if let Some(pos) = html.to_ascii_lowercase().find("</head>") {
        let mut out = String::with_capacity(html.len() + snippet.len());
        out.push_str(&html[..pos]);
        out.push_str(&snippet);
        out.push_str(&html[pos..]);
        return out.into_bytes();
    }
    format!("{snippet}{html}").into_bytes()
}

async fn serve_gateway_static(
    State(state): State<GatewayInnerState>,
    req: Request<Body>,
) -> Response {
    let method = req.method().clone();
    if method != Method::GET && method != Method::HEAD {
        return (StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed").into_response();
    }
    let Some(root) = state.canonical_web_dir.as_ref() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            "MateOne web dist not built yet. Run npm --prefix apps/web run build.",
        )
            .into_response();
    };
    let req_path = req.uri().path();
    let asset = match resolve_safe_asset(root, req_path) {
        Ok(Some(p)) => p,
        Ok(None) => {
            if req_path.starts_with("/assets/") {
                return (StatusCode::NOT_FOUND, "Asset not found").into_response();
            }
            root.join("index.html")
        }
        Err(st) => return (st, "Forbidden").into_response(),
    };
    let is_index = asset.file_name().is_some_and(|n| n == "index.html");
    let etag = if !is_index {
        tokio::fs::metadata(&asset)
            .await
            .ok()
            .map(|m| weak_etag_from_meta(&m))
    } else {
        None
    };

    if let Some(ref tag) = etag {
        if req
            .headers()
            .get(header::IF_NONE_MATCH)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.trim() == tag.as_str())
        {
            return Response::builder()
                .status(StatusCode::NOT_MODIFIED)
                .header(header::ETAG, tag.as_str())
                .header(header::CACHE_CONTROL, "public, max-age=3600")
                .body(Body::empty())
                .unwrap_or_else(|_| StatusCode::NOT_MODIFIED.into_response());
        }
    }

    let Ok(raw) = tokio::fs::read(&asset).await else {
        return (StatusCode::NOT_FOUND, "File not found").into_response();
    };
    let body_bytes = if is_index {
        let cfg = state.access.config();
        inject_gateway_boot_hint(raw, &cfg.device_id, &cfg.device_name)
    } else {
        raw
    };
    let ct = mime_for_path(&asset);
    let len = body_bytes.len().to_string();
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from(body_bytes)
    };
    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, ct)
        .header(header::CONTENT_LENGTH, len)
        .header(
            header::CACHE_CONTROL,
            if is_index {
                "no-cache"
            } else {
                "public, max-age=3600"
            },
        )
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    if let Some(tag) = etag {
        builder = builder.header(header::ETAG, tag);
    }
    builder
        .body(body)
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote_access::RemoteConfigPatch;
    use std::time::Instant;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn raw_http(addr: SocketAddr, req: &str) -> String {
        let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
        s.write_all(req.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        s.read_to_end(&mut buf).await.unwrap();
        String::from_utf8_lossy(&buf).into_owned()
    }

    fn setup_inner(
        dir: &Path,
        mock_port: u16,
        web_dir: Option<PathBuf>,
    ) -> (Arc<RemoteAccessManager>, GatewayInnerState) {
        let access = Arc::new(RemoteAccessManager::open_at(dir.join("remote-access.json")));
        access
            .update_config(RemoteConfigPatch {
                remote_control_enabled: Some(true),
                ..Default::default()
            })
            .unwrap();
        let inner = GatewayInnerState {
            access: Arc::clone(&access),
            runtime_state: RuntimeAppState::with_local_store(Arc::new(
                crate::local_store::LocalWorkspaceStore::open_at(dir.join("local.json")),
            )),
            http: build_tuned_proxy_client().unwrap(),
            canonical_web_dir: web_dir.map(Arc::new),
            bridge_port: mock_port,
            runtime_port: mock_port,
            relay_port: mock_port,
            mcp_port: mock_port,
        };
        (access, inner)
    }

    #[tokio::test]
    async fn gateway_enforces_pair_code_control_toggle_and_revocation() {
        let mock_app = Router::new().route("/ping", get(|| async { Json(json!({"pong": true})) }));
        let mock_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_port = mock_l.local_addr().unwrap().port();
        let mock_srv = tokio::spawn(async move {
            let _ = axum::serve(mock_l, mock_app).await;
        });

        let dir = std::env::temp_dir().join(format!("mateone_gw_test_{}", uuid::Uuid::new_v4().simple()));
        let _ = std::fs::create_dir_all(&dir);
        let (access, inner) = setup_inner(&dir, mock_port, None);
        let pair = access.issue_fresh_pair_code();

        let gw_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let gw_addr = gw_l.local_addr().unwrap();
        let gw_srv = tokio::spawn(async move {
            let _ = axum::serve(
                gw_l,
                build_gateway_router(inner).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let r1 = raw_http(gw_addr, "GET /_gw/runtime/ping HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").await;
        assert!(r1.starts_with("HTTP/1.1 401"), "expected 401 got {r1}");

        let body = format!(r#"{{"code":"{}","deviceName":"QA-Phone","platform":"ios"}}"#, pair.code);
        let claim_req = format!(
            "POST /_gw/auth/claim HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let r2 = raw_http(gw_addr, &claim_req).await;
        assert!(r2.starts_with("HTTP/1.1 200"), "expected 200 got {r2}");
        // Verify ConnectInfo captured real IP 127.0.0.1 instead of placeholder "lan-peer"
        assert!(r2.contains("\"remoteIp\":\"127.0.0.1\""), "expected real IP in {r2}");
        let cookie_line = r2
            .lines()
            .find(|l| l.to_ascii_lowercase().starts_with("set-cookie:"))
            .unwrap();
        let cookie_kv = cookie_line.split(':').nth(1).unwrap().trim().split(';').next().unwrap();

        let authed_req = format!(
            "GET /_gw/runtime/ping HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: {cookie_kv}\r\nConnection: close\r\n\r\n"
        );
        let r3 = raw_http(gw_addr, &authed_req).await;
        assert!(r3.starts_with("HTTP/1.1 200"), "expected 200 got {r3}");
        assert!(r3.contains("\"pong\":true"));
        assert!(!access.telemetry.summarize("5m").is_empty());

        access
            .update_config(RemoteConfigPatch {
                remote_control_enabled: Some(false),
                ..Default::default()
            })
            .unwrap();
        let r4 = raw_http(gw_addr, &authed_req).await;
        assert!(r4.starts_with("HTTP/1.1 403"), "expected 403 got {r4}");

        access
            .update_config(RemoteConfigPatch {
                remote_control_enabled: Some(true),
                ..Default::default()
            })
            .unwrap();
        let peer_id = access.list_peers()[0].peer_id.clone();
        assert!(access.revoke_peer(&peer_id).unwrap());
        let r5 = raw_http(gw_addr, &authed_req).await;
        assert!(r5.starts_with("HTTP/1.1 401"), "expected 401 got {r5}");

        gw_srv.abort();
        mock_srv.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn gateway_rate_limits_pairing_brute_force_and_serves_etag_304() {
        let dir = std::env::temp_dir().join(format!("mateone_gw_rl_{}", uuid::Uuid::new_v4().simple()));
        let web = dir.join("web");
        std::fs::create_dir_all(web.join("assets")).unwrap();
        std::fs::write(web.join("index.html"), "<html><head></head><body>ok</body></html>").unwrap();
        std::fs::write(web.join("assets").join("app.js"), "console.log('fast');").unwrap();

        let (access, inner) = setup_inner(&dir, 9, Some(std::fs::canonicalize(&web).unwrap()));
        let _ = access.issue_fresh_pair_code();
        let gw_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let gw_addr = gw_l.local_addr().unwrap();
        let gw_srv = tokio::spawn(async move {
            let _ = axum::serve(
                gw_l,
                build_gateway_router(inner).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let bad_body = r#"{"code":"000000","deviceName":"Brute"}"#;
        let bad_req = format!(
            "POST /_gw/auth/claim HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{bad_body}",
            bad_body.len()
        );
        for _ in 0..10 {
            let r = raw_http(gw_addr, &bad_req).await;
            assert!(r.starts_with("HTTP/1.1 401"), "expected 401 got {r}");
        }
        let r_limited = raw_http(gw_addr, &bad_req).await;
        assert!(r_limited.starts_with("HTTP/1.1 429"), "expected 429 got {r_limited}");

        // Static ETag + 304 check
        let a1 = raw_http(gw_addr, "GET /assets/app.js HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").await;
        assert!(a1.starts_with("HTTP/1.1 200"));
        let etag = a1
            .lines()
            .find(|l| l.to_ascii_lowercase().starts_with("etag:"))
            .unwrap()
            .split_once(':')
            .unwrap()
            .1
            .trim();
        let a2 = raw_http(
            gw_addr,
            &format!("GET /assets/app.js HTTP/1.1\r\nHost: 127.0.0.1\r\nIf-None-Match: {etag}\r\nConnection: close\r\n\r\n"),
        )
        .await;
        assert!(a2.starts_with("HTTP/1.1 304"), "expected 304 got {a2}");

        gw_srv.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn gateway_handles_1000_concurrent_requests_with_lock_free_telemetry() {
        let mock_app = Router::new().route("/ping", get(|| async { Json(json!({"pong": true})) }));
        let mock_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_port = mock_l.local_addr().unwrap().port();
        let mock_srv = tokio::spawn(async move {
            let _ = axum::serve(mock_l, mock_app).await;
        });

        let dir = std::env::temp_dir().join(format!("mateone_gw_bench_{}", uuid::Uuid::new_v4().simple()));
        let _ = std::fs::create_dir_all(&dir);
        let (access, inner) = setup_inner(&dir, mock_port, None);
        let code = access.issue_fresh_pair_code();
        let session = access
            .claim_auth(Some(&code.code), None, "Bench", "macos", "127.0.0.1", "lan")
            .unwrap()
            .session_token;

        let gw_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let gw_addr = gw_l.local_addr().unwrap();
        let gw_srv = tokio::spawn(async move {
            let _ = axum::serve(
                gw_l,
                build_gateway_router(inner).into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = build_tuned_proxy_client().unwrap();
        let url = format!("http://{gw_addr}/_gw/runtime/ping");
        let cookie = format!("{SESSION_COOKIE_NAME}={session}");
        let start = Instant::now();
        let total_reqs: usize = 1000;
        let concurrency: usize = 40;
        let per_worker = total_reqs / concurrency;

        let mut handles = Vec::with_capacity(concurrency);
        for _ in 0..concurrency {
            let c = client.clone();
            let u = url.clone();
            let ck = cookie.clone();
            handles.push(tokio::spawn(async move {
                let mut ok = 0usize;
                for _ in 0..per_worker {
                    let resp = c.get(&u).header("Cookie", &ck).send().await.unwrap();
                    if resp.status() == reqwest::StatusCode::OK {
                        let _ = resp.bytes().await.unwrap();
                        ok += 1;
                    }
                }
                ok
            }));
        }
        let mut succeeded = 0usize;
        for h in handles {
            succeeded += h.await.unwrap();
        }
        let elapsed = start.elapsed();
        let rps = (succeeded as f64) / elapsed.as_secs_f64();
        let avg_ms = (elapsed.as_secs_f64() * 1000.0) / (succeeded as f64);
        assert_eq!(succeeded, total_reqs);
        let summary = access.telemetry.summarize("5m");
        assert_eq!(summary[0].transport, "lan");
        assert_eq!(summary[0].tx_bytes, (total_reqs as u64) * 13); // "{\"pong\":true}".len() == 13
        println!(
            "[BENCH] {total_reqs} proxied reqs in {:.2}ms ({:.0} req/s, avg {:.3}ms/req), exact tx={}B",
            elapsed.as_secs_f64() * 1000.0,
            rps,
            avg_ms,
            summary[0].tx_bytes
        );

        gw_srv.abort();
        mock_srv.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
