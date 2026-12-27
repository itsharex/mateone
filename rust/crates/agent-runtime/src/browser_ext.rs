//! Local Chrome/Edge MV3 browser automation extension bridge.
//!
//! Replaces multi-port polling and external NativeMessaging binaries with a single
//! authenticated WebSocket channel bound directly to the MateOne Rust runtime.
//! Persists only SHA-256 hashes of paired session tokens and enforces strict
//! `chrome-extension://<32 lowercase a-p>` origin validation, URL scheme/credential
//! checks, domain allow/block policies, query-token redaction, and result truncation.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::{DateTime, Utc};
use mateone_core::http_security::constant_time_eq;
use mateone_ops_platform::shell::enforce_private_file_permissions;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::sync::{mpsc, oneshot, RwLock};
use uuid::Uuid;

const PAIR_CODE_TTL_SECONDS: i64 = 600;
const PAIR_RATE_WINDOW: Duration = Duration::from_secs(60);
const PAIR_MAX_FAILURES_PER_WINDOW: usize = 8;
const MAX_TEXT_RESULT_CHARS: usize = 30_000;
const MAX_TABS_ENTRIES: usize = 100;
const MAX_LINKS_OR_ELEMENTS_ENTRIES: usize = 200;
const MAX_OBSERVABILITY_ENTRIES: usize = 200;
const MAX_UPLOAD_FILES: usize = 10;
const MAX_UPLOAD_FILE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_UPLOAD_BATCH_BYTES: u64 = 30 * 1024 * 1024;
const MAX_PAIRED_CLIENTS: usize = 16;
const MAX_CLIPS: usize = 30;
const MAX_CLIP_SELECTION_CHARS: usize = 16_000;
const MAX_CLIP_PAGE_TEXT_CHARS: usize = 20_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClipItem {
    pub id: String,
    pub client_id: String,
    pub op: String,
    pub title: String,
    pub url: String,
    pub selection: String,
    pub page_text: String,
    pub created_at: DateTime<Utc>,
}

const READ_ACTIONS: &[&str] = &[
    "tabs",
    "open",
    "navigate",
    "snapshot",
    "extract",
    "screenshot",
    "wait",
    "console",
    "requests",
];

const INTERACT_ACTIONS: &[&str] = &[
    "act",
    "click",
    "clickCoords",
    "drag",
    "resize",
    "type",
    "press",
    "select",
    "hover",
    "scroll",
    "focus",
    "close",
    "upload",
    "dialog",
    "evaluate",
];

const CREDENTIAL_PARAM_NAMES: &[&str] = &[
    "token",
    "code",
    "secret",
    "key",
    "apikey",
    "api_key",
    "password",
    "passwd",
    "pwd",
    "auth",
    "authorization",
    "session",
    "sessionid",
    "sid",
    "sig",
    "signature",
    "bearer",
    "access_token",
    "refresh_token",
    "id_token",
    "otp",
    "ticket",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum BrowserAutomationTarget {
    Sidebar,
    #[default]
    Isolated,
    MyBrowser,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserExtPolicy {
    #[serde(default)]
    pub read_block: Vec<String>,
    #[serde(default = "default_interact_allow")]
    pub interact_allow: Vec<String>,
    #[serde(default)]
    pub interact_block: Vec<String>,
}

fn default_interact_allow() -> Vec<String> {
    vec!["*".to_string()]
}

impl Default for BrowserExtPolicy {
    fn default() -> Self {
        Self {
            read_block: Vec::new(),
            interact_allow: default_interact_allow(),
            interact_block: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserExtConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub target: BrowserAutomationTarget,
    #[serde(default)]
    pub policy: BrowserExtPolicy,
}

fn default_true() -> bool {
    true
}

impl Default for BrowserExtConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            target: BrowserAutomationTarget::Isolated,
            policy: BrowserExtPolicy::default(),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserExtConfigPatch {
    pub enabled: Option<bool>,
    pub target: Option<BrowserAutomationTarget>,
    pub policy: Option<BrowserExtPolicy>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedBrowserClient {
    pub client_id: String,
    pub extension_id: String,
    pub origin: String,
    pub browser: String,
    pub version: String,
    pub profile_label: String,
    pub token_hash: String,
    pub paired_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClientView {
    pub client_id: String,
    pub extension_id: String,
    pub browser: String,
    pub version: String,
    pub profile_label: String,
    pub connected: bool,
    pub paused: bool,
    pub boot_id: Option<String>,
    pub agent_tab_count: usize,
    pub paired_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
    pub last_heartbeat_age_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairCodeView {
    pub code: String,
    pub expires_at: DateTime<Utc>,
    pub ttl_seconds: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserExtStatusResponse {
    pub enabled: bool,
    pub target: BrowserAutomationTarget,
    pub policy: BrowserExtPolicy,
    pub clients: Vec<BrowserClientView>,
    pub connected_count: usize,
    pub pair_code: PairCodeView,
    pub extension_dir: Option<String>,
    pub extension_dir_exists: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairClientResponse {
    pub ok: bool,
    pub client_id: String,
    pub session_token: String,
    pub profile_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PersistedState {
    config: BrowserExtConfig,
    paired_clients: Vec<PairedBrowserClient>,
}

struct PairCodeState {
    code: String,
    expires_at: DateTime<Utc>,
}

pub struct LiveExtensionConn {
    pub conn_id: String,
    pub sender: mpsc::UnboundedSender<String>,
    pub shutdown_tx: Option<oneshot::Sender<()>>,
    pub boot_id: Option<String>,
    pub version: String,
    pub browser: String,
    pub profile_label: String,
    pub paused: bool,
    pub agent_tab_count: usize,
    pub last_seen: Instant,
    pub last_seen_at: DateTime<Utc>,
}

struct PendingJob {
    client_id: String,
    tx: oneshot::Sender<Value>,
}

#[derive(Debug)]
pub enum PairError {
    InvalidOrigin(String),
    InvalidCode,
    RateLimited,
    TooManyClients,
}

#[derive(Debug)]
pub enum DispatchError {
    Disabled,
    PolicyDenied(String),
    Disconnected(String),
    Paused(String),
    MultipleClients(usize),
    NotFound(String),
    Timeout(u64),
    Internal(String),
}

impl DispatchError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Disabled => "BROWSER_AUTOMATION_DISABLED",
            Self::PolicyDenied(_) => "POLICY_DENIED",
            Self::Disconnected(_) => "EXTENSION_DISCONNECTED",
            Self::Paused(_) => "AGENT_PAUSED",
            Self::MultipleClients(_) => "MULTIPLE_CLIENTS",
            Self::NotFound(_) => "CLIENT_NOT_FOUND",
            Self::Timeout(_) => "BROWSER_TIMEOUT",
            Self::Internal(_) => "BROWSER_INTERNAL_ERROR",
        }
    }

    pub fn message(&self) -> String {
        match self {
            Self::Disabled => "Browser automation is currently disabled in MateOne Settings.".to_string(),
            Self::PolicyDenied(m) => m.clone(),
            Self::Disconnected(m) => m.clone(),
            Self::Paused(m) => m.clone(),
            Self::MultipleClients(n) => format!(
                "{n} browser extensions are connected. Specify clientId to target a specific browser profile."
            ),
            Self::NotFound(m) => m.clone(),
            Self::Timeout(ms) => format!("Browser extension did not respond within {ms}ms."),
            Self::Internal(m) => m.clone(),
        }
    }
}

/// Strictly validates Chrome/Edge extension origin: `chrome-extension://<32 chars a-p>`.
pub fn is_valid_extension_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    let Some(id) = trimmed.strip_prefix("chrome-extension://") else {
        return false;
    };
    is_valid_extension_id(id)
}

pub fn is_valid_extension_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

fn generate_pair_code() -> String {
    let raw = u32::from_le_bytes({
        let b = Uuid::new_v4().into_bytes();
        [b[0], b[1], b[2], b[3]]
    });
    format!("{:06}", raw % 1_000_000)
}

fn generate_session_token() -> String {
    let a = Uuid::new_v4().into_bytes();
    let b = Uuid::new_v4().into_bytes();
    let mut combined = [0u8; 32];
    combined[..16].copy_from_slice(&a);
    combined[16..].copy_from_slice(&b);
    hex::encode(combined)
}

fn normalize_host_pattern(raw: &str) -> Option<String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed == "*" {
        return Some("*".to_string());
    }
    let exact = trimmed.starts_with('=');
    let body = if exact {
        trimmed.trim_start_matches('=')
    } else if let Some(stripped) = trimmed.strip_prefix("*.") {
        stripped
    } else {
        trimmed.as_str()
    };
    let clean = body.trim().trim_end_matches('.');
    if clean.is_empty()
        || clean.contains('/')
        || clean.contains('?')
        || clean.contains('#')
        || clean.contains('@')
        || clean.contains(' ')
    {
        return None;
    }
    Some(if exact {
        format!("={clean}")
    } else {
        clean.to_string()
    })
}

fn host_matches_pattern(host: &str, pattern: &str) -> bool {
    let h = host.trim().to_ascii_lowercase().trim_end_matches('.').to_string();
    let p = pattern.trim().to_ascii_lowercase();
    if p == "*" {
        return true;
    }
    if let Some(exact) = p.strip_prefix('=') {
        return h == exact.trim_end_matches('.');
    }
    let domain = p.strip_prefix("*.").unwrap_or(p.as_str()).trim_end_matches('.');
    h == domain || h.ends_with(&format!(".{domain}"))
}

fn parse_http_host(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let rest = if lower.starts_with("https://") {
        &trimmed[8..]
    } else if lower.starts_with("http://") {
        &trimmed[7..]
    } else {
        return Err(
            "URL_NOT_ALLOWED: Only http:// and https:// URLs are permitted (blocked chrome://, edge://, file://, javascript:, data:, chrome-extension://)."
                .to_string(),
        );
    };
    let authority_end = rest
        .find(|c| ['/', '?', '#'].contains(&c))
        .unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty() {
        return Err("INVALID_URL: Missing host in URL.".to_string());
    }
    if authority.contains('@') {
        return Err("URL_NOT_ALLOWED: Embedded credentials in URLs are forbidden.".to_string());
    }
    let host_part = if authority.starts_with('[') {
        match authority.find(']') {
            Some(end) => &authority[..=end],
            None => return Err("INVALID_URL: Malformed IPv6 host.".to_string()),
        }
    } else {
        authority.split(':').next().unwrap_or(authority)
    };
    let host = host_part.trim().to_ascii_lowercase().trim_end_matches('.').to_string();
    if host.is_empty() {
        return Err("INVALID_URL: Empty host in URL.".to_string());
    }
    Ok(host)
}

pub fn is_read_action(action: &str) -> bool {
    READ_ACTIONS.contains(&action)
}

pub fn is_interact_action(action: &str) -> bool {
    INTERACT_ACTIONS.contains(&action)
}

pub fn validate_action_and_url(
    action: &str,
    url: Option<&str>,
    policy: &BrowserExtPolicy,
) -> Result<Option<String>, String> {
    let read = is_read_action(action);
    let interact = is_interact_action(action);
    if !read && !interact {
        return Err(format!("INVALID_ACTION: Unsupported browser action '{action}'."));
    }

    let needs_url = matches!(action, "open" | "navigate");
    let raw_url = url.map(str::trim).filter(|s| !s.is_empty());
    if needs_url && raw_url.is_none() {
        return Err(format!("INVALID_URL: Action '{action}' requires an http:// or https:// url."));
    }

    let Some(u) = raw_url else {
        return Ok(None);
    };
    let host = parse_http_host(u)?;

    if read {
        if policy.read_block.iter().any(|p| host_matches_pattern(&host, p)) {
            return Err(format!("POLICY_DENIED: Reading from host '{host}' is blocked by policy."));
        }
    }
    if interact {
        if policy
            .interact_block
            .iter()
            .any(|p| host_matches_pattern(&host, p))
        {
            return Err(format!(
                "POLICY_DENIED: Interacting with host '{host}' is blocked by policy."
            ));
        }
        if !policy.interact_allow.is_empty()
            && !policy
                .interact_allow
                .iter()
                .any(|p| host_matches_pattern(&host, p))
        {
            return Err(format!(
                "POLICY_DENIED: Host '{host}' is not in the interaction allowlist."
            ));
        }
    }

    Ok(Some(host))
}

fn is_credential_key(key: &str) -> bool {
    let norm = key.trim().to_ascii_lowercase();
    CREDENTIAL_PARAM_NAMES.contains(&norm.as_str())
}

/// Redacts credential-bearing query parameters and fragment pairs in URLs.
pub fn redact_sensitive_url(raw: &str) -> String {
    let (without_frag, frag_opt) = match raw.split_once('#') {
        Some((l, r)) => (l, Some(r)),
        None => (raw, None),
    };
    let (base, query_opt) = match without_frag.split_once('?') {
        Some((l, r)) => (l, Some(r)),
        None => (without_frag, None),
    };

    let redact_pairs = |segment: &str| -> String {
        segment
            .split('&')
            .map(|pair| {
                if let Some((k, v)) = pair.split_once('=') {
                    if is_credential_key(k) && !v.is_empty() {
                        format!("{k}=[REDACTED]")
                    } else {
                        pair.to_string()
                    }
                } else {
                    pair.to_string()
                }
            })
            .collect::<Vec<_>>()
            .join("&")
    };

    let mut out = base.to_string();
    if let Some(q) = query_opt {
        out.push('?');
        out.push_str(&redact_pairs(q));
    }
    if let Some(f) = frag_opt {
        out.push('#');
        if f.contains('=') {
            out.push_str(&redact_pairs(f));
        } else {
            out.push_str(f);
        }
    }
    out
}

fn truncate_chars(s: &str, max_chars: usize) -> (String, bool) {
    let mut count = 0usize;
    for (idx, _) in s.char_indices() {
        if count == max_chars {
            return (s[..idx].to_string(), true);
        }
        count += 1;
    }
    (s.to_string(), false)
}

pub fn sanitize_job_result(action: &str, mut result: Value) -> Value {
    let mut truncated = false;
    if let Some(obj) = result.as_object_mut() {
        if let Some(u) = obj.get("url").and_then(|v| v.as_str()).map(redact_sensitive_url) {
            obj.insert("url".to_string(), Value::String(u));
        }
        for key in ["text", "html", "markdown"] {
            if let Some(raw) = obj.get(key).and_then(|v| v.as_str()) {
                let (capped, was_capped) = truncate_chars(raw, MAX_TEXT_RESULT_CHARS);
                if was_capped {
                    truncated = true;
                    obj.insert(key.to_string(), Value::String(capped));
                }
            }
        }
        if let Some(tabs) = obj.get_mut("tabs").and_then(|v| v.as_array_mut()) {
            if tabs.len() > MAX_TABS_ENTRIES {
                tabs.truncate(MAX_TABS_ENTRIES);
                truncated = true;
            }
            for tab in tabs.iter_mut() {
                if let Some(tobj) = tab.as_object_mut() {
                    if let Some(u) = tobj
                        .get("url")
                        .and_then(|v| v.as_str())
                        .map(redact_sensitive_url)
                    {
                        tobj.insert("url".to_string(), Value::String(u));
                    }
                }
            }
        }
        for key in ["links", "elements"] {
            if let Some(arr) = obj.get_mut(key).and_then(|v| v.as_array_mut()) {
                if arr.len() > MAX_LINKS_OR_ELEMENTS_ENTRIES {
                    arr.truncate(MAX_LINKS_OR_ELEMENTS_ENTRIES);
                    truncated = true;
                }
                for item in arr.iter_mut() {
                    if let Some(iobj) = item.as_object_mut() {
                        for url_key in ["url", "href"] {
                            if let Some(u) = iobj
                                .get(url_key)
                                .and_then(|v| v.as_str())
                                .map(redact_sensitive_url)
                            {
                                iobj.insert(url_key.to_string(), Value::String(u));
                            }
                        }
                    }
                }
            }
        }
        for key in ["messages", "requests", "dialogs"] {
            if let Some(arr) = obj.get_mut(key).and_then(|v| v.as_array_mut()) {
                if arr.len() > MAX_OBSERVABILITY_ENTRIES {
                    arr.truncate(MAX_OBSERVABILITY_ENTRIES);
                    truncated = true;
                }
                if key == "requests" {
                    for item in arr.iter_mut() {
                        if let Some(iobj) = item.as_object_mut() {
                            if let Some(u) = iobj
                                .get("url")
                                .and_then(|v| v.as_str())
                                .map(redact_sensitive_url)
                            {
                                iobj.insert("url".to_string(), Value::String(u));
                            }
                        }
                    }
                }
            }
        }
        if truncated {
            obj.insert("truncated".to_string(), Value::Bool(true));
        }
        if matches!(
            action,
            "snapshot" | "extract" | "evaluate" | "screenshot" | "console" | "requests" | "dialog"
        ) {
            obj.insert("untrustedContent".to_string(), Value::Bool(true));
        }
    }
    result
}

fn sanitize_policy(mut policy: BrowserExtPolicy) -> BrowserExtPolicy {
    policy.read_block = policy
        .read_block
        .into_iter()
        .filter_map(|p| normalize_host_pattern(&p))
        .collect();
    policy.interact_block = policy
        .interact_block
        .into_iter()
        .filter_map(|p| normalize_host_pattern(&p))
        .collect();
    policy.interact_allow = policy
        .interact_allow
        .into_iter()
        .filter_map(|p| normalize_host_pattern(&p))
        .collect();
    if policy.interact_allow.is_empty() {
        policy.interact_allow = default_interact_allow();
    }
    policy
}

fn normalize_browser_family(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "edge" | "msedge" | "edg" => "edge".to_string(),
        "chromium" => "chromium".to_string(),
        _ => "chrome".to_string(),
    }
}

fn write_private_json(path: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&tmp)?;
    file.write_all(data)?;
    file.sync_all()?;
    std::fs::rename(&tmp, path)?;
    let _ = enforce_private_file_permissions(path);
    Ok(())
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
        let state_path = db_path.with_file_name("browser-ext-state.json");
        Self::open_at(state_path)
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
            "summarize" | "explain" | "translate" | "send_to_chat" => op.trim().to_ascii_lowercase(),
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
        clients.sort_by(|a, b| b.connected.cmp(&a.connected).then_with(|| b.last_seen_at.cmp(&a.last_seen_at)));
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

        // Check rate limiter before verifying code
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

        // Clear rate limiter on success and rotate code so it cannot be replayed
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
            let _ = p.tx.send(json!({
                "ok": false,
                "error": error,
                "message": message,
            }));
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
                let encoded = prepare_upload_files(&paths).map_err(DispatchError::PolicyDenied)?;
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
                let (id, c) = live.iter().next().expect("checked non-empty");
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
            .insert(job_id.clone(), PendingJob { client_id: client_id.clone(), tx });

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

/// Validates returned URLs against policy AFTER execution (blocks redirects into
/// disallowed schemes/hosts) and redacts non-HTTP or policy-blocked tab entries.
pub fn enforce_post_exec_policy(
    action: &str,
    mut raw_result: Value,
    policy: &BrowserExtPolicy,
) -> Value {
    if action == "tabs" {
        if let Some(tabs) = raw_result.get_mut("tabs").and_then(|v| v.as_array_mut()) {
            for tab in tabs.iter_mut() {
                let url_opt = tab.get("url").and_then(|v| v.as_str()).map(str::to_string);
                let allowed = match url_opt.as_deref() {
                    Some(u) if !u.trim().is_empty() => {
                        validate_action_and_url("tabs", Some(u), policy).is_ok()
                    }
                    _ => false,
                };
                if !allowed {
                    let id = tab.get("id").cloned().unwrap_or(Value::Null);
                    let window_id = tab.get("windowId").cloned().unwrap_or(Value::Null);
                    let active = tab.get("active").cloned().unwrap_or(Value::Bool(false));
                    let owner = tab
                        .get("owner")
                        .cloned()
                        .unwrap_or_else(|| Value::String("user".to_string()));
                    *tab = json!({
                        "id": id,
                        "windowId": window_id,
                        "active": active,
                        "owner": owner,
                        "redacted": true,
                    });
                }
            }
        }
        return sanitize_job_result(action, raw_result);
    }

    if raw_result.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        if let Some(final_url) = raw_result
            .get("url")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            if let Err(reason) = validate_action_and_url(action, Some(final_url), policy) {
                return json!({
                    "ok": false,
                    "error": "REDIRECT_BLOCKED",
                    "message": format!("Destination URL is blocked by MateOne domain/scheme policy ({reason})."),
                });
            }
        }
    }

    sanitize_job_result(action, raw_result)
}

fn infer_mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        Some("txt") | Some("log") | Some("md") => "text/plain",
        Some("csv") => "text/csv",
        Some("json") => "application/json",
        Some("html") | Some("htm") => "text/html",
        Some("zip") => "application/zip",
        Some("mp4") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("mp3") => "audio/mpeg",
        Some("doc") => "application/msword",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("xls") => "application/vnd.ms-excel",
        Some("xlsx") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Some("ppt") => "application/vnd.ms-powerpoint",
        Some("pptx") => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

fn is_sensitive_upload_path(path: &Path) -> bool {
    let lower = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let blocked_segments = [
        "/.ssh/",
        "/.aws/",
        "/.gnupg/",
        "/.kube/",
        "/etc/shadow",
        "/etc/passwd",
        "/etc/sudoers",
    ];
    if blocked_segments.iter().any(|seg| lower.contains(seg)) {
        return true;
    }

    let blocked_names = [
        "id_rsa",
        "id_dsa",
        "id_ecdsa",
        "id_ed25519",
        "authorized_keys",
        "known_hosts",
        ".env",
        ".npmrc",
        ".netrc",
        ".git-credentials",
        "credentials",
        "browser-ext-state.json",
        "ssh-secrets.vault.json",
        ".ssh-vault.key",
    ];
    if blocked_names.contains(&name.as_str()) {
        return true;
    }
    if name.starts_with(".env.") && name != ".env.example" {
        return true;
    }
    if name.ends_with(".pem") || name.ends_with(".p12") || name.ends_with(".pfx") || name.ends_with(".key") {
        return true;
    }
    false
}

/// Validates host files for browser upload, blocks sensitive credential paths, enforces size limits,
/// and base64-encodes file contents so the browser extension never receives host filesystem paths.
pub fn prepare_upload_files(paths: &[String]) -> Result<Vec<Value>, String> {
    if paths.is_empty() {
        return Err("UPLOAD_INVALID: Provide at least one file path.".to_string());
    }
    if paths.len() > MAX_UPLOAD_FILES {
        return Err(format!(
            "UPLOAD_INVALID: At most {MAX_UPLOAD_FILES} files may be uploaded per call."
        ));
    }
    let mut total_bytes: u64 = 0;
    let mut out = Vec::with_capacity(paths.len());

    for raw in paths {
        let p = Path::new(raw.trim());
        if !p.is_absolute() {
            return Err(format!(
                "UPLOAD_INVALID: Upload path must be absolute: '{}'.",
                raw.trim()
            ));
        }
        if is_sensitive_upload_path(p) {
            return Err(format!(
                "UPLOAD_BLOCKED: Refusing to upload sensitive file path '{}'.",
                p.display()
            ));
        }
        let canonical = std::fs::canonicalize(p)
            .map_err(|e| format!("UPLOAD_NOT_FOUND: Cannot access '{}': {e}", p.display()))?;
        if is_sensitive_upload_path(&canonical) {
            return Err(format!(
                "UPLOAD_BLOCKED: Symlink resolves to sensitive file path '{}'.",
                canonical.display()
            ));
        }
        let meta = std::fs::metadata(&canonical)
            .map_err(|e| format!("UPLOAD_NOT_FOUND: Cannot stat '{}': {e}", canonical.display()))?;
        if !meta.is_file() {
            return Err(format!(
                "UPLOAD_INVALID: '{}' is not a regular file.",
                canonical.display()
            ));
        }
        let size = meta.len();
        if size > MAX_UPLOAD_FILE_BYTES {
            return Err(format!(
                "UPLOAD_TOO_LARGE: File '{}' exceeds 20 MiB limit.",
                canonical.display()
            ));
        }
        total_bytes = total_bytes.saturating_add(size);
        if total_bytes > MAX_UPLOAD_BATCH_BYTES {
            return Err("UPLOAD_TOO_LARGE: Combined upload batch exceeds 30 MiB limit.".to_string());
        }
        let bytes = std::fs::read(&canonical)
            .map_err(|e| format!("UPLOAD_READ_FAILED: Cannot read '{}': {e}", canonical.display()))?;
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("upload.bin")
            .to_string();
        out.push(json!({
            "name": name,
            "mimeType": infer_mime_type(&canonical),
            "size": bytes.len(),
            "data": B64.encode(bytes),
        }));
    }

    Ok(out)
}

pub fn make_browser_ext_manager_for_test() -> (Arc<BrowserExtManager>, PathBuf) {
    let dir = std::env::temp_dir().join(format!("mateone-bext-test-{}", Uuid::new_v4().simple()));
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("browser-ext-state.json");
    (Arc::new(BrowserExtManager::open_at(path)), dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_EXT_ID: &str = "abcdefghijklmnopabcdefghijklmnop";

    #[test]
    fn validates_extension_origin_strictly() {
        let valid = format!("chrome-extension://{SAMPLE_EXT_ID}");
        assert!(is_valid_extension_origin(&valid));
        assert!(!is_valid_extension_origin("https://evil.example.com"));
        assert!(!is_valid_extension_origin("chrome-extension://short"));
        assert!(!is_valid_extension_origin("chrome-extension://ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP"));
        assert!(!is_valid_extension_origin("chrome-extension://abcdefghijklmnopabcdefghijklmnop/"));
        assert!(!is_valid_extension_origin("chrome-extension://qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq"));
    }

    #[test]
    fn enforces_url_scheme_credentials_and_domain_policy() {
        let policy = BrowserExtPolicy {
            read_block: vec!["bank.internal".to_string()],
            interact_allow: vec!["*".to_string()],
            interact_block: vec!["=admin.example.com".to_string(), "pay.example.com".to_string()],
        };

        assert!(validate_action_and_url("open", Some("https://github.com/mateaix"), &policy).is_ok());
        assert!(validate_action_and_url("tabs", None, &policy).is_ok());

        for bad in [
            "chrome://extensions",
            "edge://settings",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<script>",
            "https://user:pass@example.com/login",
            "chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html",
        ] {
            assert!(
                validate_action_and_url("open", Some(bad), &policy).is_err(),
                "expected URL to be rejected: {bad}"
            );
        }

        assert!(validate_action_and_url("snapshot", Some("https://sub.bank.internal/x"), &policy).is_err());
        assert!(validate_action_and_url("click", Some("https://admin.example.com/users"), &policy).is_err());
        assert!(validate_action_and_url("click", Some("https://sub.admin.example.com/ok"), &policy).is_ok());
        assert!(validate_action_and_url("type", Some("https://checkout.pay.example.com"), &policy).is_err());
    }

    #[test]
    fn redacts_sensitive_url_params_and_truncates_results() {
        let redacted = redact_sensitive_url(
            "https://app.example.com/callback?code=abc123&page=2&token=secret#access_token=xyz",
        );
        assert_eq!(
            redacted,
            "https://app.example.com/callback?code=[REDACTED]&page=2&token=[REDACTED]#access_token=[REDACTED]"
        );

        let long_text = "a".repeat(MAX_TEXT_RESULT_CHARS + 500);
        let sanitized = sanitize_job_result(
            "snapshot",
            json!({
                "ok": true,
                "url": "https://example.com?api_key=supersecret",
                "text": long_text,
                "tabs": [{ "id": 1, "url": "https://example.com?password=123" }]
            }),
        );
        assert_eq!(sanitized["untrustedContent"], true);
        assert_eq!(sanitized["truncated"], true);
        assert_eq!(sanitized["text"].as_str().unwrap().chars().count(), MAX_TEXT_RESULT_CHARS);
        assert_eq!(sanitized["url"], "https://example.com?api_key=[REDACTED]");
        assert_eq!(sanitized["tabs"][0]["url"], "https://example.com?password=[REDACTED]");
    }

    #[tokio::test]
    async fn pairing_rate_limits_hashes_tokens_and_verifies_origin() {
        let (mgr, dir) = make_browser_ext_manager_for_test();
        let origin = format!("chrome-extension://{SAMPLE_EXT_ID}");
        let code_view = mgr.ensure_pair_code().await;

        let paired = mgr
            .pair_client(&code_view.code, SAMPLE_EXT_ID, &origin, "chrome", "0.3.1", Some("Work"), None)
            .await
            .expect("valid pair");
        assert!(paired.ok);

        // Plaintext token must not appear on disk
        let raw_disk = std::fs::read_to_string(dir.join("browser-ext-state.json")).unwrap();
        assert!(!raw_disk.contains(&paired.session_token));

        // Replaying old code fails (rotated on success)
        assert!(matches!(
            mgr.pair_client(&code_view.code, SAMPLE_EXT_ID, &origin, "chrome", "0.3.1", None, None)
                .await,
            Err(PairError::InvalidCode)
        ));

        // WS auth validates hash + origin
        assert!(mgr.authenticate_ws(&paired.client_id, &paired.session_token, Some(&origin)).await.is_ok());
        assert!(mgr.authenticate_ws(&paired.client_id, "wrong-token", Some(&origin)).await.is_err());
        assert!(mgr
            .authenticate_ws(
                &paired.client_id,
                &paired.session_token,
                Some("chrome-extension://pppppppppppppppppppppppppppppppp")
            )
            .await
            .is_err());

        // Trigger rate limiting after 8 failures (1 failure already recorded above)
        for _ in 0..7 {
            let _ = mgr
                .pair_client("000000", SAMPLE_EXT_ID, &origin, "chrome", "0.3.1", None, None)
                .await;
        }
        assert!(matches!(
            mgr.pair_client("000000", SAMPLE_EXT_ID, &origin, "chrome", "0.3.1", None, None)
                .await,
            Err(PairError::RateLimited)
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn dispatch_roundtrip_and_pause_kill_switch() {
        let (mgr, dir) = make_browser_ext_manager_for_test();
        let origin = format!("chrome-extension://{SAMPLE_EXT_ID}");
        let code = mgr.ensure_pair_code().await.code;
        let paired = mgr
            .pair_client(&code, SAMPLE_EXT_ID, &origin, "edge", "0.3.1", None, None)
            .await
            .unwrap();

        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let (shutdown_tx, _shutdown_rx) = oneshot::channel();
        mgr.register_live_conn(
            paired.client_id.clone(),
            LiveExtensionConn {
                conn_id: "c1".to_string(),
                sender: tx,
                shutdown_tx: Some(shutdown_tx),
                boot_id: Some("b1".to_string()),
                version: "0.3.1".to_string(),
                browser: "edge".to_string(),
                profile_label: paired.profile_label.clone(),
                paused: false,
                agent_tab_count: 1,
                last_seen: Instant::now(),
                last_seen_at: Utc::now(),
            },
        )
        .await;

        let mgr_responder = Arc::clone(&mgr);
        let responder = tokio::spawn(async move {
            let raw = rx.recv().await.expect("receive job");
            let msg: Value = serde_json::from_str(&raw).unwrap();
            let job_id = msg["id"].as_str().unwrap().to_string();
            mgr_responder
                .resolve_job_result(
                    &job_id,
                    json!({ "ok": true, "tabs": [{ "id": 7, "title": "Docs", "url": "https://docs.example.com?token=secret" }] }),
                )
                .await;
        });

        let result = mgr
            .dispatch_action(None, "tabs", json!({}), 5_000)
            .await
            .expect("dispatch ok");
        responder.await.unwrap();
        assert_eq!(result["ok"], true);
        assert_eq!(result["tabs"][0]["url"], "https://docs.example.com?token=[REDACTED]");

        // Pause blocks interact actions immediately while allowing reads
        mgr.update_live_state(&paired.client_id, "c1", None, None, None, None, Some(true), None)
            .await;
        assert!(matches!(
            mgr.dispatch_action(None, "click", json!({ "selector": "button" }), 5_000)
                .await,
            Err(DispatchError::Paused(_))
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_redirect_blocked_and_redacts_disallowed_tabs() {
        let policy = BrowserExtPolicy {
            read_block: vec!["secret.internal".to_string()],
            interact_allow: vec!["*".to_string()],
            interact_block: vec!["admin.example.com".to_string()],
        };

        let blocked = enforce_post_exec_policy(
            "snapshot",
            json!({
                "ok": true,
                "url": "https://secret.internal/vault",
                "text": "TOP SECRET"
            }),
            &policy,
        );
        assert_eq!(blocked["ok"], false);
        assert_eq!(blocked["error"], "REDIRECT_BLOCKED");
        assert!(blocked.get("text").is_none());

        let chrome_blocked = enforce_post_exec_policy(
            "open",
            json!({ "ok": true, "url": "chrome://settings/passwords" }),
            &policy,
        );
        assert_eq!(chrome_blocked["error"], "REDIRECT_BLOCKED");

        let tabs = enforce_post_exec_policy(
            "tabs",
            json!({
                "ok": true,
                "tabs": [
                    { "id": 1, "windowId": 10, "active": true, "owner": "user", "title": "Passwords", "url": "chrome://settings" },
                    { "id": 2, "windowId": 10, "active": false, "owner": "user", "title": "Secret", "url": "https://sub.secret.internal/app" },
                    { "id": 3, "windowId": 11, "active": false, "owner": "mateone", "title": "Docs", "url": "https://docs.example.com?token=abc" }
                ]
            }),
            &policy,
        );
        assert_eq!(tabs["tabs"][0]["redacted"], true);
        assert!(tabs["tabs"][0].get("url").is_none());
        assert!(tabs["tabs"][0].get("title").is_none());
        assert_eq!(tabs["tabs"][1]["redacted"], true);
        assert!(tabs["tabs"][1].get("url").is_none());
        assert_eq!(tabs["tabs"][2]["url"], "https://docs.example.com?token=[REDACTED]");
    }

    #[test]
    fn upload_guard_blocks_sensitive_files_and_encodes_safe_files() {
        let dir = std::env::temp_dir().join(format!("mateone-upload-test-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(dir.join(".ssh")).unwrap();
        let safe_file = dir.join("report.txt");
        let env_file = dir.join(".env");
        let env_prod = dir.join(".env.production");
        let key_file = dir.join(".ssh/id_ed25519");
        std::fs::write(&safe_file, b"hello upload").unwrap();
        std::fs::write(&env_file, b"SECRET=1").unwrap();
        std::fs::write(&env_prod, b"SECRET=2").unwrap();
        std::fs::write(&key_file, b"PRIVATE KEY").unwrap();

        let ok = prepare_upload_files(&[safe_file.to_string_lossy().to_string()]).expect("safe ok");
        assert_eq!(ok.len(), 1);
        assert_eq!(ok[0]["name"], "report.txt");
        assert_eq!(ok[0]["mimeType"], "text/plain");
        assert_eq!(ok[0]["data"], B64.encode(b"hello upload"));

        for blocked in [&env_file, &env_prod, &key_file] {
            let err = prepare_upload_files(&[blocked.to_string_lossy().to_string()]).unwrap_err();
            assert!(err.starts_with("UPLOAD_BLOCKED"), "expected blocked for {blocked:?}, got {err}");
        }
        assert!(prepare_upload_files(&["relative.txt".to_string()]).is_err());

        // Also confirm observability sanitization caps + redacts URLs
        let many: Vec<Value> = (0..250)
            .map(|i| json!({ "url": format!("https://api.example.com/{i}?token=sec{i}"), "status": 200 }))
            .collect();
        let san = sanitize_job_result("requests", json!({ "ok": true, "requests": many }));
        assert_eq!(san["untrustedContent"], true);
        assert_eq!(san["truncated"], true);
        assert_eq!(san["requests"].as_array().unwrap().len(), 200);
        assert_eq!(san["requests"][0]["url"], "https://api.example.com/0?token=[REDACTED]");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn clip_ring_buffer_redacts_url_and_caps_at_thirty() {
        let (mgr, dir) = make_browser_ext_manager_for_test();
        assert!(mgr
            .add_clip("c1", "summarize", "file:///etc/passwd", "Bad", "", "")
            .await
            .is_err());

        for i in 0..35 {
            let clip = mgr
                .add_clip(
                    "c1",
                    "summarize",
                    &format!("https://example.com/p/{i}?token=sec{i}"),
                    &format!("Page {i}"),
                    "hello",
                    "body",
                )
                .await
                .unwrap();
            assert!(clip.url.contains("token=[REDACTED]"));
        }
        let all = mgr.list_clips().await;
        assert_eq!(all.len(), MAX_CLIPS);
        assert_eq!(all[0].title, "Page 34");
        assert!(mgr.delete_clip(&all[0].id).await);
        assert_eq!(mgr.list_clips().await.len(), MAX_CLIPS - 1);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
