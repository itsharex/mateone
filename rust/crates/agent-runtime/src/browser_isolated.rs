//! Isolated Chrome / Edge / Chromium CDP backend for MateOne Browser Use.
//!
//! Launches a dedicated browser instance with an isolated user-data-dir so agent
//! sessions never touch the user's daily browser profile. Reuses `browser_policy`
//! for URL allowlist, domain policy, post-execution redirect guard, redaction,
//! truncation, and safe file upload guards. JS scripts live in `browser_isolated_scripts`.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tokio::sync::Mutex;

pub use crate::browser_isolated_cdp::{
    cdp_call, discover_browser_executable, dispatch_mouse_click, dispatch_mouse_drag,
    extract_tab_id, navigate_and_wait_ready, url_encode_query, BrowserBinaryInfo, CdpTarget,
    IsolatedBrowserStatus,
};
use crate::browser_isolated_scripts::{
    cdp_act_script, cdp_console_read_script, cdp_dialog_script, cdp_extract_script,
    cdp_observer_init_script, cdp_requests_read_script, cdp_snapshot_script, cdp_upload_script,
    cdp_wait_script,
};
use crate::browser_policy::{
    enforce_post_exec_policy, prepare_upload_files, validate_action_and_url, BrowserExtPolicy,
};

const DEFAULT_CDP_PORT: u16 = 19_222;
const MAX_BATCH_STEPS: usize = 12;
const MAX_READ_URLS: usize = 4;

pub struct IsolatedBrowserManager {
    user_data_dir: PathBuf,
    cdp_port: u16,
    http: reqwest::Client,
    child: Mutex<Option<Child>>,
}

impl Drop for IsolatedBrowserManager {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.child.try_lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

impl IsolatedBrowserManager {
    pub fn open_beside(db_path: &Path) -> Self {
        let user_data_dir = db_path.with_file_name("browser-isolated-profile");
        let cdp_port = std::env::var("MATEONE_ISOLATED_CDP_PORT")
            .ok()
            .and_then(|s| s.trim().parse::<u16>().ok())
            .filter(|p| *p >= 1024)
            .unwrap_or(DEFAULT_CDP_PORT);
        Self::open_with_port(user_data_dir, cdp_port)
    }

    pub fn open_with_port(user_data_dir: PathBuf, cdp_port: u16) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            user_data_dir,
            cdp_port,
            http,
            child: Mutex::new(None),
        }
    }

    pub fn user_data_dir(&self) -> &Path {
        &self.user_data_dir
    }

    pub fn cdp_port(&self) -> u16 {
        self.cdp_port
    }

    fn cdp_base(&self) -> String {
        format!("http://127.0.0.1:{}", self.cdp_port)
    }

    async fn is_cdp_alive(&self) -> bool {
        self.http
            .get(format!("{}/json/version", self.cdp_base()))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
    }

    async fn browser_ws_url(&self) -> Result<String, String> {
        let resp = self
            .http
            .get(format!("{}/json/version", self.cdp_base()))
            .send()
            .await
            .map_err(|e| format!("Failed to reach isolated browser version endpoint: {e}"))?;
        let val: Value = resp
            .json()
            .await
            .map_err(|e| format!("Invalid /json/version payload: {e}"))?;
        val.get("webSocketDebuggerUrl")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .ok_or_else(|| "Missing webSocketDebuggerUrl in /json/version.".to_string())
    }

    async fn list_page_targets(&self) -> Result<Vec<CdpTarget>, String> {
        let resp = self
            .http
            .get(format!("{}/json/list", self.cdp_base()))
            .send()
            .await
            .map_err(|e| format!("Failed to reach isolated browser CDP: {e}"))?;
        let targets: Vec<CdpTarget> = resp
            .json()
            .await
            .map_err(|e| format!("Invalid CDP target list: {e}"))?;
        Ok(targets.into_iter().filter(|t| t.target_type == "page").collect())
    }

    pub async fn status(&self) -> IsolatedBrowserStatus {
        let binary = discover_browser_executable();
        let pid = {
            let mut guard = self.child.lock().await;
            if let Some(child) = guard.as_mut() {
                match child.try_wait() {
                    Ok(None) => Some(child.id()),
                    _ => {
                        *guard = None;
                        None
                    }
                }
            } else {
                None
            }
        };
        let alive = self.is_cdp_alive().await;
        let tab_count = if alive {
            self.list_page_targets().await.map(|t| t.len()).unwrap_or(0)
        } else {
            0
        };
        IsolatedBrowserStatus {
            installed: binary.is_some(),
            executable_path: binary.as_ref().map(|b| b.executable_path.clone()),
            browser_name: binary.map(|b| b.browser_name),
            running: alive,
            pid,
            cdp_port: self.cdp_port,
            user_data_dir: self.user_data_dir.to_string_lossy().to_string(),
            tab_count,
        }
    }

    pub async fn start(&self, headless: bool) -> Result<IsolatedBrowserStatus, String> {
        if self.is_cdp_alive().await {
            return Ok(self.status().await);
        }
        let Some(binary) = discover_browser_executable() else {
            return Err(
                "No Chrome, Edge, or Chromium executable found. Install Google Chrome or set MATEONE_BROWSER_EXECUTABLE."
                    .to_string(),
            );
        };
        std::fs::create_dir_all(&self.user_data_dir)
            .map_err(|e| format!("Failed to create isolated browser profile dir: {e}"))?;

        let mut cmd = Command::new(&binary.executable_path);
        cmd.arg(format!("--remote-debugging-port={}", self.cdp_port))
            .arg("--remote-debugging-address=127.0.0.1")
            .arg(format!("--user-data-dir={}", self.user_data_dir.display()))
            .arg("--no-first-run")
            .arg("--no-default-browser-check")
            .arg("--disable-background-networking")
            .arg("about:blank")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if headless {
            cmd.arg("--headless=new");
        }
        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed to launch isolated browser: {e}"))?;
        *self.child.lock().await = Some(child);

        for _ in 0..40 {
            if self.is_cdp_alive().await {
                return Ok(self.status().await);
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        Err("Isolated browser started but CDP endpoint did not become ready in 10s.".to_string())
    }

    pub async fn stop(&self) -> IsolatedBrowserStatus {
        let child_opt = self.child.lock().await.take();
        if let Some(mut child) = child_opt {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.status().await
    }

    async fn create_blank_target(&self) -> Result<CdpTarget, String> {
        let endpoint = format!("{}/json/new?{}", self.cdp_base(), url_encode_query("about:blank"));
        if let Ok(resp) = self.http.put(endpoint).send().await {
            if resp.status().is_success() {
                if let Ok(t) = resp.json::<CdpTarget>().await {
                    return Ok(t);
                }
            }
        }
        // Fallback: browser-level CDP WS Target.createTarget for Chromium builds that reject /json/new.
        let bws = self.browser_ws_url().await?;
        let created = cdp_call(&bws, "Target.createTarget", json!({ "url": "about:blank" }), 8_000).await?;
        let target_id = created
            .get("targetId")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "Target.createTarget returned no targetId.".to_string())?;
        self.resolve_target(Some(target_id)).await
    }

    async fn resolve_target(&self, tab_id: Option<&str>) -> Result<CdpTarget, String> {
        let pages = self.list_page_targets().await?;
        if let Some(id) = tab_id.map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(exact) = pages.iter().find(|t| t.id == id) {
                return Ok(exact.clone());
            }
            if let Ok(idx) = id.parse::<usize>() {
                if let Some(by_idx) = pages.get(idx) {
                    return Ok(by_idx.clone());
                }
            }
            return Err(format!("Isolated browser tab '{id}' not found."));
        }
        pages
            .into_iter()
            .last()
            .ok_or_else(|| "No pages open in isolated browser. Call browser_open first.".to_string())
    }

    async fn ensure_observer(&self, ws_url: &str, timeout_ms: u64) {
        let _ = cdp_call(
            ws_url,
            "Runtime.evaluate",
            json!({ "expression": cdp_observer_init_script(), "returnByValue": true }),
            timeout_ms,
        )
        .await;
    }

    pub async fn dispatch_action(
        &self,
        action: &str,
        payload: Value,
        policy: &BrowserExtPolicy,
        timeout_ms: u64,
    ) -> Result<Value, String> {
        if action == "start" {
            let headless = payload.get("headless").and_then(|v| v.as_bool()).unwrap_or(false);
            let st = self.start(headless).await?;
            return Ok(json!({ "ok": true, "backend": "isolated", "status": st }));
        }
        if action == "stop" {
            let st = self.stop().await;
            return Ok(json!({ "ok": true, "backend": "isolated", "status": st }));
        }
        if action == "batch" {
            return self.run_batch(payload, policy, timeout_ms).await;
        }
        if action == "read" {
            return self.run_read(payload, policy, timeout_ms).await;
        }

        let target_url = payload.get("url").and_then(|v| v.as_str());
        validate_action_and_url(action, target_url, policy)?;

        if matches!(action, "open" | "navigate" | "tabs") && !self.is_cdp_alive().await {
            if matches!(action, "open" | "navigate") {
                let _ = self.start(false).await?;
            } else {
                return Ok(json!({ "ok": true, "backend": "isolated", "tabs": [] }));
            }
        }

        let tab_id_owned = extract_tab_id(&payload);
        let tab_id_ref = tab_id_owned.as_deref();

        let raw_result = match action {
            "tabs" => {
                let pages = self.list_page_targets().await?;
                let tabs: Vec<Value> = pages
                    .into_iter()
                    .map(|p| json!({ "id": p.id, "title": p.title, "url": p.url, "active": true, "owner": "mateone" }))
                    .collect();
                json!({ "ok": true, "backend": "isolated", "tabs": tabs })
            }
            "open" => {
                let url = target_url.unwrap_or("about:blank");
                let target = self.create_blank_target().await?;
                let (final_url, final_title) = if url != "about:blank" {
                    navigate_and_wait_ready(&target.ws_url, url, timeout_ms).await?
                } else {
                    (target.url, target.title)
                };
                json!({ "ok": true, "backend": "isolated", "tabId": target.id, "url": final_url, "title": final_title, "owner": "mateone" })
            }
            "focus" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let _ = self.http.get(format!("{}/json/activate/{}", self.cdp_base(), tab.id)).send().await;
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id })
            }
            "close" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let _ = self.http.get(format!("{}/json/close/{}", self.cdp_base(), tab.id)).send().await;
                json!({ "ok": true, "backend": "isolated", "closedTabId": tab.id })
            }
            "navigate" => {
                let url = target_url.unwrap_or("");
                let tab = match self.resolve_target(tab_id_ref).await {
                    Ok(t) => t,
                    Err(_) if tab_id_ref.is_none() => self.create_blank_target().await?,
                    Err(e) => return Err(e),
                };
                let (final_url, final_title) = navigate_and_wait_ready(&tab.ws_url, url, timeout_ms).await?;
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id, "url": final_url, "title": final_title })
            }
            "snapshot" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let max_chars = payload.get("maxChars").and_then(|v| v.as_u64()).unwrap_or(12_000).clamp(500, 30_000) as usize;
                let max_els = payload.get("maxElements").and_then(|v| v.as_u64()).unwrap_or(120).clamp(10, 200) as usize;
                let res = cdp_call(&tab.ws_url, "Runtime.evaluate", json!({ "expression": cdp_snapshot_script(max_chars, max_els), "returnByValue": true }), timeout_ms).await?;
                let mut out = res.pointer("/result/value").cloned().unwrap_or_else(|| json!({ "ok": false, "error": "EMPTY_SNAPSHOT" }));
                if let Some(obj) = out.as_object_mut() {
                    obj.entry("tabId").or_insert_with(|| Value::String(tab.id.clone()));
                }
                out
            }
            "resize" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let width = payload.get("width").and_then(|v| v.as_u64()).unwrap_or(1280).clamp(320, 3840);
                let height = payload.get("height").and_then(|v| v.as_u64()).unwrap_or(800).clamp(240, 2160);
                let _ = cdp_call(&tab.ws_url, "Emulation.setDeviceMetricsOverride", json!({ "width": width, "height": height, "deviceScaleFactor": 1, "mobile": false }), timeout_ms).await?;
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id, "width": width, "height": height })
            }
            "clickCoords" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let x = payload.get("x").and_then(|v| v.as_f64()).ok_or_else(|| "INVALID_COORDS: x required".to_string())?;
                let y = payload.get("y").and_then(|v| v.as_f64()).ok_or_else(|| "INVALID_COORDS: y required".to_string())?;
                let btn = payload.get("button").and_then(|v| v.as_str()).unwrap_or("left");
                let dbl = payload.get("doubleClick").and_then(|v| v.as_bool()).unwrap_or(false);
                dispatch_mouse_click(&tab.ws_url, x, y, btn, dbl, timeout_ms).await?
            }
            "act" | "click" | "drag" | "type" | "press" | "select" | "hover" | "scroll" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let kind = if action == "act" {
                    payload.get("kind").and_then(|v| v.as_str()).unwrap_or("click").to_string()
                } else {
                    action.to_string()
                };
                if kind == "clickCoords" {
                    let x = payload.get("x").and_then(|v| v.as_f64()).ok_or_else(|| "INVALID_COORDS: x required".to_string())?;
                    let y = payload.get("y").and_then(|v| v.as_f64()).ok_or_else(|| "INVALID_COORDS: y required".to_string())?;
                    let btn = payload.get("button").and_then(|v| v.as_str()).unwrap_or("left");
                    let dbl = payload.get("doubleClick").and_then(|v| v.as_bool()).unwrap_or(false);
                    dispatch_mouse_click(&tab.ws_url, x, y, btn, dbl, timeout_ms).await?
                } else if kind == "drag"
                    && payload.get("startX").and_then(|v| v.as_f64()).is_some()
                    && payload.get("endX").and_then(|v| v.as_f64()).is_some()
                {
                    let sx = payload.get("startX").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let sy = payload.get("startY").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let ex = payload.get("endX").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let ey = payload.get("endY").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    dispatch_mouse_drag(&tab.ws_url, sx, sy, ex, ey, timeout_ms).await?
                } else {
                    let mut spec = payload.clone();
                    if let Some(obj) = spec.as_object_mut() {
                        obj.insert("kind".to_string(), Value::String(kind));
                    }
                    let encoded = serde_json::to_string(&spec).unwrap_or_else(|_| "{}".to_string());
                    let res = cdp_call(&tab.ws_url, "Runtime.evaluate", json!({ "expression": cdp_act_script(&encoded), "returnByValue": true }), timeout_ms).await?;
                    res.pointer("/result/value").cloned().unwrap_or_else(|| json!({ "ok": false, "error": "ACTION_FAILED" }))
                }
            }
            "extract" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let encoded = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
                let res = cdp_call(&tab.ws_url, "Runtime.evaluate", json!({ "expression": cdp_extract_script(&encoded), "returnByValue": true }), timeout_ms).await?;
                res.pointer("/result/value").cloned().unwrap_or_else(|| json!({ "ok": false, "error": "EMPTY_EXTRACT" }))
            }
            "upload" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let mut spec = payload.clone();
                if let Some(raw_paths) = spec.get("paths").and_then(|v| v.as_array()) {
                    let mut paths = Vec::with_capacity(raw_paths.len());
                    for item in raw_paths {
                        let Some(s) = item.as_str() else {
                            return Err("UPLOAD_INVALID: Every entry in 'paths' must be a string path.".to_string());
                        };
                        paths.push(s.to_string());
                    }
                    let encoded = tokio::task::spawn_blocking(move || prepare_upload_files(&paths))
                        .await
                        .map_err(|e| format!("Upload task failed: {e}"))??;
                    if let Some(obj) = spec.as_object_mut() {
                        obj.remove("paths");
                        obj.insert("files".to_string(), Value::Array(encoded));
                    }
                } else if spec.get("files").is_none() {
                    return Err("UPLOAD_INVALID: upload requires 'paths'.".to_string());
                }
                let spec_json = serde_json::to_string(&spec).unwrap_or_else(|_| "{}".to_string());
                let res = cdp_call(&tab.ws_url, "Runtime.evaluate", json!({ "expression": cdp_upload_script(&spec_json), "returnByValue": true }), timeout_ms).await?;
                res.pointer("/result/value").cloned().unwrap_or_else(|| json!({ "ok": false, "error": "UPLOAD_FAILED" }))
            }
            "console" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                self.ensure_observer(&tab.ws_url, timeout_ms).await;
                let opts = json!({ "level": payload.get("level"), "clear": payload.get("clear").and_then(|v| v.as_bool()).unwrap_or(false) });
                let opts_json = serde_json::to_string(&opts).unwrap_or_else(|_| "{}".to_string());
                let res = cdp_call(&tab.ws_url, "Runtime.evaluate", json!({ "expression": cdp_console_read_script(&opts_json), "returnByValue": true }), timeout_ms).await?;
                res.pointer("/result/value").cloned().unwrap_or_else(|| json!({ "ok": true, "messages": [] }))
            }
            "requests" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                self.ensure_observer(&tab.ws_url, timeout_ms).await;
                let opts = json!({ "filter": payload.get("filter"), "clear": payload.get("clear").and_then(|v| v.as_bool()).unwrap_or(false) });
                let opts_json = serde_json::to_string(&opts).unwrap_or_else(|_| "{}".to_string());
                let res = cdp_call(&tab.ws_url, "Runtime.evaluate", json!({ "expression": cdp_requests_read_script(&opts_json), "returnByValue": true }), timeout_ms).await?;
                res.pointer("/result/value").cloned().unwrap_or_else(|| json!({ "ok": true, "requests": [] }))
            }
            "dialog" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                self.ensure_observer(&tab.ws_url, timeout_ms).await;
                let opts_json = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
                let res = cdp_call(&tab.ws_url, "Runtime.evaluate", json!({ "expression": cdp_dialog_script(&opts_json), "returnByValue": true }), timeout_ms).await?;
                res.pointer("/result/value").cloned().unwrap_or_else(|| json!({ "ok": false, "error": "DIALOG_FAILED" }))
            }
            "evaluate" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let script = payload.get("script").and_then(|v| v.as_str()).ok_or_else(|| "INVALID_SCRIPT: script is required".to_string())?;
                let res = cdp_call(&tab.ws_url, "Runtime.evaluate", json!({ "expression": script, "returnByValue": true, "awaitPromise": true }), timeout_ms).await?;
                let val = res.pointer("/result/value").cloned().unwrap_or(Value::Null);
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id, "value": val })
            }
            "screenshot" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let res = cdp_call(&tab.ws_url, "Page.captureScreenshot", json!({ "format": "png" }), timeout_ms).await?;
                let data = res.get("data").and_then(|v| v.as_str()).unwrap_or("");
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id, "mimeType": "image/png", "dataUrl": format!("data:image/png;base64,{data}") })
            }
            "pdf" => {
                let tab = self.resolve_target(tab_id_ref).await?;
                let res = cdp_call(&tab.ws_url, "Page.printToPDF", json!({ "printBackground": true }), timeout_ms).await?;
                let data = res.get("data").and_then(|v| v.as_str()).unwrap_or("");
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id, "mimeType": "application/pdf", "data": data, "bytes": data.len() * 3 / 4 })
            }
            "wait" => self.run_wait(tab_id_ref, &payload, timeout_ms).await?,
            other => return Err(format!("UNSUPPORTED_ACTION: Isolated browser does not support '{other}' yet.")),
        };

        Ok(enforce_post_exec_policy(action, raw_result, policy))
    }

    async fn run_wait(&self, tab_id: Option<&str>, payload: &Value, timeout_ms: u64) -> Result<Value, String> {
        let has_cond = payload.get("selector").is_some()
            || payload.get("text").is_some()
            || payload.get("textGone").is_some()
            || payload.get("urlIncludes").is_some()
            || payload.get("loadState").is_some();
        if !has_cond {
            let ms = payload.get("waitMs").or_else(|| payload.get("timeMs")).and_then(|v| v.as_u64()).unwrap_or(1_000).clamp(50, 15_000);
            tokio::time::sleep(Duration::from_millis(ms)).await;
            return Ok(json!({ "ok": true, "backend": "isolated", "waitedMs": ms }));
        }
        let max_wait = payload.get("timeoutMs").and_then(|v| v.as_u64()).unwrap_or(timeout_ms).clamp(500, 30_000);
        let tab = self.resolve_target(tab_id).await?;
        let spec_json = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
        let expr = cdp_wait_script(&spec_json);
        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(max_wait) {
            let res = cdp_call(
                &tab.ws_url,
                "Runtime.evaluate",
                json!({ "expression": expr, "returnByValue": true }),
                5_000,
            )
            .await;
            if let Ok(v) = res {
                if v.pointer("/result/value/ready").and_then(|b| b.as_bool()) == Some(true) {
                    return Ok(json!({
                        "ok": true,
                        "backend": "isolated",
                        "waitedMs": started.elapsed().as_millis() as u64,
                        "url": v.pointer("/result/value/url").cloned().unwrap_or(Value::Null),
                        "title": v.pointer("/result/value/title").cloned().unwrap_or(Value::Null),
                    }));
                }
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        Ok(json!({ "ok": false, "error": "WAIT_TIMEOUT", "message": format!("Condition wait timed out after {max_wait}ms.") }))
    }

    async fn run_read(
        &self,
        payload: Value,
        policy: &BrowserExtPolicy,
        timeout_ms: u64,
    ) -> Result<Value, String> {
        let urls: Vec<String> = if let Some(arr) = payload.get("urls").and_then(|v| v.as_array()) {
            arr.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()
        } else if let Some(single) = payload.get("url").and_then(|v| v.as_str()) {
            vec![single.to_string()]
        } else {
            return Err("INVALID_URL: read requires 'url' or 'urls'.".to_string());
        };
        if urls.is_empty() || urls.len() > MAX_READ_URLS {
            return Err(format!("INVALID_REQUEST: read supports between 1 and {MAX_READ_URLS} URLs."));
        }
        for u in &urls {
            validate_action_and_url("open", Some(u), policy)?;
        }
        let _ = self.start(true).await?;
        let mut pages = Vec::with_capacity(urls.len());
        let max_chars = payload.get("maxChars").and_then(|v| v.as_u64()).unwrap_or(8_000).clamp(500, 20_000);
        for u in urls {
            let opened = Box::pin(self.dispatch_action("open", json!({ "url": u }), policy, timeout_ms)).await?;
            let tab_id = opened.get("tabId").and_then(|v| v.as_str()).map(str::to_string);
            let snap_res = Box::pin(self.dispatch_action(
                "snapshot",
                json!({ "tabId": tab_id, "maxChars": max_chars }),
                policy,
                timeout_ms,
            ))
            .await;
            // Always close temporary tab even on error to prevent tab leaks.
            if let Some(tid) = tab_id {
                let _ = Box::pin(self.dispatch_action("close", json!({ "tabId": tid }), policy, timeout_ms)).await;
            }
            pages.push(snap_res?);
        }
        Ok(json!({ "ok": true, "backend": "isolated", "pages": pages, "untrustedContent": true }))
    }

    async fn run_batch(
        &self,
        payload: Value,
        policy: &BrowserExtPolicy,
        timeout_ms: u64,
    ) -> Result<Value, String> {
        let Some(steps) = payload.get("steps").and_then(|v| v.as_array()) else {
            return Err("INVALID_REQUEST: batch requires 'steps' array.".to_string());
        };
        if steps.is_empty() || steps.len() > MAX_BATCH_STEPS {
            return Err(format!("INVALID_REQUEST: batch supports between 1 and {MAX_BATCH_STEPS} steps."));
        }
        let mut results = Vec::with_capacity(steps.len());
        let mut last_tab_id: Option<Value> = payload.get("tabId").cloned();
        for (idx, step) in steps.iter().enumerate() {
            let Some(action) = step.get("action").and_then(|v| v.as_str()) else {
                return Err(format!("INVALID_REQUEST: step {idx} missing 'action'."));
            };
            if action == "batch" || action == "read" {
                return Err("INVALID_REQUEST: nested batch/read inside batch is forbidden.".to_string());
            }
            let mut step_payload = step.get("payload").cloned().unwrap_or_else(|| json!({}));
            if let Some(obj) = step_payload.as_object_mut() {
                if !obj.contains_key("tabId") {
                    if let Some(ref tid) = last_tab_id {
                        obj.insert("tabId".to_string(), tid.clone());
                    }
                }
            }
            let res = Box::pin(self.dispatch_action(action, step_payload, policy, timeout_ms)).await?;
            if let Some(tid) = res.get("tabId") {
                last_tab_id = Some(tid.clone());
            }
            let failed = res.get("ok").and_then(|v| v.as_bool()) == Some(false);
            results.push(json!({ "step": idx, "action": action, "result": res }));
            if failed {
                return Ok(json!({ "ok": false, "backend": "isolated", "stoppedAt": idx, "results": results }));
            }
        }
        Ok(json!({ "ok": true, "backend": "isolated", "results": results }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn enforces_isolated_profile_policy_batch_and_read_limits() {
        let dir = std::env::temp_dir().join(format!("mateone-iso-test-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let mgr = IsolatedBrowserManager::open_beside(&dir.join("local.db"));
        assert!(mgr.user_data_dir().ends_with("browser-isolated-profile"));
        assert!(mgr.cdp_port() >= 1024);

        let policy = BrowserExtPolicy::default();
        assert!(mgr
            .dispatch_action("open", json!({ "url": "file:///etc/passwd" }), &policy, 5_000)
            .await
            .is_err());

        let too_many_steps: Vec<Value> = (0..13).map(|_| json!({ "action": "tabs" })).collect();
        assert!(mgr
            .dispatch_action("batch", json!({ "steps": too_many_steps }), &policy, 5_000)
            .await
            .is_err());

        let too_many_urls: Vec<Value> = (0..5)
            .map(|i| json!(format!("https://example.com/{i}")))
            .collect();
        assert!(mgr
            .dispatch_action("read", json!({ "urls": too_many_urls }), &policy, 5_000)
            .await
            .is_err());

        let nested = vec![json!({ "action": "batch", "payload": { "steps": [] } })];
        assert!(mgr
            .dispatch_action("batch", json!({ "steps": nested }), &policy, 5_000)
            .await
            .is_err());

        assert_eq!(extract_tab_id(&json!({ "tabId": 42 })), Some("42".to_string()));
        assert_eq!(extract_tab_id(&json!({ "tabId": "ABC123" })), Some("ABC123".to_string()));
        assert_eq!(extract_tab_id(&json!({ "tabId": "  " })), None);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
