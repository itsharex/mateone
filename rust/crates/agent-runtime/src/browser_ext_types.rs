//! Shared DTOs, error types, and crypto/persistence helpers for `browser_ext`.

use std::path::Path;
use std::time::Instant;

use chrono::{DateTime, Utc};
use mateone_ops_platform::shell::enforce_private_file_permissions;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

use crate::browser_policy::{BrowserAutomationTarget, BrowserExtConfig, BrowserExtPolicy};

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
pub struct PersistedState {
    pub config: BrowserExtConfig,
    pub paired_clients: Vec<PairedBrowserClient>,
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

pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn generate_pair_code() -> String {
    let b = Uuid::new_v4().into_bytes();
    let raw = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
    format!("{:06}", raw % 1_000_000)
}

pub fn generate_session_token() -> String {
    let a = Uuid::new_v4().into_bytes();
    let b = Uuid::new_v4().into_bytes();
    let mut combined = [0u8; 32];
    combined[..16].copy_from_slice(&a);
    combined[16..].copy_from_slice(&b);
    hex::encode(combined)
}

pub fn normalize_browser_family(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "edge" | "msedge" | "edg" => "edge".to_string(),
        "chromium" => "chromium".to_string(),
        _ => "chrome".to_string(),
    }
}

pub fn write_private_json(path: &Path, data: &[u8]) -> std::io::Result<()> {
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
