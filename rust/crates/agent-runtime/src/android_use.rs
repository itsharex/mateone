//! Cross-platform Android ADB automation engine for MateOne.
//!
//! Opt-in (`enabled: false` by default). All blocking `adb` subprocess calls run
//! inside `tokio::task::spawn_blocking`. Device serials, coordinates, text, and
//! keyevents are strictly validated before passing as discrete `Command::arg` entries.

use std::path::{Path, PathBuf};
use std::process::Command;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use mateone_ops_platform::shell::enforce_private_file_permissions;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::RwLock;

use crate::computer_platform::{apply_hidden_window, find_in_path};

const MAX_UI_XML_BYTES: usize = 64 * 1024;
const MAX_UI_NODES: usize = 120;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AndroidUseConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub adb_path: Option<String>,
    #[serde(default)]
    pub default_serial: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidUseConfigPatch {
    pub enabled: Option<bool>,
    pub adb_path: Option<String>,
    pub default_serial: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidDeviceView {
    pub serial: String,
    pub state: String,
    pub model: Option<String>,
    pub product: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidUseStatusResponse {
    pub enabled: bool,
    pub adb_path: Option<String>,
    pub adb_source: &'static str,
    pub adb_available: bool,
    pub default_serial: Option<String>,
    pub devices: Vec<AndroidDeviceView>,
}

pub fn is_valid_serial(serial: &str) -> bool {
    let s = serial.trim();
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b':' | b'_' | b'-'))
}

pub fn is_valid_keyevent(key: &str) -> bool {
    let k = key.trim();
    !k.is_empty()
        && k.len() <= 40
        && k.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
}

pub fn sanitize_adb_text(raw: &str) -> String {
    raw.chars()
        .filter(|c| {
            c.is_ascii_alphanumeric()
                || matches!(c, ' ' | '.' | '_' | '-' | ':' | '/' | '@' | ',' | '+' | '=')
        })
        .map(|c| if c == ' ' { "%s".to_string() } else { c.to_string() })
        .collect()
}

fn extract_xml_attr(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=\"");
    let start = tag.find(&needle)? + needle.len();
    let end = tag[start..].find('"')?;
    let val = tag[start..start + end].trim();
    if val.is_empty() { None } else { Some(val.chars().take(120).collect()) }
}

/// Parses a bounded `uiautomator dump` XML string into a compact list of UI nodes.
pub fn summarize_ui_xml(xml: &str) -> Vec<Value> {
    let capped = if xml.len() > MAX_UI_XML_BYTES { &xml[..MAX_UI_XML_BYTES] } else { xml };
    let mut nodes = Vec::new();
    for chunk in capped.split("<node ").skip(1) {
        if nodes.len() >= MAX_UI_NODES {
            break;
        }
        let end = chunk.find('>').unwrap_or(chunk.len());
        let attrs = &chunk[..end];
        let text = extract_xml_attr(attrs, "text");
        let desc = extract_xml_attr(attrs, "content-desc");
        let res_id = extract_xml_attr(attrs, "resource-id");
        let bounds = extract_xml_attr(attrs, "bounds");
        let clickable = extract_xml_attr(attrs, "clickable").as_deref() == Some("true");
        if text.is_some() || desc.is_some() || res_id.is_some() || clickable {
            nodes.push(json!({
                "text": text,
                "contentDesc": desc,
                "resourceId": res_id,
                "bounds": bounds,
                "clickable": clickable,
            }));
        }
    }
    nodes
}

pub fn discover_adb(custom_path: Option<&str>) -> (Option<String>, &'static str) {
    if let Some(c) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        if Path::new(c).is_file() {
            return (Some(c.to_string()), "custom");
        }
    }
    if let Ok(env_p) = std::env::var("MATEONE_ADB_PATH") {
        let trimmed = env_p.trim();
        if !trimmed.is_empty() && Path::new(trimmed).is_file() {
            return (Some(trimmed.to_string()), "env");
        }
    }
    for env_key in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
        if let Ok(sdk) = std::env::var(env_key) {
            let exe = if cfg!(target_os = "windows") { "adb.exe" } else { "adb" };
            let candidate = PathBuf::from(sdk).join("platform-tools").join(exe);
            if candidate.is_file() {
                return (Some(candidate.to_string_lossy().to_string()), "sdk");
            }
        }
    }
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        let candidate = PathBuf::from(local_app)
            .join("Android")
            .join("Sdk")
            .join("platform-tools")
            .join(if cfg!(target_os = "windows") { "adb.exe" } else { "adb" });
        if candidate.is_file() {
            return (Some(candidate.to_string_lossy().to_string()), "sdk");
        }
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        let exe = if cfg!(target_os = "windows") { "adb.exe" } else { "adb" };
        for rel in [
            "Library/Android/sdk/platform-tools",
            "Android/Sdk/platform-tools",
            "AppData/Local/Android/Sdk/platform-tools",
        ] {
            let candidate = PathBuf::from(&home).join(rel).join(exe);
            if candidate.is_file() {
                return (Some(candidate.to_string_lossy().to_string()), "sdk");
            }
        }
    }
    if let Some(found) = find_in_path("adb") {
        return (Some(found.to_string_lossy().to_string()), "path");
    }
    (None, "missing")
}

fn adb_cmd(bin: &str) -> Command {
    let mut cmd = Command::new(bin);
    apply_hidden_window(&mut cmd);
    cmd
}

pub fn parse_adb_devices_output(stdout: &str) -> Vec<AndroidDeviceView> {
    let mut out = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("List of devices") || trimmed.starts_with('*') {
            continue;
        }
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.len() < 2 {
            continue;
        }
        let mut model = None;
        let mut product = None;
        for part in &parts[2..] {
            if let Some(m) = part.strip_prefix("model:") {
                model = Some(m.replace('_', " "));
            } else if let Some(p) = part.strip_prefix("product:") {
                product = Some(p.to_string());
            }
        }
        out.push(AndroidDeviceView {
            serial: parts[0].to_string(),
            state: parts[1].to_string(),
            model,
            product,
        });
    }
    out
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

pub struct AndroidUseManager {
    state_path: PathBuf,
    config: RwLock<AndroidUseConfig>,
}

impl AndroidUseManager {
    pub fn open_beside(db_path: &Path) -> Self {
        Self::open_at(db_path.with_file_name("android-use-state.json"))
    }

    pub fn open_at(state_path: PathBuf) -> Self {
        let config = std::fs::read_to_string(&state_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<AndroidUseConfig>(&raw).ok())
            .unwrap_or_default();
        Self { state_path, config: RwLock::new(config) }
    }

    fn save_config(&self, cfg: &AndroidUseConfig) {
        if let Ok(bytes) = serde_json::to_vec_pretty(cfg) {
            let _ = write_private_json(&self.state_path, &bytes);
        }
    }

    pub async fn status(&self) -> AndroidUseStatusResponse {
        let cfg = self.config.read().await.clone();
        let custom = cfg.adb_path.clone();
        let (adb_path, adb_source, devices) = tokio::task::spawn_blocking(move || {
            let (p, src) = discover_adb(custom.as_deref());
            let devs = if let Some(ref bin) = p {
                adb_cmd(bin)
                    .args(["devices", "-l"])
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .map(|o| parse_adb_devices_output(&String::from_utf8_lossy(&o.stdout)))
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            (p, src, devs)
        })
        .await
        .unwrap_or((None, "missing", Vec::new()));

        AndroidUseStatusResponse {
            enabled: cfg.enabled,
            adb_available: adb_path.is_some(),
            adb_path,
            adb_source,
            default_serial: cfg.default_serial,
            devices,
        }
    }

    pub async fn update_config(&self, patch: AndroidUseConfigPatch) -> AndroidUseConfig {
        let next = {
            let mut guard = self.config.write().await;
            if let Some(v) = patch.enabled { guard.enabled = v; }
            if let Some(v) = patch.adb_path {
                let t = v.trim();
                guard.adb_path = if t.is_empty() { None } else { Some(t.to_string()) };
            }
            if let Some(v) = patch.default_serial {
                let t = v.trim();
                guard.default_serial = if t.is_empty() { None } else { Some(t.to_string()) };
            }
            guard.clone()
        };
        self.save_config(&next);
        next
    }

    async fn resolve_adb_and_serial(&self, requested_serial: Option<&str>) -> Result<(String, String), String> {
        let cfg = self.config.read().await.clone();
        if !cfg.enabled {
            return Err("ANDROID_USE_DISABLED: Enable '自动操作 Android' in MateOne Settings → 自动操作 first.".to_string());
        }
        let custom = cfg.adb_path.clone();
        let req_s = requested_serial
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| cfg.default_serial.as_deref().filter(|s| !s.trim().is_empty()))
            .map(str::to_string);

        tokio::task::spawn_blocking(move || {
            let (adb_opt, _) = discover_adb(custom.as_deref());
            let Some(adb) = adb_opt else {
                return Err("ADB_NOT_FOUND: Install Android platform-tools or set a custom adb path.".to_string());
            };
            let serial = if let Some(s) = req_s {
                s
            } else {
                let out = adb_cmd(&adb)
                    .args(["devices", "-l"])
                    .output()
                    .map_err(|e| format!("adb devices failed: {e}"))?;
                let devs: Vec<_> = parse_adb_devices_output(&String::from_utf8_lossy(&out.stdout))
                    .into_iter()
                    .filter(|d| d.state == "device")
                    .collect();
                if devs.is_empty() {
                    return Err("NO_ANDROID_DEVICE: Connect an Android device with USB debugging enabled.".to_string());
                }
                if devs.len() > 1 {
                    return Err("MULTIPLE_DEVICES: Specify 'serial' when multiple Android devices are connected.".to_string());
                }
                devs[0].serial.clone()
            };
            if !is_valid_serial(&serial) {
                return Err(format!("INVALID_SERIAL: '{serial}'"));
            }
            Ok((adb, serial))
        })
        .await
        .map_err(|e| e.to_string())?
    }

    pub async fn dispatch_action(&self, action: &str, payload: Value) -> Result<Value, String> {
        if action == "status" {
            return Ok(serde_json::to_value(self.status().await).unwrap_or(Value::Null));
        }
        if action == "list_devices" {
            let st = self.status().await;
            return Ok(json!({ "ok": true, "adbAvailable": st.adb_available, "devices": st.devices }));
        }

        let serial_req = payload.get("serial").and_then(|v| v.as_str());
        let (adb, serial) = self.resolve_adb_and_serial(serial_req).await?;

        match action {
            "get_state" => {
                tokio::task::spawn_blocking(move || {
                    let png = adb_cmd(&adb)
                        .args(["-s", &serial, "exec-out", "screencap", "-p"])
                        .output()
                        .map_err(|e| format!("adb screencap failed: {e}"))?;
                    if !png.status.success() {
                        return Err(String::from_utf8_lossy(&png.stderr).trim().to_string());
                    }
                    let encoded = if png.stdout.len() <= 200_000 { Some(B64.encode(&png.stdout)) } else { None };
                    // Optional bounded UI hierarchy dump; gracefully omitted if unavailable.
                    let ui_tree = adb_cmd(&adb)
                        .args(["-s", &serial, "shell", "uiautomator dump /sdcard/mateone_ui.xml >/dev/null 2>&1 && cat /sdcard/mateone_ui.xml; rm -f /sdcard/mateone_ui.xml"])
                        .output()
                        .ok()
                        .filter(|o| o.status.success())
                        .map(|o| summarize_ui_xml(&String::from_utf8_lossy(&o.stdout)))
                        .unwrap_or_default();
                    Ok::<Value, String>(json!({
                        "ok": true,
                        "serial": serial,
                        "mimeType": "image/png",
                        "bytes": png.stdout.len(),
                        "dataBase64": encoded,
                        "uiTree": ui_tree,
                    }))
                })
                .await
                .map_err(|e| e.to_string())?
            }
            "tap" => {
                let x = payload.get("x").and_then(|v| v.as_i64()).unwrap_or(-1);
                let y = payload.get("y").and_then(|v| v.as_i64()).unwrap_or(-1);
                if !(0..=10_000).contains(&x) || !(0..=10_000).contains(&y) {
                    return Err("INVALID_COORDS: x and y must be 0..=10000.".to_string());
                }
                tokio::task::spawn_blocking(move || {
                    let out = adb_cmd(&adb)
                        .args(["-s", &serial, "shell", "input", "tap", &x.to_string(), &y.to_string()])
                        .output()
                        .map_err(|e| format!("adb tap failed: {e}"))?;
                    if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
                    Ok::<Value, String>(json!({ "ok": true, "serial": serial, "x": x, "y": y }))
                })
                .await
                .map_err(|e| e.to_string())?
            }
            "swipe" => {
                let x1 = payload.get("x1").and_then(|v| v.as_i64()).unwrap_or(-1);
                let y1 = payload.get("y1").and_then(|v| v.as_i64()).unwrap_or(-1);
                let x2 = payload.get("x2").and_then(|v| v.as_i64()).unwrap_or(-1);
                let y2 = payload.get("y2").and_then(|v| v.as_i64()).unwrap_or(-1);
                let dur = payload.get("durationMs").and_then(|v| v.as_i64()).unwrap_or(300).clamp(50, 5000);
                if [x1, y1, x2, y2].iter().any(|c| !(0..=10_000).contains(c)) {
                    return Err("INVALID_COORDS: swipe coordinates must be 0..=10000.".to_string());
                }
                tokio::task::spawn_blocking(move || {
                    let out = adb_cmd(&adb)
                        .args(["-s", &serial, "shell", "input", "swipe", &x1.to_string(), &y1.to_string(), &x2.to_string(), &y2.to_string(), &dur.to_string()])
                        .output()
                        .map_err(|e| format!("adb swipe failed: {e}"))?;
                    if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
                    Ok::<Value, String>(json!({ "ok": true, "serial": serial }))
                })
                .await
                .map_err(|e| e.to_string())?
            }
            "type_text" => {
                let raw = payload.get("text").and_then(|v| v.as_str()).ok_or_else(|| "INVALID_REQUEST: text is required.".to_string())?;
                let safe = sanitize_adb_text(raw);
                if safe.is_empty() {
                    return Err("INVALID_TEXT: adb input text supports shell-safe ASCII characters only.".to_string());
                }
                tokio::task::spawn_blocking(move || {
                    let out = adb_cmd(&adb)
                        .args(["-s", &serial, "shell", "input", "text", &safe])
                        .output()
                        .map_err(|e| format!("adb text failed: {e}"))?;
                    if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
                    Ok::<Value, String>(json!({ "ok": true, "serial": serial }))
                })
                .await
                .map_err(|e| e.to_string())?
            }
            "keyevent" => {
                let key = payload.get("key").and_then(|v| v.as_str()).ok_or_else(|| "INVALID_REQUEST: key is required.".to_string())?.to_ascii_uppercase();
                if !is_valid_keyevent(&key) {
                    return Err(format!("INVALID_KEYEVENT: '{key}'"));
                }
                tokio::task::spawn_blocking(move || {
                    let out = adb_cmd(&adb)
                        .args(["-s", &serial, "shell", "input", "keyevent", &key])
                        .output()
                        .map_err(|e| format!("adb keyevent failed: {e}"))?;
                    if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).trim().to_string()); }
                    Ok::<Value, String>(json!({ "ok": true, "serial": serial, "key": key }))
                })
                .await
                .map_err(|e| e.to_string())?
            }
            other => Err(format!("UNSUPPORTED_ACTION: Unknown android-use action '{other}'.")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_serial_keyevent_text_and_parses_devices_and_ui_xml() {
        assert!(is_valid_serial("emulator-5554"));
        assert!(is_valid_serial("192.168.1.20:5555"));
        assert!(!is_valid_serial("abc; rm -rf /"));
        assert!(is_valid_keyevent("KEYCODE_HOME"));
        assert!(!is_valid_keyevent("HOME;id"));
        assert_eq!(sanitize_adb_text("hello world; rm -rf"), "hello%sworld%srm%s-rf");
        assert_eq!(sanitize_adb_text("$(id)"), "id");
        assert_eq!(sanitize_adb_text("中文"), "");

        let parsed = parse_adb_devices_output(
            "List of devices attached\n\
             emulator-5554 device product:sdk_gphone64 model:Pixel_8 transport_id:1\n\
             R5CW123456 unauthorized\n",
        );
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].serial, "emulator-5554");
        assert_eq!(parsed[0].model.as_deref(), Some("Pixel 8"));
        assert_eq!(parsed[1].state, "unauthorized");

        let xml = r#"<hierarchy><node index="0" text="" clickable="false"/><node index="1" text="Login" resource-id="com.app:id/btn" content-desc="Sign in" bounds="[10,20][200,80]" clickable="true"/></hierarchy>"#;
        let nodes = summarize_ui_xml(xml);
        assert_eq!(nodes.len(), 1);
        assert_eq!(nodes[0]["text"], "Login");
        assert_eq!(nodes[0]["clickable"], true);
        assert_eq!(nodes[0]["bounds"], "[10,20][200,80]");
    }
}
