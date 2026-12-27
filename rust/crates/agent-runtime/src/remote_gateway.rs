use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::{
    body::Body,
    extract::{Path as AxumPath, Query, State},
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
use tokio::sync::watch;

use crate::remote_access::{PairedPeerView, RemoteAccessManager};
use crate::server::RuntimeAppState;

const SESSION_COOKIE_NAME: &str = "mateone_remote_session";
const MAX_PROXY_REQ_BYTES: usize = 50 * 1024 * 1024;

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
    web_dir: Option<Arc<PathBuf>>,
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

        let web_dir = resolve_web_dist_dir();
        let http = reqwest::Client::builder()
            .no_proxy()
            .build()
            .map_err(|e| format!("build proxy client failed: {e}"))?;

        let inner = GatewayInnerState {
            access: Arc::clone(&access),
            runtime_state,
            http,
            web_dir: web_dir.clone().map(Arc::new),
            bridge_port: env_port("MATEONE_BRIDGE_PORT", 8081),
            runtime_port: env_port("MATEONE_RUNTIME_PORT", 8082),
            relay_port: env_port("MATEONE_RELAY_PORT", 8083),
            mcp_port: env_port("MATEONE_MCP_PORT", 8084),
        };

        let router = build_gateway_router(inner);
        let (tx, mut rx) = watch::channel(false);
        *self.shutdown_tx.lock() = Some(tx);
        *self.running_addr.write() = Some(local_addr.to_string());
        *self.running_port.write() = local_addr.port();
        *self.web_dir.write() = web_dir;
        let _ = access.set_gateway_enabled(true);

        let running_addr_ref = self.running_addr.read().clone();
        tracing::info!("mateone remote gateway listening on http://{local_addr}");
        let _ = running_addr_ref;

        tokio::spawn(async move {
            let _ = axum::serve(listener, router)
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

fn detect_remote_ip(headers: &HeaderMap) -> String {
    for name in ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"] {
        if let Some(val) = headers.get(name).and_then(|v| v.to_str().ok()) {
            let first = val.split(',').next().unwrap_or("").trim();
            if !first.is_empty() {
                return first.to_string();
            }
        }
    }
    "lan-peer".to_string()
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
    if !access.config().remote_control_enabled {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "REMOTE_CONTROL_DISABLED", "message": "Remote control is paused on host" })),
        )
            .into_response());
    }
    Ok((peer, transport))
}

async fn gw_auth_status(State(state): State<GatewayInnerState>, headers: HeaderMap) -> impl IntoResponse {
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
    headers: HeaderMap,
    Json(body): Json<ClaimBody>,
) -> Response {
    let transport = detect_transport(&headers);
    let remote_ip = detect_remote_ip(&headers);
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
    if let Err(resp) = authenticate_request(&state.access, &headers, uri.query()) {
        return resp;
    }
    crate::server_remote::remote_terminal_ws(State(state.runtime_state), ws)
        .await
        .into_response()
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
    let (_peer, transport) = match authenticate_request(&state.access, req.headers(), query.as_deref()) {
        Ok(ok) => ok,
        Err(resp) => return resp,
    };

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
    let req_body_bytes = match axum::body::to_bytes(req.into_body(), MAX_PROXY_REQ_BYTES).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::PAYLOAD_TOO_LARGE, "Request body too large").into_response(),
    };
    let rx_len = req_body_bytes.len() as u64;

    let mut out_req = state.http.request(method, &target);
    for (name, val) in &req_headers {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "host" | "connection" | "content-length" | "origin" | "cookie" | "accept-encoding"
        ) {
            continue;
        }
        out_req = out_req.header(name.as_str(), val.as_bytes());
    }
    if !req_body_bytes.is_empty() {
        out_req = out_req.body(req_body_bytes);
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
    access_ref.telemetry.record(transport, 0, rx_len);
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

fn resolve_safe_asset(root: &Path, request_path: &str) -> Result<Option<PathBuf>, StatusCode> {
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
        if matches!(comp, Component::ParentDir | Component::RootDir | Component::Prefix(_)) {
            return Err(StatusCode::FORBIDDEN);
        }
    }
    let Ok(canonical_root) = std::fs::canonicalize(root) else {
        return Ok(None);
    };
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
    if !canonical_target.starts_with(&canonical_root) {
        return Err(StatusCode::FORBIDDEN);
    }
    if canonical_target.is_dir() {
        let index = canonical_target.join("index.html");
        return Ok(index.is_file().then_some(index));
    }
    Ok(Some(canonical_target))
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
    let Some(root) = state.web_dir.as_ref() else {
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
    let Ok(raw) = tokio::fs::read(&asset).await else {
        return (StatusCode::NOT_FOUND, "File not found").into_response();
    };
    let is_index = asset.file_name().is_some_and(|n| n == "index.html");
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
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, ct)
        .header(header::CONTENT_LENGTH, len)
        .header(header::CACHE_CONTROL, if is_index { "no-cache" } else { "public, max-age=3600" })
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(body)
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote_access::RemoteConfigPatch;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn raw_http(addr: SocketAddr, req: &str) -> String {
        let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
        s.write_all(req.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        s.read_to_end(&mut buf).await.unwrap();
        String::from_utf8_lossy(&buf).into_owned()
    }

    #[tokio::test]
    async fn gateway_enforces_pair_code_control_toggle_and_revocation() {
        // Tiny mock upstream returning 200 OK JSON
        let mock_app = Router::new().route("/ping", get(|| async { Json(json!({"pong": true})) }));
        let mock_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_port = mock_l.local_addr().unwrap().port();
        let mock_srv = tokio::spawn(async move {
            let _ = axum::serve(mock_l, mock_app).await;
        });

        let dir = std::env::temp_dir().join(format!("mateone_gw_test_{}", uuid::Uuid::new_v4().simple()));
        let _ = std::fs::create_dir_all(&dir);
        let access = Arc::new(RemoteAccessManager::open_at(dir.join("remote-access.json")));
        access
            .update_config(RemoteConfigPatch {
                remote_control_enabled: Some(true),
                ..Default::default()
            })
            .unwrap();
        let pair = access.issue_fresh_pair_code();

        let inner = GatewayInnerState {
            access: Arc::clone(&access),
            runtime_state: RuntimeAppState::with_local_store(Arc::new(
                crate::local_store::LocalWorkspaceStore::open_at(dir.join("local.json")),
            )),
            http: reqwest::Client::builder().no_proxy().build().unwrap(),
            web_dir: None,
            bridge_port: mock_port,
            runtime_port: mock_port,
            relay_port: mock_port,
            mcp_port: mock_port,
        };
        let gw_l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let gw_addr = gw_l.local_addr().unwrap();
        let gw_srv = tokio::spawn(async move {
            let _ = axum::serve(gw_l, build_gateway_router(inner)).await;
        });

        // 1. Unauthenticated proxied request -> 401
        let r1 = raw_http(gw_addr, "GET /_gw/runtime/ping HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").await;
        assert!(r1.starts_with("HTTP/1.1 401"), "expected 401 got {r1}");

        // 2. Claim 6-digit pair code
        let body = format!(r#"{{"code":"{}","deviceName":"QA-Phone","platform":"ios"}}"#, pair.code);
        let claim_req = format!(
            "POST /_gw/auth/claim HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let r2 = raw_http(gw_addr, &claim_req).await;
        assert!(r2.starts_with("HTTP/1.1 200"), "expected 200 got {r2}");
        let cookie_line = r2
            .lines()
            .find(|l| l.to_ascii_lowercase().starts_with("set-cookie:"))
            .unwrap();
        let cookie_kv = cookie_line.split(':').nth(1).unwrap().trim().split(';').next().unwrap();

        // 3. Authenticated proxied request -> 200 + traffic recorded
        let authed_req = format!(
            "GET /_gw/runtime/ping HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: {cookie_kv}\r\nConnection: close\r\n\r\n"
        );
        let r3 = raw_http(gw_addr, &authed_req).await;
        assert!(r3.starts_with("HTTP/1.1 200"), "expected 200 got {r3}");
        assert!(r3.contains("\"pong\":true"));
        assert!(!access.telemetry.summarize("5m").is_empty());

        // 4. Disable remote_control_enabled -> immediate 403
        access
            .update_config(RemoteConfigPatch {
                remote_control_enabled: Some(false),
                ..Default::default()
            })
            .unwrap();
        let r4 = raw_http(gw_addr, &authed_req).await;
        assert!(r4.starts_with("HTTP/1.1 403"), "expected 403 got {r4}");

        // 5. Re-enable and revoke peer -> immediate 401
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
}
