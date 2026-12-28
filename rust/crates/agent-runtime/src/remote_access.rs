use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::SystemTime;

use chrono::Utc;
use mateone_collections::{FxHashMap, Mutex, RwLock};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::sync::broadcast;
use uuid::Uuid;

pub use crate::remote_platform::{
    authorize_peer_ssh_key_in_file, build_wol_magic_packet, capture_desktop_snapshot,
    default_authorized_keys_path, detect_hostname, install_unattended_in_dir, parse_mac_address,
    power_command_for_os, probe_local_hardware, probe_local_hardware_cached,
    revoke_peer_ssh_key_in_file, send_wol_magic_packet, unattended_config_path,
    unattended_status_in_dir, uninstall_unattended_in_dir, user_home_dir, TunnelSupervisor,
};

pub const DEFAULT_GATEWAY_PORT: u16 = 19080;
const PAIR_CODE_TTL_MS: i64 = 5 * 60 * 1000;
const POWER_CHALLENGE_TTL_MS: i64 = 60 * 1000;
const MAX_TRAFFIC_BUCKETS: usize = 1440; // 24 hours at 1-minute resolution
const PEER_ONLINE_WINDOW_MS: i64 = 120 * 1000;
const PEER_ACTIVITY_TTL_MS: i64 = 30 * 1000;
const MAX_PRESENCE_EVENTS: usize = 60;
const AUTH_RATE_WINDOW_MS: i64 = 60 * 1000;
const AUTH_MAX_FAILURES_PER_WINDOW: usize = 10;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotePresenceEvent {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub peer_id: Option<String>,
    #[serde(default)]
    pub device_name: Option<String>,
    #[serde(default)]
    pub detail: Option<String>,
    pub at_ms: i64,
}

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
    #[serde(default)]
    pub mac_address: Option<String>,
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
    #[serde(default = "default_activity")]
    pub activity: String,
    #[serde(default)]
    pub activity_at_ms: i64,
    #[serde(default)]
    pub mac_address: Option<String>,
}

fn default_activity() -> String {
    "idle".to_string()
}

fn is_peer_effectively_online(revoked: bool, online_flag: bool, last_seen_at_ms: i64, now_ms: i64) -> bool {
    !revoked && online_flag && now_ms.saturating_sub(last_seen_at_ms) <= PEER_ONLINE_WINDOW_MS
}

impl From<&PairedPeerRecord> for PairedPeerView {
    fn from(r: &PairedPeerRecord) -> Self {
        let now = Utc::now().timestamp_millis();
        let is_online = is_peer_effectively_online(r.revoked, r.online, r.last_seen_at_ms, now);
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
            activity: default_activity(),
            activity_at_ms: 0,
            mac_address: r.mac_address.clone(),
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

const TRANSPORT_NAMES: [&str; 4] = ["lan", "tunnel", "relay", "ssh"];

fn transport_slot(transport: &str) -> usize {
    match transport {
        "tunnel" => 1,
        "relay" => 2,
        "ssh" => 3,
        _ => 0,
    }
}

/// Lock-free hot-path traffic telemetry: per-chunk proxy/WS accounting executes only relaxed
/// atomic `fetch_add` instructions, flushing into the 24h ring buffer on minute rollover or query.
pub struct TrafficTelemetry {
    active_minute: AtomicI64,
    hot_tx: [AtomicU64; 4],
    hot_rx: [AtomicU64; 4],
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
            active_minute: AtomicI64::new(Utc::now().timestamp() / 60),
            hot_tx: [
                AtomicU64::new(0),
                AtomicU64::new(0),
                AtomicU64::new(0),
                AtomicU64::new(0),
            ],
            hot_rx: [
                AtomicU64::new(0),
                AtomicU64::new(0),
                AtomicU64::new(0),
                AtomicU64::new(0),
            ],
            buckets: Mutex::new(VecDeque::with_capacity(MAX_TRAFFIC_BUCKETS)),
        }
    }

    pub fn record(&self, transport: &str, tx_bytes: u64, rx_bytes: u64) {
        if tx_bytes == 0 && rx_bytes == 0 {
            return;
        }
        let now_min = Utc::now().timestamp() / 60;
        let cur_min = self.active_minute.load(Ordering::Relaxed);
        if now_min != cur_min {
            self.flush_hot(now_min);
        }
        let slot = transport_slot(transport);
        if tx_bytes > 0 {
            self.hot_tx[slot].fetch_add(tx_bytes, Ordering::Relaxed);
        }
        if rx_bytes > 0 {
            self.hot_rx[slot].fetch_add(rx_bytes, Ordering::Relaxed);
        }
    }

    fn flush_hot(&self, next_minute: i64) {
        let mut guard = self.buckets.lock();
        let prev_min = self.active_minute.swap(next_minute, Ordering::AcqRel);
        for (slot, name) in TRANSPORT_NAMES.iter().enumerate() {
            let tx = self.hot_tx[slot].swap(0, Ordering::Relaxed);
            let rx = self.hot_rx[slot].swap(0, Ordering::Relaxed);
            if tx == 0 && rx == 0 {
                continue;
            }
            if let Some(last) = guard
                .iter_mut()
                .rev()
                .take(8)
                .find(|b| b.minute_epoch == prev_min && b.transport == *name)
            {
                last.tx_bytes = last.tx_bytes.saturating_add(tx);
                last.rx_bytes = last.rx_bytes.saturating_add(rx);
            } else {
                guard.push_back(TrafficBucket {
                    minute_epoch: prev_min,
                    transport: (*name).to_string(),
                    tx_bytes: tx,
                    rx_bytes: rx,
                });
            }
        }
        let cutoff = next_minute - (MAX_TRAFFIC_BUCKETS as i64);
        while guard.front().is_some_and(|b| b.minute_epoch < cutoff) {
            guard.pop_front();
        }
    }

    pub fn summarize(&self, window: &str) -> Vec<TrafficSummaryRow> {
        let now_min = Utc::now().timestamp() / 60;
        self.flush_hot(now_min);
        let minutes = match window {
            "5m" => 5,
            "1h" => 60,
            "24h" => 1440,
            _ => 5,
        };
        let cutoff = now_min - minutes;
        let guard = self.buckets.lock();
        let mut totals = [(0u64, 0u64); 4];
        for b in guard.iter() {
            if b.minute_epoch >= cutoff {
                let slot = transport_slot(&b.transport);
                totals[slot].0 = totals[slot].0.saturating_add(b.tx_bytes);
                totals[slot].1 = totals[slot].1.saturating_add(b.rx_bytes);
            }
        }
        let mut rows = Vec::with_capacity(4);
        for (slot, name) in TRANSPORT_NAMES.iter().enumerate() {
            let (tx, rx) = totals[slot];
            if tx > 0 || rx > 0 {
                rows.push(TrafficSummaryRow {
                    transport: (*name).to_string(),
                    tx_bytes: tx,
                    rx_bytes: rx,
                    total_bytes: tx.saturating_add(rx),
                });
            }
        }
        rows
    }
}

/// Sliding-window per-IP rate limiter protecting `/_gw/auth/claim` against brute force.
pub struct AuthRateLimiter {
    failures: Mutex<FxHashMap<String, VecDeque<i64>>>,
}

impl Default for AuthRateLimiter {
    fn default() -> Self {
        Self::new()
    }
}

impl AuthRateLimiter {
    pub fn new() -> Self {
        Self {
            failures: Mutex::new(FxHashMap::default()),
        }
    }

    pub fn check_allowed(&self, ip: &str, now_ms: i64) -> bool {
        let mut guard = self.failures.lock();
        let Some(queue) = guard.get_mut(ip) else {
            return true;
        };
        let cutoff = now_ms - AUTH_RATE_WINDOW_MS;
        while queue.front().is_some_and(|&t| t < cutoff) {
            queue.pop_front();
        }
        queue.len() < AUTH_MAX_FAILURES_PER_WINDOW
    }

    pub fn record_failure(&self, ip: &str, now_ms: i64) {
        let mut guard = self.failures.lock();
        if guard.len() > 1024 {
            let cutoff = now_ms - AUTH_RATE_WINDOW_MS;
            guard.retain(|_, q| q.back().is_some_and(|&t| t >= cutoff));
        }
        let queue = guard.entry(ip.to_string()).or_default();
        let cutoff = now_ms - AUTH_RATE_WINDOW_MS;
        while queue.front().is_some_and(|&t| t < cutoff) {
            queue.pop_front();
        }
        queue.push_back(now_ms);
    }

    pub fn clear(&self, ip: &str) {
        self.failures.lock().remove(ip);
    }
}

/// In-memory hot entry for lock-free/read-lock session verification on every proxied request.
#[derive(Clone)]
struct PeerHotEntry {
    peer_id: String,
    device_name: Arc<RwLock<String>>,
    platform: String,
    remote_ip: String,
    created_at_ms: i64,
    last_seen_at_ms: Arc<AtomicI64>,
    online: Arc<AtomicBool>,
    transport: Arc<RwLock<String>>,
    ssh_key_installed: Arc<AtomicBool>,
    activity: Arc<RwLock<String>>,
    activity_at_ms: Arc<AtomicI64>,
    mac_address: Arc<RwLock<Option<String>>>,
}

impl PeerHotEntry {
    fn from_record(r: &PairedPeerRecord) -> Self {
        Self {
            peer_id: r.peer_id.clone(),
            device_name: Arc::new(RwLock::new(r.device_name.clone())),
            platform: r.platform.clone(),
            remote_ip: r.remote_ip.clone(),
            created_at_ms: r.created_at_ms,
            last_seen_at_ms: Arc::new(AtomicI64::new(r.last_seen_at_ms)),
            online: Arc::new(AtomicBool::new(r.online)),
            transport: Arc::new(RwLock::new(r.transport.clone())),
            ssh_key_installed: Arc::new(AtomicBool::new(r.ssh_key_installed)),
            activity: Arc::new(RwLock::new(default_activity())),
            activity_at_ms: Arc::new(AtomicI64::new(0)),
            mac_address: Arc::new(RwLock::new(r.mac_address.clone())),
        }
    }

    fn effective_activity(&self, now: i64) -> (String, i64) {
        let at = self.activity_at_ms.load(Ordering::Relaxed);
        if at > 0 && now.saturating_sub(at) <= PEER_ACTIVITY_TTL_MS {
            (self.activity.read().clone(), at)
        } else {
            (default_activity(), at)
        }
    }

    fn to_view(&self) -> PairedPeerView {
        let now = Utc::now().timestamp_millis();
        let last_seen = self.last_seen_at_ms.load(Ordering::Relaxed);
        let online = is_peer_effectively_online(
            false,
            self.online.load(Ordering::Relaxed),
            last_seen,
            now,
        );
        let (activity, activity_at_ms) = if online {
            self.effective_activity(now)
        } else {
            (default_activity(), self.activity_at_ms.load(Ordering::Relaxed))
        };
        PairedPeerView {
            peer_id: self.peer_id.clone(),
            device_name: self.device_name.read().clone(),
            platform: self.platform.clone(),
            remote_ip: self.remote_ip.clone(),
            transport: self.transport.read().clone(),
            created_at_ms: self.created_at_ms,
            last_seen_at_ms: last_seen,
            online,
            revoked: false,
            ssh_key_installed: self.ssh_key_installed.load(Ordering::Relaxed),
            activity,
            activity_at_ms,
            mac_address: self.mac_address.read().clone(),
        }
    }
}

pub struct RemoteAccessManager {
    state_path: PathBuf,
    last_mtime: Mutex<Option<SystemTime>>,
    state: RwLock<PersistedRemoteState>,
    hot_peers: RwLock<FxHashMap<String, PeerHotEntry>>,
    master_token: RwLock<String>,
    remote_control_atomic: AtomicBool,
    remote_desktop_atomic: AtomicBool,
    remote_terminal_atomic: AtomicBool,
    pair_code: Mutex<Option<PairingCodeRecord>>,
    challenges: Mutex<FxHashMap<String, PowerChallenge>>,
    events: Mutex<VecDeque<RemotePresenceEvent>>,
    stream_tx: broadcast::Sender<String>,
    pub auth_limiter: Arc<AuthRateLimiter>,
    pub telemetry: Arc<TrafficTelemetry>,
    pub tunnel: Arc<TunnelSupervisor>,
}

impl RemoteAccessManager {
    pub fn open_at(path: PathBuf) -> Self {
        let loaded = load_persisted_state(&path).unwrap_or_default();
        let mtime = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
        let rc = loaded.config.remote_control_enabled;
        let rd = loaded.config.remote_desktop_enabled;
        let rt = loaded.config.remote_terminal_enabled;
        let master = loaded.config.access_token.clone();
        let mut hot = FxHashMap::default();
        for p in &loaded.peers {
            if !p.revoked {
                hot.insert(p.token_hash.clone(), PeerHotEntry::from_record(p));
            }
        }
        let (stream_tx, _) = broadcast::channel(64);
        let mgr = Self {
            state_path: path,
            last_mtime: Mutex::new(mtime),
            state: RwLock::new(loaded),
            hot_peers: RwLock::new(hot),
            master_token: RwLock::new(master),
            remote_control_atomic: AtomicBool::new(rc),
            remote_desktop_atomic: AtomicBool::new(rd),
            remote_terminal_atomic: AtomicBool::new(rt),
            pair_code: Mutex::new(None),
            challenges: Mutex::new(FxHashMap::default()),
            events: Mutex::new(VecDeque::with_capacity(MAX_PRESENCE_EVENTS)),
            stream_tx,
            auth_limiter: Arc::new(AuthRateLimiter::new()),
            telemetry: Arc::new(TrafficTelemetry::new()),
            tunnel: Arc::new(TunnelSupervisor::new()),
        };
        if !mgr.state_path.exists() {
            let _ = mgr.persist_locked(&mgr.state.read());
        }
        mgr
    }

    pub fn subscribe_stream(&self) -> broadcast::Receiver<String> {
        self.stream_tx.subscribe()
    }

    pub fn notify_stream(&self, kind: &str) {
        let payload = serde_json::json!({
            "kind": kind,
            "atMs": Utc::now().timestamp_millis(),
        })
        .to_string();
        let _ = self.stream_tx.send(payload);
    }

    pub fn record_event(
        &self,
        kind: &str,
        peer_id: Option<&str>,
        device_name: Option<&str>,
        detail: Option<&str>,
    ) {
        let mut guard = self.events.lock();
        if guard.len() >= MAX_PRESENCE_EVENTS {
            guard.pop_front();
        }
        guard.push_back(RemotePresenceEvent {
            id: format!("evt_{}", &Uuid::new_v4().simple().to_string()[..10]),
            kind: kind.to_string(),
            peer_id: peer_id.map(str::to_string),
            device_name: device_name.map(str::to_string),
            detail: detail.map(str::to_string),
            at_ms: Utc::now().timestamp_millis(),
        });
        drop(guard);
        self.notify_stream(kind);
    }

    pub fn recent_events(&self) -> Vec<RemotePresenceEvent> {
        self.events.lock().iter().rev().cloned().collect()
    }

    pub fn mark_peer_activity(&self, peer_id: Option<&str>, activity: &str) {
        let now = Utc::now().timestamp_millis();
        let norm = match activity {
            "viewing" | "executing" => activity,
            _ => "idle",
        };
        let hot = self.hot_peers.read();
        let mut changed = false;
        for entry in hot.values() {
            let matches = match peer_id {
                Some(pid) => entry.peer_id == pid,
                None => false,
            };
            if matches {
                *entry.activity.write() = norm.to_string();
                let ts = if norm == "idle" { 0 } else { now };
                entry.activity_at_ms.store(ts, Ordering::Relaxed);
                entry.last_seen_at_ms.store(now, Ordering::Relaxed);
                changed = true;
            }
        }
        drop(hot);
        if changed {
            self.notify_stream("activity");
        }
    }

    pub fn open_beside(db_path: &Path) -> Self {
        Self::open_at(db_path.with_file_name("remote-access.json"))
    }

    #[inline]
    pub fn is_remote_control_enabled_fast(&self) -> bool {
        self.remote_control_atomic.load(Ordering::Acquire)
    }

    #[inline]
    pub fn is_remote_desktop_enabled_fast(&self) -> bool {
        self.remote_desktop_atomic.load(Ordering::Acquire)
    }

    #[inline]
    pub fn is_remote_terminal_enabled_fast(&self) -> bool {
        self.remote_terminal_atomic.load(Ordering::Acquire)
    }

    fn sync_hot_state(&self, st: &PersistedRemoteState) {
        self.remote_control_atomic
            .store(st.config.remote_control_enabled, Ordering::Release);
        self.remote_desktop_atomic
            .store(st.config.remote_desktop_enabled, Ordering::Release);
        self.remote_terminal_atomic
            .store(st.config.remote_terminal_enabled, Ordering::Release);
        *self.master_token.write() = st.config.access_token.clone();
        let mut hot = self.hot_peers.write();
        hot.clear();
        for p in &st.peers {
            if !p.revoked {
                hot.insert(p.token_hash.clone(), PeerHotEntry::from_record(p));
            }
        }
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
            self.sync_hot_state(&loaded);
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
            self.remote_control_atomic.store(v, Ordering::Release);
        }
        if let Some(v) = patch.remote_desktop_enabled {
            guard.config.remote_desktop_enabled = v;
            self.remote_desktop_atomic.store(v, Ordering::Release);
        }
        if let Some(v) = patch.remote_terminal_enabled {
            guard.config.remote_terminal_enabled = v;
            self.remote_terminal_atomic.store(v, Ordering::Release);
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
        drop(guard);
        self.notify_stream("config");
        Ok(updated)
    }

    pub fn set_gateway_enabled(&self, enabled: bool) -> Result<RemoteAccessConfig, String> {
        let mut guard = self.state.write();
        guard.config.gateway_enabled = enabled;
        let updated = guard.config.clone();
        self.persist_locked(&guard)?;
        drop(guard);
        self.notify_stream(if enabled { "gateway_started" } else { "gateway_stopped" });
        Ok(updated)
    }

    pub fn rotate_access_token(&self) -> Result<String, String> {
        let mut guard = self.state.write();
        guard.config.access_token = generate_secret_hex(32);
        let token = guard.config.access_token.clone();
        *self.master_token.write() = token.clone();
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
        self.notify_stream("pair_code");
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
        if !self.auth_limiter.check_allowed(remote_ip, now) {
            return Err("RATE_LIMITED".to_string());
        }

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
                self.auth_limiter.record_failure(remote_ip, now);
                return Err("INVALID_OR_EXPIRED_PAIR_CODE".to_string());
            }
        } else if let Some(raw_tok) = access_token.map(str::trim).filter(|s| !s.is_empty()) {
            let expected = self.master_token.read().clone();
            if !bool::from(expected.as_bytes().ct_eq(raw_tok.as_bytes())) {
                self.auth_limiter.record_failure(remote_ip, now);
                return Err("INVALID_ACCESS_TOKEN".to_string());
            }
        } else {
            return Err("PAIR_CODE_OR_TOKEN_REQUIRED".to_string());
        }

        self.auth_limiter.clear(remote_ip);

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
            token_hash: token_hash.clone(),
            created_at_ms: now,
            last_seen_at_ms: now,
            online: true,
            revoked: false,
            ssh_key_installed: false,
            mac_address: None,
        };
        let hot_entry = PeerHotEntry::from_record(&record);
        let view = PairedPeerView::from(&record);
        let ev_peer_id = view.peer_id.clone();
        let ev_name = view.device_name.clone();
        let ev_transport = view.transport.clone();
        let mut guard = self.state.write();
        guard.peers.push(record);
        if guard.peers.len() > 200 {
            guard.peers.retain(|p| !p.revoked);
        }
        self.hot_peers.write().insert(token_hash, hot_entry);
        self.persist_locked(&guard)?;
        drop(guard);
        self.record_event("paired", Some(&ev_peer_id), Some(&ev_name), Some(&ev_transport));
        Ok(ClaimAuthResult {
            session_token,
            peer: view,
        })
    }

    /// Zero-write-lock, zero-syscall hot-path authentication used by every proxied HTTP/WS request.
    pub fn verify_session_or_token(&self, candidate: &str, transport: &str) -> Option<PairedPeerView> {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            return None;
        }
        let now = Utc::now().timestamp_millis();
        {
            let expected = self.master_token.read();
            if expected.as_bytes().ct_eq(trimmed.as_bytes()).into() {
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
                    activity: default_activity(),
                    activity_at_ms: 0,
                    mac_address: None,
                });
            }
        }
        let cand_hash = sha256_hex(trimmed);
        let hot = self.hot_peers.read();
        let entry = hot.get(&cand_hash)?;
        entry.last_seen_at_ms.store(now, Ordering::Relaxed);
        entry.online.store(true, Ordering::Relaxed);
        if !transport.is_empty() && entry.transport.read().as_str() != transport {
            *entry.transport.write() = transport.to_string();
        }
        Some(entry.to_view())
    }

    pub fn list_peers(&self) -> Vec<PairedPeerView> {
        self.reload_if_modified();
        let hot = self.hot_peers.read();
        let guard = self.state.read();
        let mut out = Vec::with_capacity(guard.peers.len());
        for rec in &guard.peers {
            if !rec.revoked {
                if let Some(live) = hot.get(&rec.token_hash) {
                    out.push(live.to_view());
                    continue;
                }
            }
            out.push(PairedPeerView::from(rec));
        }
        out
    }

    pub fn disconnect_peer(&self, peer_id: &str) -> Result<Option<PairedPeerView>, String> {
        self.reload_if_modified();
        let mut guard = self.state.write();
        let mut updated_view: Option<PairedPeerView> = None;
        let mut ev_name: Option<String> = None;
        for peer in &mut guard.peers {
            if peer.peer_id == peer_id && !peer.revoked {
                peer.online = false;
                ev_name = Some(peer.device_name.clone());
                if let Some(live) = self.hot_peers.read().get(&peer.token_hash) {
                    live.online.store(false, Ordering::Relaxed);
                    *live.activity.write() = default_activity();
                    live.activity_at_ms.store(0, Ordering::Relaxed);
                }
                updated_view = Some(PairedPeerView::from(&*peer));
                break;
            }
        }
        if updated_view.is_some() {
            self.persist_locked(&guard)?;
        }
        drop(guard);
        if let Some(name) = ev_name {
            self.record_event("disconnected", Some(peer_id), Some(&name), None);
        }
        Ok(updated_view)
    }

    pub fn rename_peer(&self, peer_id: &str, new_name: &str) -> Result<Option<PairedPeerView>, String> {
        self.update_peer(peer_id, Some(new_name), None)
    }

    pub fn update_peer(
        &self,
        peer_id: &str,
        device_name: Option<&str>,
        mac_address: Option<&str>,
    ) -> Result<Option<PairedPeerView>, String> {
        let next_name: Option<String> = match device_name {
            Some(raw) => {
                let trimmed: String = raw.trim().chars().take(64).collect();
                if trimmed.is_empty() {
                    return Err("DEVICE_NAME_REQUIRED".to_string());
                }
                Some(trimmed)
            }
            None => None,
        };
        let next_mac: Option<Option<String>> = match mac_address {
            Some(raw) => {
                let trimmed = raw.trim();
                if trimmed.is_empty() {
                    Some(None)
                } else {
                    parse_mac_address(trimmed)?;
                    Some(Some(trimmed.to_uppercase()))
                }
            }
            None => None,
        };

        self.reload_if_modified();
        let mut guard = self.state.write();
        let mut updated_view: Option<PairedPeerView> = None;
        let mut renamed_label: Option<String> = None;
        for peer in &mut guard.peers {
            if peer.peer_id == peer_id {
                if let Some(ref name) = next_name {
                    peer.device_name = name.clone();
                    renamed_label = Some(name.clone());
                }
                if let Some(ref mac) = next_mac {
                    peer.mac_address = mac.clone();
                }
                if let Some(live) = self.hot_peers.read().get(&peer.token_hash) {
                    if let Some(ref name) = next_name {
                        *live.device_name.write() = name.clone();
                    }
                    if let Some(ref mac) = next_mac {
                        *live.mac_address.write() = mac.clone();
                    }
                    updated_view = Some(live.to_view());
                } else {
                    updated_view = Some(PairedPeerView::from(&*peer));
                }
                break;
            }
        }
        if updated_view.is_some() {
            self.persist_locked(&guard)?;
        }
        drop(guard);
        if let Some(ref view) = updated_view {
            let kind = if renamed_label.is_some() { "renamed" } else { "updated" };
            self.record_event(kind, Some(peer_id), Some(&view.device_name), None);
        }
        Ok(updated_view)
    }

    pub fn delete_peer(&self, peer_id: &str) -> Result<bool, String> {
        self.reload_if_modified();
        let mut guard = self.state.write();
        let mut removed_ssh = false;
        let mut removed_hash: Option<String> = None;
        let mut removed_name: Option<String> = None;
        guard.peers.retain(|p| {
            if p.peer_id == peer_id {
                removed_ssh = p.ssh_key_installed;
                removed_hash = Some(p.token_hash.clone());
                removed_name = Some(p.device_name.clone());
                false
            } else {
                true
            }
        });
        let found = removed_hash.is_some();
        if let Some(ref h) = removed_hash {
            self.hot_peers.write().remove(h);
            self.persist_locked(&guard)?;
        }
        drop(guard);
        if removed_ssh {
            if let Some(auth_keys) = default_authorized_keys_path() {
                let _ = revoke_peer_ssh_key_in_file(&auth_keys, peer_id);
            }
        }
        if found {
            self.record_event("deleted", Some(peer_id), removed_name.as_deref(), None);
        }
        Ok(found)
    }

    pub fn revoke_peer(&self, peer_id: &str) -> Result<bool, String> {
        let mut guard = self.state.write();
        let mut removed_ssh = false;
        let mut removed_hash: Option<String> = None;
        let mut revoked_name: Option<String> = None;
        for peer in &mut guard.peers {
            if peer.peer_id == peer_id {
                peer.revoked = true;
                peer.online = false;
                removed_ssh = peer.ssh_key_installed;
                peer.ssh_key_installed = false;
                removed_hash = Some(peer.token_hash.clone());
                revoked_name = Some(peer.device_name.clone());
                break;
            }
        }
        let found = removed_hash.is_some();
        if let Some(ref h) = removed_hash {
            self.hot_peers.write().remove(h);
            self.persist_locked(&guard)?;
        }
        drop(guard);
        if removed_ssh {
            if let Some(auth_keys) = default_authorized_keys_path() {
                let _ = revoke_peer_ssh_key_in_file(&auth_keys, peer_id);
            }
        }
        if found {
            self.record_event("revoked", Some(peer_id), revoked_name.as_deref(), None);
        }
        Ok(found)
    }

    pub fn revoke_by_session_token(&self, token: &str) -> bool {
        let hash = sha256_hex(token.trim());
        self.hot_peers.write().remove(&hash);
        let mut guard = self.state.write();
        let mut found = false;
        let mut revoked_id: Option<String> = None;
        let mut revoked_name: Option<String> = None;
        for peer in &mut guard.peers {
            if !peer.revoked && peer.token_hash.as_bytes().ct_eq(hash.as_bytes()).into() {
                peer.revoked = true;
                peer.online = false;
                found = true;
                revoked_id = Some(peer.peer_id.clone());
                revoked_name = Some(peer.device_name.clone());
            }
        }
        if found {
            let _ = self.persist_locked(&guard);
        }
        drop(guard);
        if found {
            self.record_event("revoked", revoked_id.as_deref(), revoked_name.as_deref(), None);
        }
        found
    }

    pub fn disconnect_all_peers(&self) -> usize {
        let hot = self.hot_peers.read();
        for entry in hot.values() {
            entry.online.store(false, Ordering::Relaxed);
            *entry.activity.write() = default_activity();
            entry.activity_at_ms.store(0, Ordering::Relaxed);
        }
        drop(hot);
        let mut guard = self.state.write();
        let mut count = 0usize;
        for peer in &mut guard.peers {
            if !peer.revoked && peer.online {
                peer.online = false;
                count += 1;
            }
        }
        let _ = self.persist_locked(&guard);
        drop(guard);
        if count > 0 {
            self.record_event("disconnected", None, None, Some(&format!("{count} peer(s)")));
        }
        count
    }

    #[cfg(test)]
    fn force_peer_last_seen_for_test(&self, peer_id: &str, last_seen_ms: i64) {
        let mut guard = self.state.write();
        for peer in &mut guard.peers {
            if peer.peer_id == peer_id {
                peer.last_seen_at_ms = last_seen_ms;
                if let Some(live) = self.hot_peers.read().get(&peer.token_hash) {
                    live.last_seen_at_ms.store(last_seen_ms, Ordering::Relaxed);
                }
            }
        }
    }

    pub fn mark_peer_ssh_key_installed(&self, peer_id: &str, installed: bool) -> Result<(), String> {
        let mut guard = self.state.write();
        if let Some(peer) = guard.peers.iter_mut().find(|p| p.peer_id == peer_id) {
            peer.ssh_key_installed = installed;
            if let Some(hot) = self.hot_peers.read().get(&peer.token_hash) {
                hot.ssh_key_installed.store(installed, Ordering::Relaxed);
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "mateone_remote_test_{tag}_{}",
            Uuid::new_v4().simple()
        ));
        let _ = std::fs::create_dir_all(&d);
        d
    }

    #[test]
    fn config_pair_code_revoke_and_lock_free_traffic() {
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
        assert!(mgr.is_remote_control_enabled_fast());

        let code = mgr.issue_fresh_pair_code();
        let claimed = mgr
            .claim_auth(Some(&code.code), None, "Office-PC", "macos", "192.168.1.9", "lan")
            .unwrap();
        assert_eq!(claimed.peer.device_name, "Office-PC");
        // One-time code cannot be reused
        assert!(mgr
            .claim_auth(Some(&code.code), None, "Other", "ios", "1.2.3.4", "tunnel")
            .is_err());
        assert!(mgr
            .verify_session_or_token(&claimed.session_token, "lan")
            .is_some());
        assert_eq!(mgr.list_peers().len(), 1);
        assert!(mgr.revoke_peer(&claimed.peer.peer_id).unwrap());
        assert!(mgr
            .verify_session_or_token(&claimed.session_token, "lan")
            .is_none());

        mgr.telemetry.record("lan", 100, 250);
        mgr.telemetry.record("tunnel", 500, 700);
        let summary = mgr.telemetry.summarize("5m");
        assert_eq!(summary.len(), 2);
        assert_eq!(summary[0].total_bytes, 350);
        assert_eq!(summary[1].total_bytes, 1200);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rate_limiter_blocks_brute_force_per_ip() {
        let dir = temp_dir("rl");
        let mgr = RemoteAccessManager::open_at(dir.join("remote-access.json"));
        let _ = mgr.issue_fresh_pair_code();
        for _ in 0..AUTH_MAX_FAILURES_PER_WINDOW {
            let err = mgr
                .claim_auth(Some("999999"), None, "Attacker", "web", "10.0.0.5", "lan")
                .unwrap_err();
            assert_eq!(err, "INVALID_OR_EXPIRED_PAIR_CODE");
        }
        let err_limited = mgr
            .claim_auth(Some("999999"), None, "Attacker", "web", "10.0.0.5", "lan")
            .unwrap_err();
        assert_eq!(err_limited, "RATE_LIMITED");
        // Another IP is unaffected
        let err_other = mgr
            .claim_auth(Some("999999"), None, "Other", "web", "10.0.0.6", "lan")
            .unwrap_err();
        assert_eq!(err_other, "INVALID_OR_EXPIRED_PAIR_CODE");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn power_challenge_wol_unattended_and_ssh_keys() {
        let dir = temp_dir("os");
        let mgr = RemoteAccessManager::open_at(dir.join("remote-access.json"));
        let mac = parse_mac_address("AA:BB:CC:DD:EE:FF").unwrap();
        let pkt = build_wol_magic_packet(mac);
        assert_eq!(&pkt[0..6], &[0xFF; 6]);
        assert_eq!(&pkt[6..12], &mac);
        assert_eq!(&pkt[96..102], &mac);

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
        assert!(mgr.execute_power_action(&ch.challenge_id, "sleep", true).is_err());

        let st_on = install_unattended_in_dir(&dir, 19080, Some("/usr/local/bin/mateone")).unwrap();
        assert!(st_on.installed);
        let content = std::fs::read_to_string(&st_on.config_path).unwrap();
        assert!(content.contains("daemon"));
        assert!(!content.contains("0.0.0.0"));
        let st_off = uninstall_unattended_in_dir(&dir).unwrap();
        assert!(!st_off.installed);

        let ak = dir.join("authorized_keys");
        authorize_peer_ssh_key_in_file(
            &ak,
            "peer_abc",
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey",
        )
        .unwrap();
        let txt = std::fs::read_to_string(&ak).unwrap();
        assert!(txt.contains("mateone-peer:peer_abc"));
        assert!(revoke_peer_ssh_key_in_file(&ak, "peer_abc").unwrap());
        let txt_after = std::fs::read_to_string(&ak).unwrap();
        assert!(txt_after.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn peer_online_ttl_expires_and_lifecycle_events_are_recorded() {
        let dir = temp_dir("lifecycle");
        let mgr = RemoteAccessManager::open_at(dir.join("remote-access.json"));
        let code = mgr.issue_fresh_pair_code();
        let claimed = mgr
            .claim_auth(Some(&code.code), None, "Laptop-A", "macos", "10.0.0.2", "lan")
            .unwrap();
        let pid = claimed.peer.peer_id.clone();

        // Newly paired peer is online with idle activity
        let p0 = mgr.list_peers().into_iter().find(|p| p.peer_id == pid).unwrap();
        assert!(p0.online);
        assert_eq!(p0.activity, "idle");

        // Mark viewing activity
        mgr.mark_peer_activity(Some(&pid), "viewing");
        let p1 = mgr.list_peers().into_iter().find(|p| p.peer_id == pid).unwrap();
        assert_eq!(p1.activity, "viewing");

        // Simulate stale heartbeat -> MUST report offline (fixes old `||` bug)
        let stale_ts = Utc::now().timestamp_millis() - PEER_ONLINE_WINDOW_MS - 5_000;
        mgr.force_peer_last_seen_for_test(&pid, stale_ts);
        let p2 = mgr.list_peers().into_iter().find(|p| p.peer_id == pid).unwrap();
        assert!(!p2.online);
        assert_eq!(p2.activity, "idle");

        // Rename peer
        let renamed = mgr.rename_peer(&pid, "Renamed-Mac").unwrap().unwrap();
        assert_eq!(renamed.device_name, "Renamed-Mac");
        assert!(mgr.rename_peer(&pid, "   ").is_err());

        // Disconnect marks offline without revoking session token
        assert!(mgr.verify_session_or_token(&claimed.session_token, "lan").is_some());
        let disc = mgr.disconnect_peer(&pid).unwrap().unwrap();
        assert!(!disc.online);
        assert!(!disc.revoked);

        // Revoke keeps peer visible in list_peers() with revoked=true, online=false
        assert!(mgr.revoke_peer(&pid).unwrap());
        let revoked_list = mgr.list_peers();
        assert_eq!(revoked_list.len(), 1);
        assert!(revoked_list[0].revoked);
        assert!(!revoked_list[0].online);
        assert!(mgr.verify_session_or_token(&claimed.session_token, "lan").is_none());

        // Delete removes permanently
        assert!(mgr.delete_peer(&pid).unwrap());
        assert!(mgr.list_peers().is_empty());

        // Events ring buffer records full lifecycle in reverse chronological order
        let kinds: Vec<String> = mgr.recent_events().into_iter().map(|e| e.kind).collect();
        assert!(kinds.contains(&"paired".to_string()));
        assert!(kinds.contains(&"renamed".to_string()));
        assert!(kinds.contains(&"disconnected".to_string()));
        assert!(kinds.contains(&"revoked".to_string()));
        assert!(kinds.contains(&"deleted".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn per_peer_activity_isolation_and_stream_notifications() {
        let dir = temp_dir("iso");
        let mgr = RemoteAccessManager::open_at(dir.join("remote-access.json"));
        let mut rx = mgr.subscribe_stream();

        let code_a = mgr.issue_fresh_pair_code();
        let peer_a = mgr
            .claim_auth(Some(&code_a.code), None, "Peer-A", "ios", "10.0.0.10", "lan")
            .unwrap()
            .peer;
        let code_b = mgr.issue_fresh_pair_code();
        let peer_b = mgr
            .claim_auth(Some(&code_b.code), None, "Peer-B", "macos", "10.0.0.11", "lan")
            .unwrap()
            .peer;

        // Marking Peer-A as viewing must leave Peer-B idle
        mgr.mark_peer_activity(Some(&peer_a.peer_id), "viewing");
        let peers = mgr.list_peers();
        let a_view = peers.iter().find(|p| p.peer_id == peer_a.peer_id).unwrap();
        let b_view = peers.iter().find(|p| p.peer_id == peer_b.peer_id).unwrap();
        assert_eq!(a_view.activity, "viewing");
        assert_eq!(b_view.activity, "idle");

        // None target must NOT broadcast viewing to any peer
        mgr.mark_peer_activity(None, "executing");
        let peers_after = mgr.list_peers();
        assert_eq!(
            peers_after.iter().find(|p| p.peer_id == peer_b.peer_id).unwrap().activity,
            "idle"
        );

        // MAC validation & persistence
        assert!(mgr.update_peer(&peer_a.peer_id, None, Some("not-a-mac")).is_err());
        let with_mac = mgr
            .update_peer(&peer_a.peer_id, None, Some("aa:bb:cc:dd:ee:ff"))
            .unwrap()
            .unwrap();
        assert_eq!(with_mac.mac_address.as_deref(), Some("AA:BB:CC:DD:EE:FF"));
        let cleared = mgr.update_peer(&peer_a.peer_id, None, Some("")).unwrap().unwrap();
        assert!(cleared.mac_address.is_none());

        // Stream receiver received immediate notifications
        let mut seen = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            seen.push(msg);
        }
        assert!(seen.iter().any(|m| m.contains("\"pair_code\"")));
        assert!(seen.iter().any(|m| m.contains("\"paired\"")));
        assert!(seen.iter().any(|m| m.contains("\"activity\"")));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
