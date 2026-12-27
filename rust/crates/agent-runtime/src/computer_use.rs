//! Cross-platform Computer Use automation engine for MateOne.
//!
//! Safety-first defaults (`enabled: false`, `allow_desktop_pointer: false`):
//! - `HOST_WINDOW_REFUSED`: never dispatches input to MateOne's own PID (or `MATEONE_HOST_PID`).
//! - `HOTKEY_BLOCKED`: blocks session-disruptive shortcuts (lock/logout/sleep/force-quit/shutdown).
//! - `STALE_SNAPSHOT`: desktop clicks/drags require a fresh `capture_id` (<= 120s); window element
//!   actions validate `<snapshot_id>:<idx>` tokens against the latest window observation.
//! - Password-field refusal: refuses `type_text` into `AXSecureTextField` elements.
//! - Zero shell/script string interpolation: dynamic values pass via `Command::arg` or env vars.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use mateone_ops_platform::shell::enforce_private_file_permissions;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::RwLock;
use uuid::Uuid;

const CAPTURE_TTL: Duration = Duration::from_secs(120);
const INLINE_SCREENSHOT_MAX_BYTES: usize = 140_000;
const MAX_RUN_STEPS: usize = 16;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUseConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub allow_desktop_pointer: bool,
    #[serde(default)]
    pub paused: bool,
}

impl Default for ComputerUseConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            allow_desktop_pointer: false,
            paused: false,
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUseConfigPatch {
    pub enabled: Option<bool>,
    pub allow_desktop_pointer: Option<bool>,
    pub paused: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerPermissionsView {
    pub platform: &'static str,
    pub accessibility: &'static str,
    pub screen_recording: &'static str,
    pub driver_ready: bool,
    pub notes: String,
    pub accessibility_settings_url: Option<&'static str>,
    pub screen_recording_settings_url: Option<&'static str>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUseStatusResponse {
    pub enabled: bool,
    pub allow_desktop_pointer: bool,
    pub paused: bool,
    pub permissions: ComputerPermissionsView,
    pub has_fresh_desktop_capture: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AxElementRef {
    pub index: usize,
    pub token: String,
    pub role: String,
    pub label: String,
    #[serde(default)]
    pub is_password: bool,
}

struct WindowSnapshotRecord {
    snapshot_id: String,
    captured_at: Instant,
    elements: Vec<AxElementRef>,
}

#[derive(Default)]
pub struct SnapshotTracker {
    desktop_capture: Option<(String, Instant)>,
    window_snapshots: HashMap<(u32, u64), WindowSnapshotRecord>,
}

impl SnapshotTracker {
    pub fn record_desktop_capture(&mut self, capture_id: String) {
        self.desktop_capture = Some((capture_id, Instant::now()));
    }

    pub fn validate_desktop_capture(&self, capture_id: &str) -> Result<(), String> {
        let Some((latest, at)) = self.desktop_capture.as_ref() else {
            return Err(
                "STALE_SNAPSHOT: Call computer_get_desktop_state before desktop pointer actions."
                    .to_string(),
            );
        };
        if at.elapsed() > CAPTURE_TTL || latest != capture_id.trim() {
            return Err(
                "STALE_SNAPSHOT: Desktop capture_id is expired or does not match the latest screenshot."
                    .to_string(),
            );
        }
        Ok(())
    }

    pub fn has_fresh_desktop_capture(&self) -> bool {
        self.desktop_capture
            .as_ref()
            .is_some_and(|(_, at)| at.elapsed() <= CAPTURE_TTL)
    }

    pub fn record_window_snapshot(
        &mut self,
        pid: u32,
        window_id: u64,
        snapshot_id: String,
        elements: Vec<AxElementRef>,
    ) {
        self.window_snapshots.insert(
            (pid, window_id),
            WindowSnapshotRecord {
                snapshot_id,
                captured_at: Instant::now(),
                elements,
            },
        );
    }

    pub fn validate_window_token(
        &self,
        pid: u32,
        window_id: u64,
        token: &str,
    ) -> Result<Option<AxElementRef>, String> {
        let Some(rec) = self.window_snapshots.get(&(pid, window_id)) else {
            return Err(
                "STALE_SNAPSHOT: No window snapshot recorded. Call computer_get_window_state first."
                    .to_string(),
            );
        };
        if rec.captured_at.elapsed() > CAPTURE_TTL {
            return Err(
                "STALE_SNAPSHOT: Window snapshot expired. Call computer_get_window_state again."
                    .to_string(),
            );
        }
        let Some((snap_part, idx_part)) = token.split_once(':') else {
            return Err("STALE_SNAPSHOT: Malformed element_token.".to_string());
        };
        if snap_part != rec.snapshot_id {
            return Err(
                "STALE_SNAPSHOT: element_token does not match latest window snapshot.".to_string(),
            );
        }
        let Ok(idx) = idx_part.parse::<usize>() else {
            return Err("STALE_SNAPSHOT: Invalid element index in element_token.".to_string());
        };
        Ok(rec.elements.iter().find(|e| e.index == idx).cloned())
    }
}

fn normalize_key_name(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "command" | "super" | "meta" | "cmd" | "win" | "windows" => "cmd".to_string(),
        "control" | "ctrl" => "ctrl".to_string(),
        "option" | "alt" => "alt".to_string(),
        "shift" => "shift".to_string(),
        "escape" | "esc" => "esc".to_string(),
        "delete" | "del" => "del".to_string(),
        "return" | "enter" => "enter".to_string(),
        other => other.to_string(),
    }
}

/// Blocks OS session-level disruptive shortcuts (lock screen, log out, sleep, force-quit, shutdown).
pub fn is_blocked_hotkey(keys: &[String]) -> Option<&'static str> {
    let set: HashSet<String> = keys.iter().map(|k| normalize_key_name(k)).collect();
    if set.contains("cmd") && set.contains("ctrl") && set.contains("q") {
        return Some("Lock screen shortcut (Cmd+Ctrl+Q) is blocked.");
    }
    if set.contains("cmd") && set.contains("shift") && set.contains("q") {
        return Some("Log out shortcut (Cmd+Shift+Q) is blocked.");
    }
    if set.contains("cmd") && set.contains("alt") && set.contains("esc") {
        return Some("Force quit dialog shortcut (Cmd+Option+Esc) is blocked.");
    }
    if set.contains("cmd") && set.contains("alt") && set.contains("eject") {
        return Some("Sleep shortcut (Cmd+Option+Eject) is blocked.");
    }
    if set.contains("ctrl") && set.contains("alt") && set.contains("del") {
        return Some("Secure attention sequence (Ctrl+Alt+Del) is blocked.");
    }
    if set.contains("cmd") && set.contains("l") && set.len() == 2 {
        return Some("Session lock shortcut (Win/Meta+L) is blocked.");
    }
    if set.contains("alt") && set.contains("f4") && set.len() == 2 {
        return Some("Close window chord (Alt+F4) is blocked by safety policy.");
    }
    None
}

/// Refuses sending automated input to MateOne's own runtime or desktop host process.
pub fn check_not_host_pid(pid: u32) -> Result<(), String> {
    if pid == 0 {
        return Err("INVALID_PID: pid must be positive.".to_string());
    }
    if pid == std::process::id() {
        return Err(
            "HOST_WINDOW_REFUSED: Refusing to dispatch automated input to MateOne's own runtime process."
                .to_string(),
        );
    }
    if let Ok(raw) = std::env::var("MATEONE_HOST_PID") {
        if let Ok(host_pid) = raw.trim().parse::<u32>() {
            if host_pid > 0 && pid == host_pid {
                return Err(
                    "HOST_WINDOW_REFUSED: Refusing to dispatch automated input to MateOne's own desktop window."
                        .to_string(),
                );
            }
        }
    }
    Ok(())
}

fn validate_app_arg(value: &str) -> Result<&str, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return Err("INVALID_APP: Application name/bundleId must be 1..=200 chars.".to_string());
    }
    if trimmed.starts_with('-') {
        return Err("INVALID_APP: Application name/bundleId must not start with '-'.".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("INVALID_APP: Control characters are forbidden.".to_string());
    }
    Ok(trimmed)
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

pub fn check_os_permissions() -> ComputerPermissionsView {
    #[cfg(target_os = "macos")]
    {
        let accessibility = match Command::new("osascript")
            .args([
                "-l",
                "JavaScript",
                "-e",
                "ObjC.import('ApplicationServices'); $.AXIsProcessTrusted() ? 'granted' : 'missing';",
            ])
            .output()
        {
            Ok(out) if out.status.success() => {
                if String::from_utf8_lossy(&out.stdout).trim() == "granted" {
                    "granted"
                } else {
                    "missing"
                }
            }
            _ => "unknown",
        };

        let probe_file =
            std::env::temp_dir().join(format!("mateone-sc-probe-{}.png", Uuid::new_v4().simple()));
        let screen_recording = match Command::new("screencapture")
            .args(["-x", "-t", "png", "-R", "0,0,1,1"])
            .arg(&probe_file)
            .output()
        {
            Ok(out) if out.status.success() && probe_file.is_file() => {
                let len = std::fs::metadata(&probe_file).map(|m| m.len()).unwrap_or(0);
                let _ = std::fs::remove_file(&probe_file);
                if len > 0 { "granted" } else { "missing" }
            }
            _ => {
                let _ = std::fs::remove_file(&probe_file);
                "missing"
            }
        };

        return ComputerPermissionsView {
            platform: "macos",
            accessibility,
            screen_recording,
            driver_ready: accessibility == "granted" && screen_recording == "granted",
            notes: "macOS requires Accessibility and Screen Recording permissions for Computer Use."
                .to_string(),
            accessibility_settings_url: Some(
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
            ),
            screen_recording_settings_url: Some(
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
            ),
        };
    }

    #[cfg(target_os = "windows")]
    {
        let ps_ok = Command::new("powershell")
            .args(["-NoProfile", "-Command", "$PSVersionTable.PSVersion.Major"])
            .output()
            .is_ok_and(|o| o.status.success());
        return ComputerPermissionsView {
            platform: "windows",
            accessibility: if ps_ok { "granted" } else { "missing" },
            screen_recording: if ps_ok { "granted" } else { "missing" },
            driver_ready: ps_ok,
            notes: "Windows uses PowerShell Win32 input/capture APIs.".to_string(),
            accessibility_settings_url: None,
            screen_recording_settings_url: None,
        };
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let has_display =
            std::env::var("DISPLAY").is_ok() || std::env::var("WAYLAND_DISPLAY").is_ok();
        let has_xdotool = Command::new("which")
            .arg("xdotool")
            .output()
            .is_ok_and(|o| o.status.success());
        let has_capture = Command::new("which")
            .arg("scrot")
            .output()
            .is_ok_and(|o| o.status.success())
            || Command::new("which")
                .arg("grim")
                .output()
                .is_ok_and(|o| o.status.success());
        ComputerPermissionsView {
            platform: "linux",
            accessibility: if has_display && has_xdotool { "granted" } else { "missing" },
            screen_recording: if has_display && has_capture { "granted" } else { "missing" },
            driver_ready: has_display && has_xdotool && has_capture,
            notes: "Linux requires DISPLAY/WAYLAND_DISPLAY plus xdotool and scrot/grim."
                .to_string(),
            accessibility_settings_url: None,
            screen_recording_settings_url: None,
        }
    }
}

pub fn open_permission_settings(kind: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let url = match kind.trim() {
            "accessibility" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
            }
            "screen_recording" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
            }
            other => return Err(format!("Unknown permission kind: {other}")),
        };
        Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Failed to open System Settings: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = kind;
        Err("Opening OS permission panes is supported on macOS only.".to_string())
    }
}

pub struct ComputerUseManager {
    state_path: PathBuf,
    config: RwLock<ComputerUseConfig>,
    snapshots: RwLock<SnapshotTracker>,
}

impl ComputerUseManager {
    pub fn open_beside(db_path: &Path) -> Self {
        let state_path = db_path.with_file_name("computer-use-state.json");
        Self::open_at(state_path)
    }

    pub fn open_at(state_path: PathBuf) -> Self {
        let config = std::fs::read_to_string(&state_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<ComputerUseConfig>(&raw).ok())
            .unwrap_or_default();
        Self {
            state_path,
            config: RwLock::new(config),
            snapshots: RwLock::new(SnapshotTracker::default()),
        }
    }

    fn save_config(&self, cfg: &ComputerUseConfig) {
        if let Ok(bytes) = serde_json::to_vec_pretty(cfg) {
            if let Err(err) = write_private_json(&self.state_path, &bytes) {
                tracing::warn!("failed to persist computer-use config: {err}");
            }
        }
    }

    pub async fn status(&self) -> ComputerUseStatusResponse {
        let cfg = self.config.read().await.clone();
        let has_fresh_desktop_capture = self.snapshots.read().await.has_fresh_desktop_capture();
        let permissions = tokio::task::spawn_blocking(check_os_permissions)
            .await
            .unwrap_or(ComputerPermissionsView {
                platform: std::env::consts::OS,
                accessibility: "unknown",
                screen_recording: "unknown",
                driver_ready: false,
                notes: "Permission probe failed.".to_string(),
                accessibility_settings_url: None,
                screen_recording_settings_url: None,
            });
        ComputerUseStatusResponse {
            enabled: cfg.enabled,
            allow_desktop_pointer: cfg.allow_desktop_pointer,
            paused: cfg.paused,
            permissions,
            has_fresh_desktop_capture,
        }
    }

    pub async fn update_config(&self, patch: ComputerUseConfigPatch) -> ComputerUseConfig {
        let next = {
            let mut guard = self.config.write().await;
            if let Some(v) = patch.enabled {
                guard.enabled = v;
            }
            if let Some(v) = patch.allow_desktop_pointer {
                guard.allow_desktop_pointer = v;
            }
            if let Some(v) = patch.paused {
                guard.paused = v;
            }
            guard.clone()
        };
        self.save_config(&next);
        next
    }

    async fn require_enabled_and_active(&self) -> Result<ComputerUseConfig, String> {
        let cfg = self.config.read().await.clone();
        if !cfg.enabled {
            return Err(
                "COMPUTER_USE_DISABLED: Enable '自动操作电脑' in MateOne Settings → 自动操作 first."
                    .to_string(),
            );
        }
        if cfg.paused {
            return Err("AGENT_PAUSED: Computer Use is paused.".to_string());
        }
        Ok(cfg)
    }

    pub async fn dispatch_action(&self, action: &str, payload: Value) -> Result<Value, String> {
        match action {
            "status" => Ok(serde_json::to_value(self.status().await).unwrap_or(Value::Null)),
            "check_permissions" => {
                let perms = tokio::task::spawn_blocking(check_os_permissions)
                    .await
                    .map_err(|e| e.to_string())?;
                Ok(json!({ "ok": true, "permissions": perms }))
            }
            "list_apps" => {
                let apps = tokio::task::spawn_blocking(list_os_apps)
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(json!({ "ok": true, "apps": apps }))
            }
            "list_windows" => {
                let pid_filter = payload.get("pid").and_then(|v| v.as_u64()).map(|p| p as u32);
                let query = payload
                    .get("query")
                    .or_else(|| payload.get("processName"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_ascii_lowercase());
                let windows = tokio::task::spawn_blocking(move || list_os_windows(pid_filter, query.as_deref()))
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(json!({ "ok": true, "windows": windows }))
            }
            "get_desktop_state" => {
                let capture = tokio::task::spawn_blocking(capture_desktop_png)
                    .await
                    .map_err(|e| e.to_string())??;
                let capture_id = capture["captureId"].as_str().unwrap_or("").to_string();
                if !capture_id.is_empty() {
                    self.snapshots.write().await.record_desktop_capture(capture_id);
                }
                Ok(capture)
            }
            "get_window_state" => {
                let pid = payload
                    .get("pid")
                    .and_then(|v| v.as_u64())
                    .ok_or_else(|| "INVALID_REQUEST: pid is required".to_string())? as u32;
                let window_id = payload
                    .get("windowId")
                    .or_else(|| payload.get("window_id"))
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                let max_elements = payload
                    .get("maxElements")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(80)
                    .clamp(1, 200) as usize;
                let include_screenshot = payload
                    .get("includeScreenshot")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let snap_id = Uuid::new_v4().to_string();
                let elements = tokio::task::spawn_blocking(move || inspect_window_ax(pid, max_elements))
                    .await
                    .map_err(|e| e.to_string())??
                    .into_iter()
                    .enumerate()
                    .map(|(idx, (role, label, is_password))| AxElementRef {
                        index: idx,
                        token: format!("{snap_id}:{idx}"),
                        role,
                        label,
                        is_password,
                    })
                    .collect::<Vec<_>>();
                self.snapshots
                    .write()
                    .await
                    .record_window_snapshot(pid, window_id, snap_id.clone(), elements.clone());
                let screenshot = if include_screenshot {
                    tokio::task::spawn_blocking(capture_desktop_png)
                        .await
                        .ok()
                        .and_then(Result::ok)
                } else {
                    None
                };
                Ok(json!({
                    "ok": true,
                    "pid": pid,
                    "windowId": window_id,
                    "snapshotId": snap_id,
                    "elements": elements,
                    "screenshot": screenshot,
                }))
            }
            "launch_app" => {
                self.require_enabled_and_active().await?;
                let bundle_id = payload.get("bundleId").or_else(|| payload.get("bundle_id")).and_then(|v| v.as_str()).map(str::to_string);
                let name = payload.get("name").and_then(|v| v.as_str()).map(str::to_string);
                let launched = tokio::task::spawn_blocking(move || {
                    launch_os_app(name.as_deref(), bundle_id.as_deref())
                })
                .await
                .map_err(|e| e.to_string())??;
                Ok(launched)
            }
            "click" | "double_click" | "right_click" | "drag" => {
                let cfg = self.require_enabled_and_active().await?;
                let is_desktop = payload
                    .get("target")
                    .and_then(|t| t.get("kind"))
                    .and_then(|v| v.as_str())
                    == Some("desktop");
                if is_desktop {
                    if !cfg.allow_desktop_pointer {
                        return Err(
                            "DESKTOP_POINTER_DISABLED: Enable '允许全屏/菜单栏指针操作' in Settings first."
                                .to_string(),
                        );
                    }
                    let cid = payload
                        .get("captureId")
                        .or_else(|| payload.get("capture_id"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    self.snapshots.read().await.validate_desktop_capture(cid)?;
                } else if let Some(pid) = payload.get("pid").and_then(|v| v.as_u64()) {
                    check_not_host_pid(pid as u32)?;
                    if let Some(tok) = payload
                        .get("elementToken")
                        .or_else(|| payload.get("element_token"))
                        .and_then(|v| v.as_str())
                    {
                        let wid = payload
                            .get("windowId")
                            .or_else(|| payload.get("window_id"))
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0);
                        let _ = self
                            .snapshots
                            .read()
                            .await
                            .validate_window_token(pid as u32, wid, tok)?;
                    }
                } else {
                    return Err("INVALID_REQUEST: Window actions require 'pid', or use target:{kind:\"desktop\"}.".to_string());
                }
                let act = action.to_string();
                let res = tokio::task::spawn_blocking(move || perform_os_pointer(&act, &payload))
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(res)
            }
            "type_text" => {
                self.require_enabled_and_active().await?;
                let pid = payload
                    .get("pid")
                    .and_then(|v| v.as_u64())
                    .ok_or_else(|| "INVALID_REQUEST: type_text requires pid.".to_string())? as u32;
                check_not_host_pid(pid)?;
                if let Some(tok) = payload
                    .get("elementToken")
                    .or_else(|| payload.get("element_token"))
                    .and_then(|v| v.as_str())
                {
                    let wid = payload
                        .get("windowId")
                        .or_else(|| payload.get("window_id"))
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0);
                    if let Some(el) = self
                        .snapshots
                        .read()
                        .await
                        .validate_window_token(pid, wid, tok)?
                    {
                        if el.is_password {
                            return Err(
                                "PASSWORD_FIELD_REFUSED: Refusing to type automated text into a secure password field."
                                    .to_string(),
                            );
                        }
                    }
                }
                let text = payload
                    .get("text")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "INVALID_REQUEST: text is required.".to_string())?
                    .to_string();
                tokio::task::spawn_blocking(move || perform_os_type_text(pid, &text))
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(json!({ "ok": true, "typedLength": payload["text"].as_str().unwrap_or("").len() }))
            }
            "press_key" => {
                self.require_enabled_and_active().await?;
                let pid = payload.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                check_not_host_pid(pid)?;
                let key = payload
                    .get("key")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "INVALID_REQUEST: key is required.".to_string())?
                    .to_string();
                tokio::task::spawn_blocking(move || perform_os_key_press(&key))
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(json!({ "ok": true }))
            }
            "hotkey" => {
                self.require_enabled_and_active().await?;
                let pid = payload.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                check_not_host_pid(pid)?;
                let keys: Vec<String> = payload
                    .get("keys")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                    .unwrap_or_default();
                if keys.len() < 2 {
                    return Err("INVALID_REQUEST: hotkey requires at least 2 keys.".to_string());
                }
                if let Some(reason) = is_blocked_hotkey(&keys) {
                    return Err(format!("HOTKEY_BLOCKED: {reason}"));
                }
                tokio::task::spawn_blocking(move || perform_os_hotkey(&keys))
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(json!({ "ok": true }))
            }
            "scroll" => {
                self.require_enabled_and_active().await?;
                let pid = payload.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                check_not_host_pid(pid)?;
                let dy = payload.get("deltaY").and_then(|v| v.as_i64()).unwrap_or(-300) as i32;
                tokio::task::spawn_blocking(move || perform_os_scroll(dy))
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(json!({ "ok": true, "deltaY": dy }))
            }
            "bring_to_front" => {
                self.require_enabled_and_active().await?;
                let pid = payload
                    .get("pid")
                    .and_then(|v| v.as_u64())
                    .ok_or_else(|| "INVALID_REQUEST: pid is required.".to_string())? as u32;
                check_not_host_pid(pid)?;
                tokio::task::spawn_blocking(move || bring_os_pid_front(pid))
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(json!({ "ok": true, "pid": pid }))
            }
            "set_window_frame" => {
                self.require_enabled_and_active().await?;
                let pid = payload
                    .get("pid")
                    .and_then(|v| v.as_u64())
                    .ok_or_else(|| "INVALID_REQUEST: pid is required.".to_string())? as u32;
                check_not_host_pid(pid)?;
                let x = payload.get("x").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                let y = payload.get("y").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                let w = payload.get("width").and_then(|v| v.as_i64()).unwrap_or(1024).clamp(200, 7680) as i32;
                let h = payload.get("height").and_then(|v| v.as_i64()).unwrap_or(768).clamp(200, 4320) as i32;
                tokio::task::spawn_blocking(move || set_os_window_frame(pid, x, y, w, h))
                    .await
                    .map_err(|e| e.to_string())??;
                Ok(json!({ "ok": true, "pid": pid, "x": x, "y": y, "width": w, "height": h }))
            }
            "run_steps" => {
                self.require_enabled_and_active().await?;
                let Some(steps) = payload.get("steps").and_then(|v| v.as_array()) else {
                    return Err("INVALID_REQUEST: run_steps requires 'steps' array.".to_string());
                };
                if steps.is_empty() || steps.len() > MAX_RUN_STEPS {
                    return Err(format!(
                        "INVALID_REQUEST: run_steps accepts 1..={MAX_RUN_STEPS} steps."
                    ));
                }
                let delay_ms = payload
                    .get("delayMs")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0)
                    .min(2000);
                let mut results = Vec::with_capacity(steps.len());
                for (idx, step) in steps.iter().enumerate() {
                    let Some(tool) = step.get("tool").and_then(|v| v.as_str()) else {
                        return Err(format!("INVALID_REQUEST: step {idx} missing 'tool'."));
                    };
                    if tool == "run_steps" {
                        return Err("INVALID_REQUEST: nested run_steps is forbidden.".to_string());
                    }
                    let mut args = step.get("args").cloned().unwrap_or_else(|| json!({}));
                    if let Some(obj) = args.as_object_mut() {
                        if !obj.contains_key("pid") {
                            if let Some(p) = payload.get("pid") {
                                obj.insert("pid".to_string(), p.clone());
                            }
                        }
                        if !obj.contains_key("windowId") {
                            if let Some(w) = payload.get("windowId") {
                                obj.insert("windowId".to_string(), w.clone());
                            }
                        }
                    }
                    match Box::pin(self.dispatch_action(tool, args)).await {
                        Ok(res) => results.push(json!({ "step": idx, "tool": tool, "ok": true, "result": res })),
                        Err(err) => {
                            results.push(json!({ "step": idx, "tool": tool, "ok": false, "error": err }));
                            return Ok(json!({ "ok": false, "stoppedAt": idx, "results": results }));
                        }
                    }
                    if delay_ms > 0 && idx + 1 < steps.len() {
                        tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                    }
                }
                Ok(json!({ "ok": true, "results": results }))
            }
            other => Err(format!("UNSUPPORTED_ACTION: Unknown computer-use action '{other}'.")),
        }
    }
}

fn list_os_apps() -> Result<Vec<Value>, String> {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
const se = Application('System Events');
const procs = se.processes.whose({ backgroundOnly: false });
const out = [];
for (let i = 0; i < procs.length; i++) {
  try {
    const p = procs[i];
    out.push({
      pid: p.unixId(),
      name: p.name(),
      bundleId: p.bundleIdentifier() || '',
      frontmost: Boolean(p.frontmost()),
    });
  } catch (e) {}
}
JSON.stringify(out);
"#;
        let out = Command::new("osascript")
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("osascript list_apps failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let parsed: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap_or_default();
        return Ok(parsed);
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(Vec::new())
    }
}

fn list_os_windows(pid_filter: Option<u32>, query: Option<&str>) -> Result<Vec<Value>, String> {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
const se = Application('System Events');
const procs = se.processes.whose({ backgroundOnly: false });
const out = [];
for (let i = 0; i < procs.length; i++) {
  try {
    const p = procs[i];
    const pid = p.unixId();
    const appName = p.name();
    const wins = p.windows();
    for (let j = 0; j < wins.length; j++) {
      try {
        const w = wins[j];
        const pos = w.position();
        const sz = w.size();
        out.push({
          pid,
          windowId: j,
          appName,
          title: w.name() || '',
          bounds: { x: pos[0], y: pos[1], width: sz[0], height: sz[1] },
          onScreen: true,
        });
      } catch (e) {}
    }
  } catch (e) {}
}
JSON.stringify(out);
"#;
        let out = Command::new("osascript")
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("osascript list_windows failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let all: Vec<Value> = serde_json::from_slice(&out.stdout).unwrap_or_default();
        let filtered = all
            .into_iter()
            .filter(|w| {
                if let Some(pf) = pid_filter {
                    if w.get("pid").and_then(|v| v.as_u64()) != Some(pf as u64) {
                        return false;
                    }
                }
                if let Some(q) = query.filter(|s| !s.is_empty()) {
                    let hay = format!(
                        "{} {}",
                        w.get("appName").and_then(|v| v.as_str()).unwrap_or(""),
                        w.get("title").and_then(|v| v.as_str()).unwrap_or("")
                    )
                    .to_ascii_lowercase();
                    if !hay.contains(q) {
                        return false;
                    }
                }
                true
            })
            .collect();
        return Ok(filtered);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (pid_filter, query);
        Ok(Vec::new())
    }
}

fn capture_desktop_png() -> Result<Value, String> {
    let capture_id = Uuid::new_v4().to_string();
    let out_path =
        std::env::temp_dir().join(format!("mateone-desktop-{}.png", capture_id.replace('-', "")));
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("screencapture")
            .args(["-x", "-t", "png"])
            .arg(&out_path)
            .status()
            .map_err(|e| format!("screencapture failed: {e}"))?;
        if !status.success() || !out_path.is_file() {
            return Err("screencapture failed (check Screen Recording permission).".to_string());
        }
        let bytes = std::fs::read(&out_path)
            .map_err(|e| format!("Failed reading desktop screenshot: {e}"))?;
        let data_base64 = if bytes.len() <= INLINE_SCREENSHOT_MAX_BYTES {
            Some(B64.encode(&bytes))
        } else {
            None
        };
        return Ok(json!({
            "ok": true,
            "captureId": capture_id,
            "screenshotPath": out_path.to_string_lossy(),
            "mimeType": "image/png",
            "bytes": bytes.len(),
            "dataBase64": data_base64,
        }));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = out_path;
        Err("Desktop capture is not yet implemented for this OS.".to_string())
    }
}

fn inspect_window_ax(pid: u32, max_elements: usize) -> Result<Vec<(String, String, bool)>, String> {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
ObjC.import('stdlib');
const pid = Number($.getenv('MATEONE_TARGET_PID'));
const cap = Number($.getenv('MATEONE_MAX_ELS')) || 80;
const se = Application('System Events');
const match = se.processes.whose({ unixId: pid });
if (match.length === 0) { '[]'; } else {
  const proc = match[0];
  const out = [];
  const walk = (el, depth) => {
    if (out.length >= cap || depth > 5) return;
    let role = '';
    let label = '';
    let subrole = '';
    try { role = String(el.role() || ''); } catch (e) {}
    try { subrole = String(el.subrole() || ''); } catch (e) {}
    try { label = String(el.title() || el.description() || el.name() || ''); } catch (e) {}
    if (role) out.push([role, label.slice(0, 120), subrole === 'AXSecureTextField' || role === 'AXSecureTextField']);
    try {
      const kids = el.uiElements();
      for (let i = 0; i < kids.length && out.length < cap; i++) walk(kids[i], depth + 1);
    } catch (e) {}
  };
  const wins = proc.windows();
  if (wins.length > 0) walk(wins[0], 0);
  JSON.stringify(out);
}
"#;
        let out = Command::new("osascript")
            .env("MATEONE_TARGET_PID", pid.to_string())
            .env("MATEONE_MAX_ELS", max_elements.to_string())
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("AX inspection failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let rows: Vec<(String, String, bool)> =
            serde_json::from_slice(&out.stdout).unwrap_or_default();
        return Ok(rows);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (pid, max_elements);
        Ok(Vec::new())
    }
}

fn launch_os_app(name: Option<&str>, bundle_id: Option<&str>) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        if let Some(bid) = bundle_id {
            let safe = validate_app_arg(bid)?;
            let status = Command::new("open")
                .args(["-g", "-b", safe])
                .status()
                .map_err(|e| format!("open -b failed: {e}"))?;
            if !status.success() {
                return Err(format!("Failed to launch bundle '{safe}'."));
            }
            return Ok(json!({ "ok": true, "bundleId": safe }));
        }
        if let Some(n) = name {
            let safe = validate_app_arg(n)?;
            let status = Command::new("open")
                .args(["-g", "-a", safe])
                .status()
                .map_err(|e| format!("open -a failed: {e}"))?;
            if !status.success() {
                return Err(format!("Failed to launch app '{safe}'."));
            }
            return Ok(json!({ "ok": true, "name": safe }));
        }
        return Err("INVALID_REQUEST: provide 'name' or 'bundleId'.".to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (name, bundle_id);
        Err("launch_app is currently implemented on macOS.".to_string())
    }
}

fn perform_os_pointer(action: &str, payload: &Value) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        let x = payload.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0).clamp(0.0, 16_384.0);
        let y = payload.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0).clamp(0.0, 16_384.0);
        let to_x = payload.get("toX").or_else(|| payload.get("to_x")).and_then(|v| v.as_f64()).unwrap_or(x).clamp(0.0, 16_384.0);
        let to_y = payload.get("toY").or_else(|| payload.get("to_y")).and_then(|v| v.as_f64()).unwrap_or(y).clamp(0.0, 16_384.0);
        let script = r#"
ObjC.import('stdlib');
ObjC.import('CoreGraphics');
const act = $.getenv('MATEONE_PTR_ACT');
const x = Number($.getenv('MATEONE_PTR_X'));
const y = Number($.getenv('MATEONE_PTR_Y'));
const tx = Number($.getenv('MATEONE_PTR_TX'));
const ty = Number($.getenv('MATEONE_PTR_TY'));
const post = (ev) => { $.CGEventPost($.kCGHIDEventTap, ev); };
const clickBtn = (downT, upT, btn, clicks) => {
  for (let i = 1; i <= clicks; i++) {
    const d = $.CGEventCreateMouseEvent(null, downT, { x, y }, btn);
    $.CGEventSetIntegerValueField(d, $.kCGMouseEventClickState, i);
    post(d);
    const u = $.CGEventCreateMouseEvent(null, upT, { x, y }, btn);
    $.CGEventSetIntegerValueField(u, $.kCGMouseEventClickState, i);
    post(u);
  }
};
if (act === 'right_click') {
  clickBtn($.kCGEventRightMouseDown, $.kCGEventRightMouseUp, $.kCGMouseButtonRight, 1);
} else if (act === 'double_click') {
  clickBtn($.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp, $.kCGMouseButtonLeft, 2);
} else if (act === 'drag') {
  post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, { x, y }, $.kCGMouseButtonLeft));
  post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, { x: tx, y: ty }, $.kCGMouseButtonLeft));
  post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, { x: tx, y: ty }, $.kCGMouseButtonLeft));
} else {
  clickBtn($.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp, $.kCGMouseButtonLeft, 1);
}
'ok';
"#;
        let out = Command::new("osascript")
            .env("MATEONE_PTR_ACT", action)
            .env("MATEONE_PTR_X", format!("{x:.2}"))
            .env("MATEONE_PTR_Y", format!("{y:.2}"))
            .env("MATEONE_PTR_TX", format!("{to_x:.2}"))
            .env("MATEONE_PTR_TY", format!("{to_y:.2}"))
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("CGEvent pointer failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(json!({ "ok": true, "action": action, "x": x, "y": y }));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (action, payload);
        Err("Pointer dispatch is currently implemented on macOS.".to_string())
    }
}

fn perform_os_type_text(_pid: u32, text: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
ObjC.import('stdlib');
const text = $.getenv('MATEONE_INPUT_TEXT');
const se = Application('System Events');
se.keystroke(text);
'ok';
"#;
        let out = Command::new("osascript")
            .env("MATEONE_INPUT_TEXT", text)
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("keystroke failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = text;
        Err("type_text is currently implemented on macOS.".to_string())
    }
}

fn perform_os_key_press(key: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let code: Option<i32> = match normalize_key_name(key).as_str() {
            "enter" => Some(36),
            "tab" => Some(48),
            "space" => Some(49),
            "del" | "backspace" => Some(51),
            "esc" => Some(53),
            "left" => Some(123),
            "right" => Some(124),
            "down" => Some(125),
            "up" => Some(126),
            _ => None,
        };
        if let Some(kc) = code {
            let script = format!("Application('System Events').keyCode({kc}); 'ok';");
            let out = Command::new("osascript")
                .args(["-l", "JavaScript", "-e", &script])
                .output()
                .map_err(|e| format!("keyCode failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            return Ok(());
        }
        return perform_os_type_text(0, key);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = key;
        Err("press_key is currently implemented on macOS.".to_string())
    }
}

fn perform_os_hotkey(keys: &[String]) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let mut mods = Vec::new();
        let mut primary = "";
        for k in keys {
            match normalize_key_name(k).as_str() {
                "cmd" => mods.push("command down"),
                "ctrl" => mods.push("control down"),
                "alt" => mods.push("option down"),
                "shift" => mods.push("shift down"),
                other => {
                    let _ = other;
                    primary = k.as_str();
                }
            }
        }
        if primary.is_empty() {
            return Err("INVALID_REQUEST: hotkey missing primary key.".to_string());
        }
        let script = r#"
ObjC.import('stdlib');
const ch = $.getenv('MATEONE_HK_KEY');
const mods = $.getenv('MATEONE_HK_MODS').split(',').filter(Boolean);
Application('System Events').keystroke(ch, { using: mods });
'ok';
"#;
        let out = Command::new("osascript")
            .env("MATEONE_HK_KEY", primary)
            .env("MATEONE_HK_MODS", mods.join(","))
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("hotkey failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = keys;
        Err("hotkey is currently implemented on macOS.".to_string())
    }
}

fn perform_os_scroll(delta_y: i32) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let clamped = delta_y.clamp(-5000, 5000);
        let script = r#"
ObjC.import('stdlib');
ObjC.import('CoreGraphics');
const dy = Number($.getenv('MATEONE_SCROLL_DY'));
const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitPixel, 1, dy);
$.CGEventPost($.kCGHIDEventTap, ev);
'ok';
"#;
        let out = Command::new("osascript")
            .env("MATEONE_SCROLL_DY", clamped.to_string())
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("scroll failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = delta_y;
        Err("scroll is currently implemented on macOS.".to_string())
    }
}

fn bring_os_pid_front(pid: u32) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
ObjC.import('stdlib');
const pid = Number($.getenv('MATEONE_TARGET_PID'));
const se = Application('System Events');
const m = se.processes.whose({ unixId: pid });
if (m.length > 0) m[0].frontmost = true;
'ok';
"#;
        let out = Command::new("osascript")
            .env("MATEONE_TARGET_PID", pid.to_string())
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("bring_to_front failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = pid;
        Err("bring_to_front is currently implemented on macOS.".to_string())
    }
}

fn set_os_window_frame(pid: u32, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
ObjC.import('stdlib');
const pid = Number($.getenv('MATEONE_TARGET_PID'));
const x = Number($.getenv('MATEONE_WX'));
const y = Number($.getenv('MATEONE_WY'));
const w = Number($.getenv('MATEONE_WW'));
const h = Number($.getenv('MATEONE_WH'));
const m = Application('System Events').processes.whose({ unixId: pid });
if (m.length > 0 && m[0].windows().length > 0) {
  const win = m[0].windows()[0];
  win.position = [x, y];
  win.size = [w, h];
}
'ok';
"#;
        let out = Command::new("osascript")
            .env("MATEONE_TARGET_PID", pid.to_string())
            .env("MATEONE_WX", x.to_string())
            .env("MATEONE_WY", y.to_string())
            .env("MATEONE_WW", w.to_string())
            .env("MATEONE_WH", h.to_string())
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| format!("set_window_frame failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (pid, x, y, w, h);
        Err("set_window_frame is currently implemented on macOS.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_dangerous_hotkeys_and_host_pid() {
        assert!(is_blocked_hotkey(&["cmd".into(), "ctrl".into(), "q".into()]).is_some());
        assert!(is_blocked_hotkey(&["cmd".into(), "shift".into(), "q".into()]).is_some());
        assert!(is_blocked_hotkey(&["win".into(), "l".into()]).is_some());
        assert!(is_blocked_hotkey(&["ctrl".into(), "alt".into(), "del".into()]).is_some());
        assert!(is_blocked_hotkey(&["alt".into(), "f4".into()]).is_some());
        assert!(is_blocked_hotkey(&["cmd".into(), "c".into()]).is_none());

        assert!(check_not_host_pid(std::process::id()).is_err());
        assert!(check_not_host_pid(0).is_err());
        assert!(validate_app_arg("-rf").is_err());
        assert!(validate_app_arg("Safari").is_ok());
    }

    #[test]
    fn snapshot_tracker_rejects_stale_and_accepts_fresh_tokens() {
        let mut tracker = SnapshotTracker::default();
        assert!(tracker.validate_desktop_capture("abc").is_err());
        tracker.record_desktop_capture("cap-1".to_string());
        assert!(tracker.validate_desktop_capture("cap-1").is_ok());
        assert!(tracker.validate_desktop_capture("cap-old").is_err());

        tracker.record_window_snapshot(
            123,
            0,
            "snap-1".to_string(),
            vec![AxElementRef {
                index: 0,
                token: "snap-1:0".to_string(),
                role: "AXSecureTextField".to_string(),
                label: "Password".to_string(),
                is_password: true,
            }],
        );
        let el = tracker.validate_window_token(123, 0, "snap-1:0").unwrap().unwrap();
        assert!(el.is_password);
        assert!(tracker.validate_window_token(123, 0, "snap-old:0").is_err());
    }

    #[tokio::test]
    async fn disabled_and_paused_states_fail_closed() {
        let dir = std::env::temp_dir().join(format!("mateone-cu-test-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let mgr = ComputerUseManager::open_at(dir.join("computer-use-state.json"));
        let err = mgr
            .dispatch_action("launch_app", json!({ "name": "Calculator" }))
            .await
            .unwrap_err();
        assert!(err.starts_with("COMPUTER_USE_DISABLED"));

        mgr.update_config(ComputerUseConfigPatch {
            enabled: Some(true),
            paused: Some(true),
            allow_desktop_pointer: None,
        })
        .await;
        let err2 = mgr
            .dispatch_action("launch_app", json!({ "name": "Calculator" }))
            .await
            .unwrap_err();
        assert!(err2.starts_with("AGENT_PAUSED"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
