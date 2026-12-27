//! Local Chrome/Edge MV3 browser automation extension bridge.
//!
//! Manages paired session tokens (persisting only SHA-256 hashes), pairing code
//! rotation & rate limiting, live authenticated WebSocket connections, job
//! dispatch, and the quick-clip ring buffer. Policy, URL validation, redaction,
//! truncation, and upload guards live in `crate::browser_policy`.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Utc;
use mateone_core::http_security::constant_time_eq;
use serde_json::{json, Value};
use tokio::sync::{oneshot, RwLock};
use uuid::Uuid;

pub use crate::browser_ext_types::{
    generate_pair_code, generate_session_token, normalize_browser_family, sha256_hex,
    write_private_json, BrowserClientView, BrowserClipItem, BrowserExtStatusResponse,
    DispatchError, LiveExtensionConn, PairClientResponse, PairCodeView, PairError,
    PairedBrowserClient, PersistedState,
};
pub use crate::browser_policy::{
    enforce_post_exec_policy, is_interact_action, is_read_action, is_valid_extension_id,
    is_valid_extension_origin, prepare_upload_files, redact_sensitive_url, sanitize_job_result,
    sanitize_policy, truncate_chars, validate_action_and_url, BrowserAutomationTarget,
    BrowserExtConfig, BrowserExtConfigPatch, BrowserExtPolicy, MAX_LINKS_OR_ELEMENTS_ENTRIES,
    MAX_OBSERVABILITY_ENTRIES, MAX_TABS_ENTRIES, MAX_TEXT_RESULT_CHARS, MAX_UPLOAD_BATCH_BYTES,
    MAX_UPLOAD_FILES, MAX_UPLOAD_FILE_BYTES,
};

const PAIR_CODE_TTL_SECONDS: i64 = 600;
const PAIR_RATE_WINDOW: Duration = Duration::from_secs(60);
const PAIR_MAX_FAILURES_PER_WINDOW: usize = 8;
const MAX_PAIRED_CLIENTS: usize = 16;
const MAX_CLIPS: usize = 30;
const MAX_CLIP_SELECTION_CHARS: usize = 16_000;
const MAX_CLIP_PAGE_TEXT_CHARS: usize = 20_000;

struct PairCodeState {
    code: String,
    expires_at: chrono::DateTime<Utc>,
}

struct PendingJob {
    client_id: String,
    tx: oneshot::Sender<Value>,
}

pub struct BrowserExtManager {
    state_path: PathBuf,
    persisted: RwLock<PersistedState>,
    pair_code: RwLock<PairCodeState>,
    pair_failures: RwLock<VecDeque<Instant>>,
    live_conns: RwLock<HashMap<String, LiveExtensionConn>>,
    pending_jobs: RwLock<HashMap<String, PendingJob>>,
    clips: RwLock<VecDeque<BrowserClipItem>>,
}

impl BrowserExtManager {
    pub fn open_beside(db_path: &Path) -> Self {
        Self::open_at(db_path.with_file_name("browser-ext-state.json"))
    }

    pub fn open_at(state_path: PathBuf) -> Self {
        let persisted = std::fs::read_to_string(&state_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersistedState>(&raw).ok())
            .unwrap_or_default();
        let pair_code = PairCodeState {
            code: generate_pair_code(),
            expires_at: Utc::now() + chrono::Duration::seconds(PAIR_CODE_TTL_SECONDS),
        };
        Self {
            state_path,
            persisted: RwLock::new(persisted),
            pair_code: RwLock::new(pair_code),
            pair_failures: RwLock::new(VecDeque::new()),
            live_conns: RwLock::new(HashMap::new()),
            pending_jobs: RwLock::new(HashMap::new()),
            clips: RwLock::new(VecDeque::new()),
        }
    }

    pub async fn add_clip(
        &self,
        client_id: &str,
        op: &str,
        url: &str,
        title: &str,
        selection: &str,
        page_text: &str,
    ) -> Result<BrowserClipItem, String> {
        let policy = self.persisted.read().await.config.policy.clone();
        validate_action_and_url("extract", Some(url), &policy)?;
        let clean_op = match op.trim().to_ascii_lowercase().as_str() {
            "summarize" | "explain" | "translate" | "send_to_chat" => {
                op.trim().to_ascii_lowercase()
            }
            _ => "send_to_chat".to_string(),
        };
        let (sel_cap, _) = truncate_chars(selection.trim(), MAX_CLIP_SELECTION_CHARS);
        let (text_cap, _) = truncate_chars(page_text.trim(), MAX_CLIP_PAGE_TEXT_CHARS);
        let (title_cap, _) = truncate_chars(title.trim(), 240);
        let item = BrowserClipItem {
            id: Uuid::new_v4().to_string(),
            client_id: client_id.to_string(),
            op: clean_op,
            title: title_cap,
            url: redact_sensitive_url(url.trim()),
            selection: sel_cap,
            page_text: text_cap,
            created_at: Utc::now(),
        };
        let mut guard = self.clips.write().await;
        guard.push_front(item.clone());
        while guard.len() > MAX_CLIPS {
            guard.pop_back();
        }
        Ok(item)
    }

    pub async fn list_clips(&self) -> Vec<BrowserClipItem> {
        self.clips.read().await.iter().cloned().collect()
    }

    pub async fn delete_clip(&self, id: &str) -> bool {
        let mut guard = self.clips.write().await;
        let before = guard.len();
        guard.retain(|c| c.id != id);
        guard.len() != before
    }

    fn save_snapshot(&self, snapshot: &PersistedState) {
        if let Ok(encoded) = serde_json::to_vec_pretty(snapshot) {
            if let Err(err) = write_private_json(&self.state_path, &encoded) {
                tracing::warn!("failed to persist browser-ext state: {err}");
            }
        }
    }

    pub async fn ensure_pair_code(&self) -> PairCodeView {
        let now = Utc::now();
        {
            let guard = self.pair_code.read().await;
            if guard.expires_at > now {
                return PairCodeView {
                    code: guard.code.clone(),
                    expires_at: guard.expires_at,
                    ttl_seconds: (guard.expires_at - now).num_seconds().max(0),
                };
            }
        }
        self.rotate_pair_code().await
    }

    pub async fn rotate_pair_code(&self) -> PairCodeView {
        let now = Utc::now();
        let next = PairCodeState {
            code: generate_pair_code(),
            expires_at: now + chrono::Duration::seconds(PAIR_CODE_TTL_SECONDS),
        };
        let view = PairCodeView {
            code: next.code.clone(),
            expires_at: next.expires_at,
            ttl_seconds: PAIR_CODE_TTL_SECONDS,
        };
        *self.pair_code.write().await = next;
        view
    }

    pub async fn get_status(
        &self,
        extension_dir: Option<String>,
        extension_dir_exists: bool,
    ) -> BrowserExtStatusResponse {
        let pair_code = self.ensure_pair_code().await;
        let persisted = self.persisted.read().await.clone();
        let live = self.live_conns.read().await;
        let mut clients = Vec::with_capacity(persisted.paired_clients.len());
        let mut connected_count = 0usize;
        for c in &persisted.paired_clients {
            if let Some(lc) = live.get(&c.client_id) {
                connected_count += 1;
                clients.push(BrowserClientView {
                    client_id: c.client_id.clone(),
                    extension_id: c.extension_id.clone(),
                    browser: lc.browser.clone(),
                    version: lc.version.clone(),
                    profile_label: lc.profile_label.clone(),
                    connected: true,
                    paused: lc.paused,
                    boot_id: lc.boot_id.clone(),
                    agent_tab_count: lc.agent_tab_count,
                    paired_at: c.paired_at,
                    last_seen_at: lc.last_seen_at,
                    last_heartbeat_age_ms: Some(lc.last_seen.elapsed().as_millis() as u64),
                });
            } else {
                clients.push(BrowserClientView {
                    client_id: c.client_id.clone(),
                    extension_id: c.extension_id.clone(),
                    browser: c.browser.clone(),
                    version: c.version.clone(),
                    profile_label: c.profile_label.clone(),
                    connected: false,
                    paused: false,
                    boot_id: None,
                    agent_tab_count: 0,
                    paired_at: c.paired_at,
                    last_seen_at: c.last_seen_at,
                    last_heartbeat_age_ms: None,
                });
            }
        }
        clients.sort_by(|a, b| {
            b.connected
                .cmp(&a.connected)
                .then_with(|| b.last_seen_at.cmp(&a.last_seen_at))
        });
        BrowserExtStatusResponse {
            enabled: persisted.config.enabled,
            target: persisted.config.target,
            policy: persisted.config.policy,
            clients,
            connected_count,
            pair_code,
            extension_dir,
            extension_dir_exists,
        }
    }

    pub async fn update_config(&self, patch: BrowserExtConfigPatch) -> BrowserExtConfig {
        let (cfg, snapshot) = {
            let mut guard = self.persisted.write().await;
            if let Some(enabled) = patch.enabled {
                guard.config.enabled = enabled;
            }
            if let Some(target) = patch.target {
                guard.config.target = target;
            }
            if let Some(policy) = patch.policy {
                guard.config.policy = sanitize_policy(policy);
            }
            (guard.config.clone(), guard.clone())
        };
        self.save_snapshot(&snapshot);
        cfg
    }

    pub async fn pair_client(
        &self,
        code: &str,
        extension_id: &str,
        origin: &str,
        browser: &str,
        version: &str,
        profile_label: Option<&str>,
        requested_client_id: Option<&str>,
    ) -> Result<PairClientResponse, PairError> {
        let clean_origin = origin.trim().trim_end_matches('/');
        let clean_ext_id = extension_id.trim();
        if !is_valid_extension_origin(clean_origin)
            || !is_valid_extension_id(clean_ext_id)
            || clean_origin != format!("chrome-extension://{clean_ext_id}")
        {
            return Err(PairError::InvalidOrigin(
                "Origin must be chrome-extension://<32 lowercase a-p> matching extensionId."
                    .to_string(),
            ));
        }

        {
            let mut failures = self.pair_failures.write().await;
            let now = Instant::now();
            while let Some(front) = failures.front() {
                if now.duration_since(*front) > PAIR_RATE_WINDOW {
                    failures.pop_front();
                } else {
                    break;
                }
            }
            if failures.len() >= PAIR_MAX_FAILURES_PER_WINDOW {
                return Err(PairError::RateLimited);
            }
        }

        let clean_code = code.trim();
        let valid = {
            let now = Utc::now();
            let guard = self.pair_code.read().await;
            guard.expires_at > now
                && constant_time_eq(guard.code.as_bytes(), clean_code.as_bytes())
        };
        if !valid {
            self.pair_failures.write().await.push_back(Instant::now());
            return Err(PairError::InvalidCode);
        }

        self.pair_failures.write().await.clear();
        let _ = self.rotate_pair_code().await;

        let now = Utc::now();
        let client_id = requested_client_id
            .map(str::trim)
            .filter(|s| Uuid::parse_str(s).is_ok())
            .map(str::to_string)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let session_token = generate_session_token();
        let token_hash = sha256_hex(&session_token);
        let family = normalize_browser_family(browser);
        let clean_version = version.trim().chars().take(32).collect::<String>();
        let default_label = format!(
            "{} ({})",
            match family.as_str() {
                "edge" => "Edge",
                "chromium" => "Chromium",
                _ => "Chrome",
            },
            &client_id[..8.min(client_id.len())]
        );
        let label = profile_label
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(64).collect::<String>())
            .unwrap_or(default_label);

        let snapshot = {
            let mut guard = self.persisted.write().await;
            if let Some(existing) = guard
                .paired_clients
                .iter_mut()
                .find(|c| c.client_id == client_id)
            {
                existing.extension_id = clean_ext_id.to_string();
                existing.origin = clean_origin.to_string();
                existing.browser = family;
                existing.version = clean_version;
                existing.profile_label = label.clone();
                existing.token_hash = token_hash;
                existing.last_seen_at = now;
            } else {
                if guard.paired_clients.len() >= MAX_PAIRED_CLIENTS {
                    return Err(PairError::TooManyClients);
                }
                guard.paired_clients.push(PairedBrowserClient {
                    client_id: client_id.clone(),
                    extension_id: clean_ext_id.to_string(),
                    origin: clean_origin.to_string(),
                    browser: family,
                    version: clean_version,
                    profile_label: label.clone(),
                    token_hash,
                    paired_at: now,
                    last_seen_at: now,
                });
            }
            guard.clone()
        };
        self.save_snapshot(&snapshot);

        Ok(PairClientResponse {
            ok: true,
            client_id,
            session_token,
            profile_label: label,
        })
    }

    pub async fn authenticate_ws(
        &self,
        client_id: &str,
        token: &str,
        origin_header: Option<&str>,
    ) -> Result<PairedBrowserClient, &'static str> {
        let token_hash = sha256_hex(token.trim());
        let guard = self.persisted.read().await;
        let Some(client) = guard
            .paired_clients
            .iter()
            .find(|c| c.client_id == client_id)
        else {
            return Err("Unknown browser client");
        };
        if !constant_time_eq(client.token_hash.as_bytes(), token_hash.as_bytes()) {
            return Err("Invalid session token");
        }
        if let Some(origin) = origin_header.map(|o| o.trim().trim_end_matches('/')) {
            if !origin.is_empty() && origin != client.origin {
                return Err("Origin does not match paired extension");
            }
        }
        Ok(client.clone())
    }

    pub async fn revoke_client(&self, client_id: &str) -> bool {
        let (removed, snapshot) = {
            let mut guard = self.persisted.write().await;
            let before = guard.paired_clients.len();
            guard.paired_clients.retain(|c| c.client_id != client_id);
            (guard.paired_clients.len() != before, guard.clone())
        };
        if removed {
            self.save_snapshot(&snapshot);
        }
        if let Some(mut conn) = self.live_conns.write().await.remove(client_id) {
            if let Some(tx) = conn.shutdown_tx.take() {
                let _ = tx.send(());
            }
        }
        self.fail_pending_for_client(client_id, "EXTENSION_REVOKED", "Browser pairing was revoked.")
            .await;
        removed
    }

    pub async fn register_live_conn(&self, client_id: String, conn: LiveExtensionConn) {
        let new_boot = conn.boot_id.clone();
        let (boot_changed, prev_shutdown) = {
            let mut guard = self.live_conns.write().await;
            if let Some(mut prev) = guard.insert(client_id.clone(), conn) {
                let changed = match (prev.boot_id.as_deref(), new_boot.as_deref()) {
                    (Some(a), Some(b)) => a != b,
                    _ => false,
                };
                (changed, prev.shutdown_tx.take())
            } else {
                (false, None)
            }
        };
        if let Some(tx) = prev_shutdown {
            let _ = tx.send(());
        }
        let (err_code, err_msg) = if boot_changed {
            (
                "BROWSER_RESTARTED",
                "Browser restarted before the previous job completed. Refresh tabs before retrying.",
            )
        } else {
            (
                "EXTENSION_RECONNECTED",
                "Browser extension reconnected before the previous job completed.",
            )
        };
        self.fail_pending_for_client(&client_id, err_code, err_msg)
            .await;
    }

    pub async fn unregister_live_conn(&self, client_id: &str, conn_id: &str) {
        let removed = {
            let mut guard = self.live_conns.write().await;
            if guard.get(client_id).is_some_and(|c| c.conn_id == conn_id) {
                guard.remove(client_id);
                true
            } else {
                false
            }
        };
        if removed {
            self.fail_pending_for_client(
                client_id,
                "EXTENSION_DISCONNECTED",
                "Browser extension disconnected before completing the action.",
            )
            .await;
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn update_live_state(
        &self,
        client_id: &str,
        conn_id: &str,
        boot_id: Option<String>,
        version: Option<String>,
        browser: Option<String>,
        profile_label: Option<String>,
        paused: Option<bool>,
        agent_tab_count: Option<usize>,
    ) {
        let now_inst = Instant::now();
        let now_utc = Utc::now();
        {
            let mut guard = self.live_conns.write().await;
            if let Some(conn) = guard.get_mut(client_id) {
                if conn.conn_id != conn_id {
                    return;
                }
                conn.last_seen = now_inst;
                conn.last_seen_at = now_utc;
                if let Some(b) = boot_id {
                    conn.boot_id = Some(b);
                }
                if let Some(v) = version.clone() {
                    if !v.trim().is_empty() {
                        conn.version = v.trim().chars().take(32).collect();
                    }
                }
                if let Some(br) = browser.clone() {
                    conn.browser = normalize_browser_family(&br);
                }
                if let Some(pl) = profile_label.clone() {
                    if !pl.trim().is_empty() {
                        conn.profile_label = pl.trim().chars().take(64).collect();
                    }
                }
                if let Some(p) = paused {
                    conn.paused = p;
                }
                if let Some(cnt) = agent_tab_count {
                    conn.agent_tab_count = cnt;
                }
            }
        }
        if version.is_some() || browser.is_some() || profile_label.is_some() {
            let mut guard = self.persisted.write().await;
            if let Some(c) = guard.paired_clients.iter_mut().find(|c| c.client_id == client_id) {
                c.last_seen_at = now_utc;
                if let Some(v) = version {
                    if !v.trim().is_empty() {
                        c.version = v.trim().chars().take(32).collect();
                    }
                }
                if let Some(br) = browser {
                    c.browser = normalize_browser_family(&br);
                }
                if let Some(pl) = profile_label {
                    if !pl.trim().is_empty() {
                        c.profile_label = pl.trim().chars().take(64).collect();
                    }
                }
                let snap = guard.clone();
                drop(guard);
                self.save_snapshot(&snap);
            }
        }
    }

    pub async fn resolve_job_result(&self, job_id: &str, result: Value) -> bool {
        if let Some(pending) = self.pending_jobs.write().await.remove(job_id) {
            let _ = pending.tx.send(result);
            return true;
        }
        false
    }

    async fn fail_pending_for_client(&self, client_id: &str, error: &str, message: &str) {
        let mut to_fail = Vec::new();
        {
            let mut guard = self.pending_jobs.write().await;
            let ids: Vec<String> = guard
                .iter()
                .filter(|(_, p)| p.client_id == client_id)
                .map(|(id, _)| id.clone())
                .collect();
            for id in ids {
                if let Some(p) = guard.remove(&id) {
                    to_fail.push(p);
                }
            }
        }
        for p in to_fail {
            let _ = p.tx.send(json!({ "ok": false, "error": error, "message": message }));
        }
    }

    pub async fn dispatch_action(
        &self,
        client_id_opt: Option<&str>,
        action: &str,
        payload: Value,
        timeout_ms: u64,
    ) -> Result<Value, DispatchError> {
        let config = self.persisted.read().await.config.clone();
        if !config.enabled {
            return Err(DispatchError::Disabled);
        }

        let target_url = payload.get("url").and_then(|v| v.as_str());
        validate_action_and_url(action, target_url, &config.policy)
            .map_err(DispatchError::PolicyDenied)?;

        let mut payload = payload;
        if action == "upload" {
            if let Some(raw_paths) = payload.get("paths").and_then(|v| v.as_array()) {
                let mut paths = Vec::with_capacity(raw_paths.len());
                for item in raw_paths {
                    let Some(s) = item.as_str() else {
                        return Err(DispatchError::PolicyDenied(
                            "UPLOAD_INVALID: Every entry in 'paths' must be a string path."
                                .to_string(),
                        ));
                    };
                    paths.push(s.to_string());
                }
                let encoded = tokio::task::spawn_blocking(move || prepare_upload_files(&paths))
                    .await
                    .map_err(|e| DispatchError::Internal(format!("Upload task failed: {e}")))?
                    .map_err(DispatchError::PolicyDenied)?;
                if let Some(obj) = payload.as_object_mut() {
                    obj.remove("paths");
                    obj.insert("files".to_string(), Value::Array(encoded));
                }
            } else if payload.get("files").is_none() {
                return Err(DispatchError::PolicyDenied(
                    "UPLOAD_INVALID: upload requires 'paths' (absolute host file paths).".to_string(),
                ));
            }
        }

        let (client_id, sender) = {
            let live = self.live_conns.read().await;
            if live.is_empty() {
                return Err(DispatchError::Disconnected(
                    "No MateOne Chrome/Edge extension is connected. Open Settings → 自动操作 and pair your browser."
                        .to_string(),
                ));
            }
            let selected = if let Some(req_id) = client_id_opt.map(str::trim).filter(|s| !s.is_empty()) {
                live.get(req_id)
                    .map(|c| (req_id.to_string(), c))
                    .ok_or_else(|| {
                        DispatchError::NotFound(format!("Browser client '{req_id}' is not connected."))
                    })?
            } else if live.len() == 1 {
                let Some((id, c)) = live.iter().next() else {
                    return Err(DispatchError::Disconnected("No extension connected.".to_string()));
                };
                (id.clone(), c)
            } else {
                return Err(DispatchError::MultipleClients(live.len()));
            };

            if selected.1.paused && is_interact_action(action) {
                return Err(DispatchError::Paused(
                    "Agent browser control is paused from the Chrome extension popup.".to_string(),
                ));
            }
            (selected.0, selected.1.sender.clone())
        };

        let job_id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending_jobs
            .write()
            .await
            .insert(job_id.clone(), PendingJob { client_id, tx });

        let envelope = json!({
            "type": "job",
            "id": job_id,
            "action": action,
            "payload": payload,
        })
        .to_string();

        if sender.send(envelope).is_err() {
            self.pending_jobs.write().await.remove(&job_id);
            return Err(DispatchError::Disconnected(
                "Browser extension channel closed while sending job.".to_string(),
            ));
        }

        let clamped_timeout = timeout_ms.clamp(1_000, 60_000);
        match tokio::time::timeout(Duration::from_millis(clamped_timeout), rx).await {
            Ok(Ok(raw_result)) => Ok(enforce_post_exec_policy(action, raw_result, &config.policy)),
            Ok(Err(_)) => Err(DispatchError::Disconnected(
                "Browser extension disconnected before responding.".to_string(),
            )),
            Err(_) => {
                self.pending_jobs.write().await.remove(&job_id);
                Err(DispatchError::Timeout(clamped_timeout))
            }
        }
    }
}

pub fn make_browser_ext_manager_for_test() -> (Arc<BrowserExtManager>, PathBuf) {
    let dir = std::env::temp_dir().join(format!("mateone-bext-test-{}", Uuid::new_v4().simple()));
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("browser-ext-state.json");
    (Arc::new(BrowserExtManager::open_at(path)), dir)
}

#[cfg(test)]
#[path = "browser_ext_tests.rs"]
mod tests;
