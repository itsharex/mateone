use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::net::{SocketAddr, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Utc;
use mateone_collections::{FxHashMap, Mutex, RwLock};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use uuid::Uuid;

pub const DEFAULT_GATEWAY_PORT: u16 = 19080;
const PAIR_CODE_TTL_MS: i64 = 5 * 60 * 1000;
const POWER_CHALLENGE_TTL_MS: i64 = 60 * 1000;
const MAX_TRAFFIC_BUCKETS: usize = 1440; // 24 hours at 1-minute resolution
const PEER_ONLINE_WINDOW_MS: i64 = 120 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAccessConfig {
    pub device_id: String,
    pub device_name: String,
    pub remote_control_enabled: bool,
    pub remote_desktop_enabled: bool,
    pub remote_terminal_enabled: bool,
    pub remote_power_enabled: bool,
    pub remote_ssh_enabled: bool,
    pub gateway_enabled: bool,
    pub gateway_bind_host: String,
    pub gateway_port: u16,
    #[serde(default)]
    pub custom_public_url: Option<String>,
    #[serde(default)]
    pub relay_url: Option<String>,
    pub access_token: String,
}

impl Default for RemoteAccessConfig {
    fn default() -> Self {
        Self {
            device_id: format!("dev_{}", &Uuid::new_v4().simple().to_string()[..12]),
            device_name: detect_hostname(),
            remote_control_enabled: false,
            remote_desktop_enabled: false,
            remote_terminal_enabled: false,
            remote_power_enabled: false,
            remote_ssh_enabled: false,
            gateway_enabled: false,
            gateway_bind_host: "0.0.0.0".to_string(),
            gateway_port: DEFAULT_GATEWAY_PORT,
            custom_public_url: None,
            relay_url: None,
            access_token: generate_secret_hex(32),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedPeerRecord {
    pub peer_id: String,
    pub device_name: String,
    pub platform: String,
    pub remote_ip: String,
    pub transport: String,
    pub token_hash: String,
    pub created_at_ms: i64,
    pub last_seen_at_ms: i64,
    pub online: bool,
    pub revoked: bool,
    #[serde(default)]
    pub ssh_key_installed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedPeerView {
    pub peer_id: String,
    pub device_name: String,
    pub platform: String,
    pub remote_ip: String,
    pub transport: String,
    pub created_at_ms: i64,
    pub last_seen_at_ms: i64,
    pub online: bool,
    pub revoked: bool,
    pub ssh_key_installed: bool,
}

impl From<&PairedPeerRecord> for PairedPeerView {
    fn from(r: &PairedPeerRecord) -> Self {
        let now = Utc::now().timestamp_millis();
        let is_online = !r.revoked && (r.online || now.saturating_sub(r.last_seen_at_ms) <= PEER_ONLINE_WINDOW_MS);
        Self {
            peer_id: r.peer_id.clone(),
            device_name: r.device_name.clone(),
            platform: r.platform.clone(),
            remote_ip: r.remote_ip.clone(),
            transport: r.transport.clone(),
            created_at_ms: r.created_at_ms,
            last_seen_at_ms: r.last_seen_at_ms,
            online: is_online,
            revoked: r.revoked,
            ssh_key_installed: r.ssh_key_installed,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingCodeRecord {
    pub code: String,
    pub expires_at_ms: i64,
    pub used: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalHardwareInfo {
    pub platform: String,
    pub os_label: String,
    pub app_version: String,
    pub hardware_model: Option<String>,
    pub memory_gb: Option<u32>,
    pub local_network_authorized: bool,
    pub lan_ipv4s: Vec<String>,
    pub tailscale_ip: Option<String>,
    pub tailscale_dns: Option<String>,
    pub cloudflared_available: bool,
    pub sshd_listening: bool,
    pub local_username: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrafficBucket {
    pub minute_epoch: i64,
    pub transport: String,
    pub tx_bytes: u64,
    pub rx_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrafficSummaryRow {
    pub transport: String,
    pub tx_bytes: u64,
    pub rx_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnattendedStartupStatus {
    pub installed: bool,
    pub platform: String,
    pub mechanism: String,
    pub config_path: String,
    pub binary_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelStatus {
    pub status: String,
    pub public_url: Option<String>,
    pub error: Option<String>,
    pub reverse_ssh_command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerChallenge {
    pub challenge_id: String,
    pub action: String,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerExecuteResult {
    pub executed: bool,
    pub dry_run: bool,
    pub action: String,
    pub command_preview: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSnapshot {
    pub mime_type: String,
    pub base64_data: String,
    pub size_bytes: usize,
    pub captured_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PersistedRemoteState {
    config: RemoteAccessConfig,
    #[serde(default)]
    peers: Vec<PairedPeerRecord>,
}

#[derive(Debug, Clone, Default)]
pub struct RemoteConfigPatch {
    pub device_name: Option<String>,
    pub remote_control_enabled: Option<bool>,
    pub remote_desktop_enabled: Option<bool>,
    pub remote_terminal_enabled: Option<bool>,
    pub remote_power_enabled: Option<bool>,
    pub remote_ssh_enabled: Option<bool>,
    pub gateway_port: Option<u16>,
    pub gateway_bind_host: Option<String>,
    pub custom_public_url: Option<String>,
    pub relay_url: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ClaimAuthResult {
    pub session_token: String,
    pub peer: PairedPeerView,
}

pub struct TrafficTelemetry {
    buckets: Mutex<VecDeque<TrafficBucket>>,
}

impl Default for TrafficTelemetry {
    fn default() -> Self {
        Self::new()
    }
}

impl TrafficTelemetry {
    pub fn new() -> Self {
        Self {
            buckets: Mutex::new(VecDeque::with_capacity(MAX_TRAFFIC_BUCKETS)),
        }
    }

    pub fn record(&self, transport: &str, tx_bytes: u64, rx_bytes: u64) {
        if tx_bytes == 0 && rx_bytes == 0 {
            return;
        }
        let minute_epoch = Utc::now().timestamp() / 60;
        let norm_transport = match transport {
            "lan" | "tunnel" | "relay" | "ssh" => transport,
            _ => "lan",
        };
        let mut guard = self.buckets.lock();
        if let Some(last) = guard
            .iter_mut()
            .rev()
            .take(8)
            .find(|b| b.minute_epoch == minute_epoch && b.transport == norm_transport)
        {
            last.tx_bytes = last.tx_bytes.saturating_add(tx_bytes);
            last.rx_bytes = last.rx_bytes.saturating_add(rx_bytes);
            return;
        }
        if guard.len() >= MAX_TRAFFIC_BUCKETS * 4 {
            let cutoff = minute_epoch - (MAX_TRAFFIC_BUCKETS as i64);
            while guard.front().is_some_and(|b| b.minute_epoch < cutoff) {
                guard.pop_front();
            }
        }
        guard.push_back(TrafficBucket {
            minute_epoch,
            transport: norm_transport.to_string(),
            tx_bytes,
            rx_bytes,
        });
    }

    pub fn summarize(&self, window: &str) -> Vec<TrafficSummaryRow> {
        let minutes = match window {
            "5m" => 5,
            "1h" => 60,
            "24h" => 1440,
            _ => 5,
        };
        let cutoff = (Utc::now().timestamp() / 60) - minutes;
        let guard = self.buckets.lock();
        let mut totals: FxHashMap<&'static str, (u64, u64)> = FxHashMap::default();
        for b in guard.iter() {
            if b.minute_epoch >= cutoff {
                let key = match b.transport.as_str() {
                    "tunnel" => "tunnel",
                    "relay" => "relay",
                    "ssh" => "ssh",
                    _ => "lan",
                };
                let entry = totals.entry(key).or_insert((0, 0));
                entry.0 = entry.0.saturating_add(b.tx_bytes);
                entry.1 = entry.1.saturating_add(b.rx_bytes);
            }
        }
        let mut rows = Vec::new();
        for key in ["lan", "tunnel", "relay", "ssh"] {
            if let Some(&(tx, rx)) = totals.get(key) {
                rows.push(TrafficSummaryRow {
                    transport: key.to_string(),
                    tx_bytes: tx,
                    rx_bytes: rx,
                    total_bytes: tx.saturating_add(rx),
                });
            }
        }
        rows
    }
}

#[derive(Debug, Clone)]
struct TunnelRuntimeState {
    phase: String,
    public_url: Option<String>,
    error: Option<String>,
}

pub struct TunnelSupervisor {
    child: Mutex<Option<Child>>,
    status: Arc<RwLock<TunnelRuntimeState>>,
}

impl Default for TunnelSupervisor {
    fn default() -> Self {
        Self::new()
    }
}

impl TunnelSupervisor {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
            status: Arc::new(RwLock::new(TunnelRuntimeState {
                phase: "stopped".to_string(),
                public_url: None,
                error: None,
            })),
        }
    }

    pub fn status(&self, gateway_port: u16) -> TunnelStatus {
        let st = self.status.read().clone();
        TunnelStatus {
            status: st.phase,
            public_url: st.public_url,
            error: st.error,
            reverse_ssh_command: format!(
                "ssh -N -R 0.0.0.0:{gateway_port}:127.0.0.1:{gateway_port} <user>@<vps-host>"
            ),
        }
    }

    pub fn start_cloudflared(&self, gateway_port: u16) -> Result<TunnelStatus, String> {
        self.stop();
        let target = format!("http://127.0.0.1:{gateway_port}");
        let mut child = Command::new("cloudflared")
            .args(["tunnel", "--url", &target, "--no-autoupdate"])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("failed to launch cloudflared: {e}"))?;

        *self.status.write() = TunnelRuntimeState {
            phase: "starting".to_string(),
            public_url: None,
            error: None,
        };
        if let Some(stderr) = child.stderr.take() {
            let shared = Arc::clone(&self.status);
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    if let Some(url) = extract_trycloudflare_url(&line) {
                        *shared.write() = TunnelRuntimeState {
                            phase: "running".to_string(),
                            public_url: Some(url),
                            error: None,
                        };
                    }
                    if line.contains("failed to") || line.contains("ERR ") {
                        let cur = shared.read().phase.clone();
                        if cur == "starting" {
                            *shared.write() = TunnelRuntimeState {
                                phase: "error".to_string(),
                                public_url: None,
                                error: Some(line),
                            };
                        }
                    }
                }
                let mut guard = shared.write();
                if guard.phase != "error" {
                    *guard = TunnelRuntimeState {
                        phase: "stopped".to_string(),
                        public_url: None,
                        error: None,
                    };
                }
            });
        }
        *self.child.lock() = Some(child);
        Ok(self.status(gateway_port))
    }

    pub fn stop(&self) {
        if let Some(mut child) = self.child.lock().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *self.status.write() = TunnelRuntimeState {
            phase: "stopped".to_string(),
            public_url: None,
            error: None,
        };
    }
}

impl Drop for TunnelSupervisor {
    fn drop(&mut self) {
        self.stop();
    }
}

pub struct RemoteAccessManager {
    state_path: PathBuf,
    last_mtime: Mutex<Option<SystemTime>>,
    state: RwLock<PersistedRemoteState>,
    pair_code: Mutex<Option<PairingCodeRecord>>,
    challenges: Mutex<FxHashMap<String, PowerChallenge>>,
    pub telemetry: Arc<TrafficTelemetry>,
    pub tunnel: Arc<TunnelSupervisor>,
}

impl RemoteAccessManager {
    pub fn open_at(path: PathBuf) -> Self {
        let loaded = load_persisted_state(&path);
        let mtime = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
        let mgr = Self {
            state_path: path,
            last_mtime: Mutex::new(mtime),
            state: RwLock::new(loaded.unwrap_or_default()),
            pair_code: Mutex::new(None),
            challenges: Mutex::new(FxHashMap::default()),
            telemetry: Arc::new(TrafficTelemetry::new()),
            tunnel: Arc::new(TunnelSupervisor::new()),
        };
        if !mgr.state_path.exists() {
            let _ = mgr.persist_locked(&mgr.state.read());
        }
        mgr
    }

    pub fn open_beside(db_path: &Path) -> Self {
        Self::open_at(db_path.with_file_name("remote-access.json"))
    }

    fn reload_if_modified(&self) {
        let Ok(meta) = std::fs::metadata(&self.state_path) else {
            return;
        };
        let Ok(mtime) = meta.modified() else {
            return;
        };
        let mut last = self.last_mtime.lock();
        if *last == Some(mtime) {
            return;
        }
        if let Some(loaded) = load_persisted_state(&self.state_path) {
            *self.state.write() = loaded;
            *last = Some(mtime);
        }
    }

    fn persist_locked(&self, st: &PersistedRemoteState) -> Result<(), String> {
        if let Some(parent) = self.state_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {e}"))?;
        }
        let json = serde_json::to_vec_pretty(st).map_err(|e| format!("serialize failed: {e}"))?;
        let tmp = self.state_path.with_extension("json.tmp");
        std::fs::write(&tmp, &json).map_err(|e| format!("write tmp failed: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
        }
        std::fs::rename(&tmp, &self.state_path).map_err(|e| format!("rename failed: {e}"))?;
        let mtime = std::fs::metadata(&self.state_path)
            .and_then(|m| m.modified())
            .ok();
        *self.last_mtime.lock() = mtime;
        Ok(())
    }

    pub fn config(&self) -> RemoteAccessConfig {
        self.reload_if_modified();
        self.state.read().config.clone()
    }

    pub fn update_config(&self, patch: RemoteConfigPatch) -> Result<RemoteAccessConfig, String> {
        self.reload_if_modified();
        let mut guard = self.state.write();
        if let Some(name) = patch.device_name {
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                guard.config.device_name = trimmed.chars().take(64).collect();
            }
        }
        if let Some(v) = patch.remote_control_enabled {
            guard.config.remote_control_enabled = v;
        }
        if let Some(v) = patch.remote_desktop_enabled {
            guard.config.remote_desktop_enabled = v;
        }
        if let Some(v) = patch.remote_terminal_enabled {
            guard.config.remote_terminal_enabled = v;
        }
        if let Some(v) = patch.remote_power_enabled {
            guard.config.remote_power_enabled = v;
        }
        if let Some(v) = patch.remote_ssh_enabled {
            guard.config.remote_ssh_enabled = v;
        }
        if let Some(port) = patch.gateway_port {
            if port >= 1024 {
                guard.config.gateway_port = port;
            } else {
                return Err("gateway_port must be >= 1024".to_string());
            }
        }
        if let Some(host) = patch.gateway_bind_host {
            let trimmed = host.trim();
            if trimmed == "0.0.0.0" || trimmed == "127.0.0.1" || trimmed == "::" {
                guard.config.gateway_bind_host = trimmed.to_string();
            }
        }
        if let Some(url) = patch.custom_public_url {
            let trimmed = url.trim();
            guard.config.custom_public_url = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.trim_end_matches('/').to_string())
            };
        }
        if let Some(relay) = patch.relay_url {
            let trimmed = relay.trim();
            guard.config.relay_url = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.trim_end_matches('/').to_string())
            };
        }
        let updated = guard.config.clone();
        self.persist_locked(&guard)?;
        Ok(updated)
    }

    pub fn set_gateway_enabled(&self, enabled: bool) -> Result<RemoteAccessConfig, String> {
        let mut guard = self.state.write();
        guard.config.gateway_enabled = enabled;
        let updated = guard.config.clone();
        self.persist_locked(&guard)?;
        Ok(updated)
    }

    pub fn rotate_access_token(&self) -> Result<String, String> {
        let mut guard = self.state.write();
        guard.config.access_token = generate_secret_hex(32);
        let token = guard.config.access_token.clone();
        self.persist_locked(&guard)?;
        Ok(token)
    }

    pub fn current_or_issue_pair_code(&self) -> PairingCodeRecord {
        let now = Utc::now().timestamp_millis();
        let mut guard = self.pair_code.lock();
        if let Some(ref cur) = *guard {
            if !cur.used && cur.expires_at_ms > now + 5_000 {
                return cur.clone();
            }
        }
        let rec = PairingCodeRecord {
            code: generate_six_digit_code(),
            expires_at_ms: now + PAIR_CODE_TTL_MS,
            used: false,
        };
        *guard = Some(rec.clone());
        rec
    }

    pub fn issue_fresh_pair_code(&self) -> PairingCodeRecord {
        let rec = PairingCodeRecord {
            code: generate_six_digit_code(),
            expires_at_ms: Utc::now().timestamp_millis() + PAIR_CODE_TTL_MS,
            used: false,
        };
        *self.pair_code.lock() = Some(rec.clone());
        rec
    }

    pub fn claim_auth(
        &self,
        code: Option<&str>,
        access_token: Option<&str>,
        device_name: &str,
        platform: &str,
        remote_ip: &str,
        transport: &str,
    ) -> Result<ClaimAuthResult, String> {
        let now = Utc::now().timestamp_millis();

        if let Some(raw_code) = code.map(|s| s.replace([' ', '-'], "")).filter(|s| !s.is_empty()) {
            let mut authorized = false;
            let mut guard = self.pair_code.lock();
            if let Some(ref mut cur) = *guard {
                if !cur.used
                    && cur.expires_at_ms >= now
                    && cur.code.as_bytes().ct_eq(raw_code.as_bytes()).into()
                {
                    cur.used = true;
                    authorized = true;
                }
            }
            if !authorized {
                return Err("INVALID_OR_EXPIRED_PAIR_CODE".to_string());
            }
        } else if let Some(raw_tok) = access_token.map(str::trim).filter(|s| !s.is_empty()) {
            let expected = self.state.read().config.access_token.clone();
            if !bool::from(expected.as_bytes().ct_eq(raw_tok.as_bytes())) {
                return Err("INVALID_ACCESS_TOKEN".to_string());
            }
        } else {
            return Err("PAIR_CODE_OR_TOKEN_REQUIRED".to_string());
        }

        let session_token = generate_secret_hex(48);
        let token_hash = sha256_hex(&session_token);
        let peer_id = format!("peer_{}", &Uuid::new_v4().simple().to_string()[..10]);
        let clean_name: String = if device_name.trim().is_empty() {
            "Remote Device".to_string()
        } else {
            device_name.trim().chars().take(64).collect()
        };
        let record = PairedPeerRecord {
            peer_id,
            device_name: clean_name,
            platform: platform.trim().chars().take(24).collect(),
            remote_ip: remote_ip.trim().chars().take(64).collect(),
            transport: transport.to_string(),
            token_hash,
            created_at_ms: now,
            last_seen_at_ms: now,
            online: true,
            revoked: false,
            ssh_key_installed: false,
        };
        let view = PairedPeerView::from(&record);
        let mut guard = self.state.write();
        guard.peers.push(record);
        if guard.peers.len() > 200 {
            guard.peers.retain(|p| !p.revoked);
        }
        self.persist_locked(&guard)?;
        Ok(ClaimAuthResult {
            session_token,
            peer: view,
        })
    }

    pub fn verify_session_or_token(&self, candidate: &str, transport: &str) -> Option<PairedPeerView> {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            return None;
        }
        let now = Utc::now().timestamp_millis();
        let cand_hash = sha256_hex(trimmed);
        let mut guard = self.state.write();
        if guard
            .config
            .access_token
            .as_bytes()
            .ct_eq(trimmed.as_bytes())
            .into()
        {
            return Some(PairedPeerView {
                peer_id: "master_token".to_string(),
                device_name: "Access Token Client".to_string(),
                platform: "web".to_string(),
                remote_ip: String::new(),
                transport: transport.to_string(),
                created_at_ms: now,
                last_seen_at_ms: now,
                online: true,
                revoked: false,
                ssh_key_installed: false,
            });
        }
        if let Some(peer) = guard
            .peers
            .iter_mut()
            .find(|p| !p.revoked && p.token_hash.as_bytes().ct_eq(cand_hash.as_bytes()).into())
        {
            peer.last_seen_at_ms = now;
            peer.online = true;
            if !transport.is_empty() {
                peer.transport = transport.to_string();
            }
            return Some(PairedPeerView::from(&*peer));
        }
        None
    }

    pub fn list_peers(&self) -> Vec<PairedPeerView> {
        self.reload_if_modified();
        self.state
            .read()
            .peers
            .iter()
            .filter(|p| !p.revoked)
            .map(PairedPeerView::from)
            .collect()
    }

    pub fn revoke_peer(&self, peer_id: &str) -> Result<bool, String> {
        let mut guard = self.state.write();
        let mut removed_ssh = false;
        let mut found = false;
        for peer in &mut guard.peers {
            if peer.peer_id == peer_id {
                peer.revoked = true;
                peer.online = false;
                removed_ssh = peer.ssh_key_installed;
                peer.ssh_key_installed = false;
                found = true;
                break;
            }
        }
        if found {
            self.persist_locked(&guard)?;
        }
        drop(guard);
        if removed_ssh {
            if let Some(auth_keys) = default_authorized_keys_path() {
                let _ = revoke_peer_ssh_key_in_file(&auth_keys, peer_id);
            }
        }
        Ok(found)
    }

    pub fn revoke_by_session_token(&self, token: &str) -> bool {
        let hash = sha256_hex(token.trim());
        let mut guard = self.state.write();
        let mut found = false;
        for peer in &mut guard.peers {
            if !peer.revoked && peer.token_hash.as_bytes().ct_eq(hash.as_bytes()).into() {
                peer.revoked = true;
                peer.online = false;
                found = true;
            }
        }
        if found {
            let _ = self.persist_locked(&guard);
        }
        found
    }

    pub fn disconnect_all_peers(&self) -> usize {
        let mut guard = self.state.write();
        let mut count = 0usize;
        for peer in &mut guard.peers {
            if !peer.revoked && peer.online {
                peer.online = false;
                count += 1;
            }
        }
        let _ = self.persist_locked(&guard);
        count
    }

    pub fn mark_peer_ssh_key_installed(&self, peer_id: &str, installed: bool) -> Result<(), String> {
        let mut guard = self.state.write();
        if let Some(peer) = guard.peers.iter_mut().find(|p| p.peer_id == peer_id) {
            peer.ssh_key_installed = installed;
            self.persist_locked(&guard)?;
        }
        Ok(())
    }

    pub fn issue_power_challenge(&self, action: &str) -> Result<PowerChallenge, String> {
        let cfg = self.config();
        if !cfg.remote_control_enabled || !cfg.remote_power_enabled {
            return Err("REMOTE_POWER_DISABLED".to_string());
        }
        let norm = match action {
            "sleep" | "restart" | "shutdown" => action,
            _ => return Err("INVALID_POWER_ACTION".to_string()),
        };
        let challenge = PowerChallenge {
            challenge_id: format!("pwr_{}", &Uuid::new_v4().simple().to_string()[..12]),
            action: norm.to_string(),
            expires_at_ms: Utc::now().timestamp_millis() + POWER_CHALLENGE_TTL_MS,
        };
        self.challenges
            .lock()
            .insert(challenge.challenge_id.clone(), challenge.clone());
        Ok(challenge)
    }

    pub fn execute_power_action(
        &self,
        challenge_id: &str,
        action: &str,
        dry_run: bool,
    ) -> Result<PowerExecuteResult, String> {
        let cfg = self.config();
        if !cfg.remote_control_enabled || !cfg.remote_power_enabled {
            return Err("REMOTE_POWER_DISABLED".to_string());
        }
        let now = Utc::now().timestamp_millis();
        let entry = self
            .challenges
            .lock()
            .remove(challenge_id)
            .ok_or_else(|| "INVALID_POWER_CHALLENGE".to_string())?;
        if entry.expires_at_ms < now || entry.action != action {
            return Err("EXPIRED_OR_MISMATCHED_CHALLENGE".to_string());
        }
        let (prog, args, preview) = power_command_for_os(action)?;
        if dry_run {
            return Ok(PowerExecuteResult {
                executed: false,
                dry_run: true,
                action: action.to_string(),
                command_preview: preview,
                message: "Dry-run validated; host OS power state unchanged.".to_string(),
            });
        }
        let status = Command::new(prog)
            .args(&args)
            .status()
            .map_err(|e| format!("failed to run power command: {e}"))?;
        if !status.success() {
            return Err(format!("power command exited with {status}"));
        }
        Ok(PowerExecuteResult {
            executed: true,
            dry_run: false,
            action: action.to_string(),
            command_preview: preview,
            message: format!("Power action '{action}' dispatched."),
        })
    }
}

fn extract_trycloudflare_url(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let rest = &line[start..];
    let end = rest
        .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | ':' | '/')))
        .unwrap_or(rest.len());
    let candidate = rest[..end].trim_end_matches('.');
    if candidate.contains(".trycloudflare.com") {
        Some(candidate.to_string())
    } else {
        None
    }
}

fn load_persisted_state(path: &Path) -> Option<PersistedRemoteState> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn generate_secret_hex(chars: usize) -> String {
    let mut hasher = Sha256::new();
    hasher.update(Uuid::new_v4().as_bytes());
    hasher.update(Uuid::new_v4().as_bytes());
    hasher.update(Utc::now().timestamp_nanos_opt().unwrap_or(0).to_le_bytes());
    let digest = hex::encode(hasher.finalize());
    digest.chars().take(chars).collect()
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

fn generate_six_digit_code() -> String {
    let bytes = *Uuid::new_v4().as_bytes();
    let num = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) % 1_000_000;
    format!("{num:06}")
}

fn detect_hostname() -> String {
    if let Ok(name) = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")) {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Ok(out) = Command::new("hostname").output() {
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !s.is_empty() {
            return s.trim_end_matches(".local").to_string();
        }
    }
    "MateOne-Device".to_string()
}

fn run_cmd_trimmed(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

pub fn probe_local_hardware() -> LocalHardwareInfo {
    let platform = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
    .to_string();

    let os_label = if cfg!(target_os = "macos") {
        let ver = run_cmd_trimmed("sw_vers", &["-productVersion"]).unwrap_or_default();
        if ver.is_empty() { "macOS".to_string() } else { format!("macOS {ver}") }
    } else if cfg!(target_os = "windows") {
        "Windows".to_string()
    } else {
        std::fs::read_to_string("/etc/os-release")
            .ok()
            .and_then(|txt| {
                txt.lines()
                    .find_map(|l| l.strip_prefix("PRETTY_NAME="))
                    .map(|v| v.trim_matches('"').to_string())
            })
            .unwrap_or_else(|| "Linux".to_string())
    };

    let hardware_model = if cfg!(target_os = "macos") {
        run_cmd_trimmed("sysctl", &["-n", "hw.model"])
    } else if cfg!(target_os = "linux") {
        std::fs::read_to_string("/sys/devices/virtual/dmi/id/product_name")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    } else {
        None
    };

    let memory_gb = if cfg!(target_os = "macos") {
        run_cmd_trimmed("sysctl", &["-n", "hw.memsize"])
            .and_then(|s| s.parse::<u64>().ok())
            .map(|bytes| (bytes / (1024 * 1024 * 1024)).max(1) as u32)
    } else if cfg!(target_os = "linux") {
        std::fs::read_to_string("/proc/meminfo").ok().and_then(|txt| {
            txt.lines()
                .find_map(|l| l.strip_prefix("MemTotal:"))
                .and_then(|rest| rest.split_whitespace().next())
                .and_then(|kb| kb.parse::<u64>().ok())
                .map(|kb| (kb / (1024 * 1024)).max(1) as u32)
        })
    } else {
        None
    };

    let lan_ipv4s = detect_lan_ipv4s();
    let tailscale_ip = run_cmd_trimmed("tailscale", &["ip", "-4"])
        .and_then(|s| s.lines().next().map(|l| l.trim().to_string()))
        .filter(|s| !s.is_empty());
    let tailscale_dns = run_cmd_trimmed("tailscale", &["status", "--json"]).and_then(|txt| {
        serde_json::from_str::<serde_json::Value>(&txt)
            .ok()
            .and_then(|v| {
                v.get("Self")
                    .and_then(|s| s.get("DNSName"))
                    .and_then(serde_json::Value::as_str)
                    .map(|s| s.trim_end_matches('.').to_string())
            })
            .filter(|s| !s.is_empty())
    });
    let cloudflared_available = Command::new("cloudflared")
        .arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success());
    let sshd_listening = "127.0.0.1:22"
        .parse::<SocketAddr>()
        .ok()
        .is_some_and(|addr| TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok());
    let local_username = std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_else(|_| "user".to_string());

    LocalHardwareInfo {
        platform,
        os_label,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        hardware_model,
        memory_gb,
        local_network_authorized: !lan_ipv4s.is_empty(),
        lan_ipv4s,
        tailscale_ip,
        tailscale_dns,
        cloudflared_available,
        sshd_listening,
        local_username,
    }
}

fn is_virtual_proxy_ipv4(ip: &str) -> bool {
    ip.starts_with("198.18.") || ip.starts_with("198.19.")
}

fn lan_ipv4_priority(ip: &str) -> u8 {
    if ip.starts_with("192.168.") {
        0
    } else if ip.starts_with("10.") {
        1
    } else if let Some(rest) = ip.strip_prefix("172.") {
        let second = rest
            .split('.')
            .next()
            .and_then(|s| s.parse::<u8>().ok())
            .unwrap_or(0);
        if (16..=31).contains(&second) { 2 } else { 3 }
    } else {
        3
    }
}

fn detect_lan_ipv4s() -> Vec<String> {
    let mut ips = Vec::new();
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if !ip.starts_with("127.")
                    && !ip.starts_with("0.")
                    && !is_virtual_proxy_ipv4(&ip)
                {
                    ips.push(ip);
                }
            }
        }
    }
    #[cfg(unix)]
    {
        if let Some(out) = run_cmd_trimmed("ifconfig", &[]) {
            for line in out.lines() {
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix("inet ") {
                    if let Some(ip) = rest.split_whitespace().next() {
                        let is_valid = !ip.starts_with("127.")
                            && !ip.starts_with("169.254.")
                            && !ip.starts_with("100.64.")
                            && !is_virtual_proxy_ipv4(ip)
                            && !ips.iter().any(|x| x == ip);
                        if is_valid {
                            ips.push(ip.to_string());
                        }
                    }
                }
            }
        }
    }
    ips.sort_by_key(|ip| lan_ipv4_priority(ip));
    ips
}

pub fn user_home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

pub fn unattended_config_path(base_home: &Path) -> (String, PathBuf) {
    if cfg!(target_os = "macos") {
        (
            "macOS LaunchAgent".to_string(),
            base_home
                .join("Library")
                .join("LaunchAgents")
                .join("vip.mate.mateone.daemon.plist"),
        )
    } else if cfg!(target_os = "windows") {
        (
            "Windows Startup".to_string(),
            base_home
                .join("AppData")
                .join("Roaming")
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
                .join("Startup")
                .join("mateone-daemon.cmd"),
        )
    } else {
        (
            "systemd user service".to_string(),
            base_home
                .join(".config")
                .join("systemd")
                .join("user")
                .join("mateone-daemon.service"),
        )
    }
}

pub fn unattended_status_in_dir(base_home: &Path) -> UnattendedStartupStatus {
    let (mechanism, path) = unattended_config_path(base_home);
    let bin = resolve_mateone_binary();
    UnattendedStartupStatus {
        installed: path.exists(),
        platform: std::env::consts::OS.to_string(),
        mechanism,
        config_path: path.display().to_string(),
        binary_path: bin,
    }
}

pub fn install_unattended_in_dir(
    base_home: &Path,
    gateway_port: u16,
    binary_override: Option<&str>,
) -> Result<UnattendedStartupStatus, String> {
    let (mechanism, path) = unattended_config_path(base_home);
    let binary = binary_override
        .map(str::to_string)
        .unwrap_or_else(resolve_mateone_binary);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {e}"))?;
    }
    let content = if cfg!(target_os = "macos") {
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
             <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
             <plist version=\"1.0\"><dict>\n\
             <key>Label</key><string>vip.mate.mateone.daemon</string>\n\
             <key>ProgramArguments</key><array>\n\
             <string>{binary}</string><string>start</string><string>--host</string><string>0.0.0.0</string><string>--web-port</string><string>{gateway_port}</string>\n\
             </array>\n\
             <key>RunAtLoad</key><true/>\n\
             <key>KeepAlive</key><true/>\n\
             </dict></plist>\n"
        )
    } else if cfg!(target_os = "windows") {
        format!("@echo off\r\nstart \"\" /B \"{binary}\" start --host 0.0.0.0 --web-port {gateway_port}\r\n")
    } else {
        format!(
            "[Unit]\nDescription=MateOne Unattended Remote Daemon\nAfter=network-online.target\n\n\
             [Service]\nExecStart=\"{binary}\" start --host 0.0.0.0 --web-port {gateway_port}\n\
             Restart=always\nRestartSec=3\n\n[Install]\nWantedBy=default.target\n"
        )
    };
    std::fs::write(&path, content).map_err(|e| format!("write autostart file failed: {e}"))?;
    Ok(UnattendedStartupStatus {
        installed: true,
        platform: std::env::consts::OS.to_string(),
        mechanism,
        config_path: path.display().to_string(),
        binary_path: binary,
    })
}

pub fn uninstall_unattended_in_dir(base_home: &Path) -> Result<UnattendedStartupStatus, String> {
    let (mechanism, path) = unattended_config_path(base_home);
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("remove autostart file failed: {e}"))?;
    }
    Ok(UnattendedStartupStatus {
        installed: false,
        platform: std::env::consts::OS.to_string(),
        mechanism,
        config_path: path.display().to_string(),
        binary_path: resolve_mateone_binary(),
    })
}

fn resolve_mateone_binary() -> String {
    std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| "mateone".to_string())
}

pub fn parse_mac_address(mac_raw: &str) -> Result<[u8; 6], String> {
    let cleaned = mac_raw.trim().replace([':', '-', '.'], "");
    if cleaned.len() != 12 {
        return Err("MAC address must contain 12 hex digits".to_string());
    }
    let bytes = hex::decode(&cleaned).map_err(|_| "MAC address contains non-hex characters".to_string())?;
    if bytes.len() != 6 {
        return Err("Invalid MAC length".to_string());
    }
    Ok([bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]])
}

pub fn build_wol_magic_packet(mac: [u8; 6]) -> [u8; 102] {
    let mut pkt = [0xFFu8; 102];
    for i in 0..16 {
        let start = 6 + i * 6;
        pkt[start..start + 6].copy_from_slice(&mac);
    }
    pkt
}

pub fn send_wol_magic_packet(mac_raw: &str, broadcast_addr: Option<&str>) -> Result<String, String> {
    let mac = parse_mac_address(mac_raw)?;
    let pkt = build_wol_magic_packet(mac);
    let target = broadcast_addr
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("255.255.255.255:9");
    let target_addr: SocketAddr = if target.contains(':') {
        target.parse()
    } else {
        format!("{target}:9").parse()
    }
    .map_err(|e| format!("invalid broadcast address: {e}"))?;
    let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| format!("UDP bind failed: {e}"))?;
    sock.set_broadcast(true)
        .map_err(|e| format!("set_broadcast failed: {e}"))?;
    sock.send_to(&pkt, target_addr)
        .map_err(|e| format!("WOL send failed: {e}"))?;
    Ok(target_addr.to_string())
}

fn power_command_for_os(action: &str) -> Result<(&'static str, Vec<&'static str>, String), String> {
    if cfg!(target_os = "macos") {
        match action {
            "sleep" => Ok(("pmset", vec!["sleepnow"], "pmset sleepnow".to_string())),
            "restart" => Ok((
                "osascript",
                vec!["-e", "tell app \"System Events\" to restart"],
                "osascript -e 'tell app \"System Events\" to restart'".to_string(),
            )),
            "shutdown" => Ok((
                "osascript",
                vec!["-e", "tell app \"System Events\" to shut down"],
                "osascript -e 'tell app \"System Events\" to shut down'".to_string(),
            )),
            _ => Err("INVALID_POWER_ACTION".to_string()),
        }
    } else if cfg!(target_os = "windows") {
        match action {
            "sleep" => Ok((
                "rundll32.exe",
                vec!["powrprof.dll,SetSuspendState", "0,1,0"],
                "rundll32.exe powrprof.dll,SetSuspendState 0,1,0".to_string(),
            )),
            "restart" => Ok(("shutdown", vec!["/r", "/t", "5"], "shutdown /r /t 5".to_string())),
            "shutdown" => Ok(("shutdown", vec!["/s", "/t", "5"], "shutdown /s /t 5".to_string())),
            _ => Err("INVALID_POWER_ACTION".to_string()),
        }
    } else {
        match action {
            "sleep" => Ok(("systemctl", vec!["suspend"], "systemctl suspend".to_string())),
            "restart" => Ok(("systemctl", vec!["reboot"], "systemctl reboot".to_string())),
            "shutdown" => Ok(("systemctl", vec!["poweroff"], "systemctl poweroff".to_string())),
            _ => Err("INVALID_POWER_ACTION".to_string()),
        }
    }
}

pub fn default_authorized_keys_path() -> Option<PathBuf> {
    user_home_dir().map(|h| h.join(".ssh").join("authorized_keys"))
}

pub fn authorize_peer_ssh_key_in_file(
    auth_keys_path: &Path,
    peer_id: &str,
    public_key: &str,
) -> Result<(), String> {
    let trimmed = public_key.trim();
    if trimmed.contains('\n') || trimmed.contains('\r') {
        return Err("Public key must be a single line".to_string());
    }
    let valid_prefix = trimmed.starts_with("ssh-ed25519 ")
        || trimmed.starts_with("ssh-rsa ")
        || trimmed.starts_with("ecdsa-sha2-nistp256 ")
        || trimmed.starts_with("ecdsa-sha2-nistp384 ");
    if !valid_prefix {
        return Err("Unsupported OpenSSH public key format".to_string());
    }
    let marker = format!("# mateone-peer:{peer_id}");
    if let Some(parent) = auth_keys_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir .ssh failed: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
        }
    }
    let existing = std::fs::read_to_string(auth_keys_path).unwrap_or_default();
    let mut lines: Vec<String> = existing
        .lines()
        .filter(|l| !l.contains(&marker))
        .map(str::to_string)
        .collect();
    lines.push(format!("{trimmed} {marker}"));
    let updated = format!("{}\n", lines.join("\n"));
    std::fs::write(auth_keys_path, updated).map_err(|e| format!("write authorized_keys failed: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(auth_keys_path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

pub fn revoke_peer_ssh_key_in_file(auth_keys_path: &Path, peer_id: &str) -> Result<bool, String> {
    if !auth_keys_path.exists() {
        return Ok(false);
    }
    let marker = format!("# mateone-peer:{peer_id}");
    let existing = std::fs::read_to_string(auth_keys_path)
        .map_err(|e| format!("read authorized_keys failed: {e}"))?;
    let before = existing.lines().count();
    let remaining: Vec<&str> = existing.lines().filter(|l| !l.contains(&marker)).collect();
    let changed = remaining.len() != before;
    if changed {
        let out = if remaining.is_empty() {
            String::new()
        } else {
            format!("{}\n", remaining.join("\n"))
        };
        std::fs::write(auth_keys_path, out)
            .map_err(|e| format!("write authorized_keys failed: {e}"))?;
    }
    Ok(changed)
}

pub fn capture_desktop_snapshot(mgr: &RemoteAccessManager) -> Result<DesktopSnapshot, String> {
    let cfg = mgr.config();
    if !cfg.remote_control_enabled || !cfg.remote_desktop_enabled {
        return Err("REMOTE_DESKTOP_DISABLED".to_string());
    }
    let tmp_path = std::env::temp_dir().join(format!("mateone-snap-{}.jpg", Uuid::new_v4().simple()));
    let capture_res = if cfg!(target_os = "macos") {
        Command::new("screencapture")
            .args(["-x", "-t", "jpg", "-C"])
            .arg(&tmp_path)
            .status()
            .map_err(|e| format!("screencapture failed: {e}"))
    } else if cfg!(target_os = "linux") {
        Command::new("import")
            .args(["-window", "root"])
            .arg(&tmp_path)
            .status()
            .map_err(|e| format!("screen capture tool unavailable: {e}"))
    } else {
        return Err("REMOTE_DESKTOP_UNSUPPORTED_OS".to_string());
    };
    let status = capture_res?;
    if !status.success() || !tmp_path.exists() {
        let _ = std::fs::remove_file(&tmp_path);
        return Err("SCREEN_RECORDING_PERMISSION_REQUIRED".to_string());
    }
    let bytes = std::fs::read(&tmp_path).map_err(|e| format!("read snapshot failed: {e}"))?;
    let _ = std::fs::remove_file(&tmp_path);
    Ok(DesktopSnapshot {
        mime_type: "image/jpeg".to_string(),
        size_bytes: bytes.len(),
        base64_data: B64.encode(&bytes),
        captured_at_ms: Utc::now().timestamp_millis(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mateone_remote_test_{tag}_{}", Uuid::new_v4().simple()));
        let _ = std::fs::create_dir_all(&d);
        d
    }

    #[test]
    fn config_pair_code_revoke_and_traffic() {
        let dir = temp_dir("cfg");
        let mgr = RemoteAccessManager::open_at(dir.join("remote-access.json"));
        let updated = mgr
            .update_config(RemoteConfigPatch {
                device_name: Some("Home-Mac".into()),
                remote_control_enabled: Some(true),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated.device_name, "Home-Mac");
        assert!(updated.remote_control_enabled);

        let code = mgr.issue_fresh_pair_code();
        let claimed = mgr
            .claim_auth(Some(&code.code), None, "Office-PC", "macos", "192.168.1.9", "lan")
            .unwrap();
        assert_eq!(claimed.peer.device_name, "Office-PC");
        // One-time code cannot be reused
        assert!(mgr.claim_auth(Some(&code.code), None, "Other", "ios", "1.2.3.4", "tunnel").is_err());
        assert!(mgr.verify_session_or_token(&claimed.session_token, "lan").is_some());
        assert_eq!(mgr.list_peers().len(), 1);
        assert!(mgr.revoke_peer(&claimed.peer.peer_id).unwrap());
        assert!(mgr.verify_session_or_token(&claimed.session_token, "lan").is_none());

        mgr.telemetry.record("lan", 100, 250);
        mgr.telemetry.record("tunnel", 500, 700);
        let summary = mgr.telemetry.summarize("5m");
        assert_eq!(summary.len(), 2);
        assert_eq!(summary[0].total_bytes, 350);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn power_challenge_wol_unattended_and_ssh_keys() {
        let dir = temp_dir("os");
        let mgr = RemoteAccessManager::open_at(dir.join("remote-access.json"));
        // WOL packet builds cleanly even with remote_power_enabled == false
        let mac = parse_mac_address("AA:BB:CC:DD:EE:FF").unwrap();
        let pkt = build_wol_magic_packet(mac);
        assert_eq!(&pkt[0..6], &[0xFF; 6]);
        assert_eq!(&pkt[6..12], &mac);
        assert_eq!(&pkt[96..102], &mac);

        // Power challenge rejected when disabled
        assert!(mgr.issue_power_challenge("sleep").is_err());
        mgr.update_config(RemoteConfigPatch {
            remote_control_enabled: Some(true),
            remote_power_enabled: Some(true),
            ..Default::default()
        })
        .unwrap();
        let ch = mgr.issue_power_challenge("sleep").unwrap();
        let dry = mgr.execute_power_action(&ch.challenge_id, "sleep", true).unwrap();
        assert!(dry.dry_run);
        assert!(!dry.executed);
        // Challenge consumed
        assert!(mgr.execute_power_action(&ch.challenge_id, "sleep", true).is_err());

        // Unattended install/uninstall in temp dir
        let st_on = install_unattended_in_dir(&dir, 19080, Some("/usr/local/bin/mateone")).unwrap();
        assert!(st_on.installed);
        assert!(Path::new(&st_on.config_path).exists());
        let st_off = uninstall_unattended_in_dir(&dir).unwrap();
        assert!(!st_off.installed);

        // authorized_keys authorize & revoke
        let ak = dir.join("authorized_keys");
        authorize_peer_ssh_key_in_file(&ak, "peer_abc", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey").unwrap();
        let txt = std::fs::read_to_string(&ak).unwrap();
        assert!(txt.contains("mateone-peer:peer_abc"));
        assert!(revoke_peer_ssh_key_in_file(&ak, "peer_abc").unwrap());
        let txt_after = std::fs::read_to_string(&ak).unwrap();
        assert!(txt_after.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
