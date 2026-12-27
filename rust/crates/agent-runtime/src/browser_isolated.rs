//! Isolated Chrome / Edge / Chromium CDP backend for MateOne Browser Use.
//!
//! Launches a dedicated browser instance with an isolated user-data-dir so agent
//! sessions never touch the user's daily browser profile. Reuses `browser_ext`'s
//! URL allowlist, domain policy, post-execution redirect guard, credential redaction,
//! and output truncation helpers so all browser backends share identical security rules.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use futures::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Mutex;
use tokio_tungstenite::tungstenite::Message as WsMessage;

use crate::browser_ext::{
    enforce_post_exec_policy, validate_action_and_url, BrowserExtPolicy,
};

const DEFAULT_CDP_PORT: u16 = 19_222;
const MAX_BATCH_STEPS: usize = 12;
const MAX_READ_URLS: usize = 4;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBinaryInfo {
    pub executable_path: String,
    pub browser_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IsolatedBrowserStatus {
    pub installed: bool,
    pub executable_path: Option<String>,
    pub browser_name: Option<String>,
    pub running: bool,
    pub pid: Option<u32>,
    pub cdp_port: u16,
    pub user_data_dir: String,
    pub tab_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
struct CdpTarget {
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    url: String,
    #[serde(rename = "type", default)]
    target_type: String,
    #[serde(rename = "webSocketDebuggerUrl", default)]
    ws_url: String,
}

pub fn discover_browser_executable() -> Option<BrowserBinaryInfo> {
    if let Ok(explicit) = std::env::var("MATEONE_BROWSER_EXECUTABLE") {
        let p = PathBuf::from(explicit.trim());
        if p.is_file() {
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Chrome")
                .to_string();
            return Some(BrowserBinaryInfo {
                executable_path: p.to_string_lossy().to_string(),
                browser_name: name,
            });
        }
    }

    let candidates: &[(&str, &str)] = if cfg!(target_os = "macos") {
        &[
            ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "Google Chrome"),
            ("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "Microsoft Edge"),
            ("/Applications/Chromium.app/Contents/MacOS/Chromium", "Chromium"),
            ("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", "Brave"),
        ]
    } else if cfg!(target_os = "windows") {
        &[
            (r"C:\Program Files\Google\Chrome\Application\chrome.exe", "Google Chrome"),
            (r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe", "Google Chrome"),
            (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "Microsoft Edge"),
            (r"C:\Program Files\Microsoft\Edge\Application\msedge.exe", "Microsoft Edge"),
        ]
    } else {
        &[
            ("/usr/bin/google-chrome", "Google Chrome"),
            ("/usr/bin/google-chrome-stable", "Google Chrome"),
            ("/usr/bin/chromium", "Chromium"),
            ("/usr/bin/chromium-browser", "Chromium"),
            ("/usr/bin/microsoft-edge", "Microsoft Edge"),
        ]
    };

    for (path, label) in candidates {
        if Path::new(path).is_file() {
            return Some(BrowserBinaryInfo {
                executable_path: (*path).to_string(),
                browser_name: (*label).to_string(),
            });
        }
    }
    None
}

fn cdp_snapshot_script(max_chars: usize, max_elements: usize) -> String {
    format!(
        r#"(() => {{
  const maxChars = {max_chars};
  const maxElements = {max_elements};
  const sel = 'a[href],button,input,select,textarea,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="tab"],[contenteditable="true"]';
  const elements = [];
  const seen = new Set();
  let refNum = 1;
  const isVisible = (el) => {{
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }};
  const walk = (root) => {{
    if (!root || elements.length >= maxElements) return;
    let nodes = [];
    try {{ nodes = root.querySelectorAll(sel); }} catch {{ return; }}
    for (const el of nodes) {{
      if (elements.length >= maxElements) break;
      if (seen.has(el) || !isVisible(el)) continue;
      seen.add(el);
      const ref = 'e' + (refNum++);
      try {{ el.setAttribute('data-mateone-ref', ref); }} catch {{}}
      const tag = (el.tagName || '').toLowerCase();
      const type = el.getAttribute?.('type') || undefined;
      const label = (el.getAttribute?.('aria-label') || el.innerText || el.textContent || el.getAttribute?.('placeholder') || el.getAttribute?.('name') || el.id || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      elements.push({{ ref, tag, role: el.getAttribute?.('role') || undefined, type, label, href: tag === 'a' ? (el.getAttribute?.('href') || undefined) : undefined }});
    }}
    let all = [];
    try {{ all = root.querySelectorAll('*'); }} catch {{ return; }}
    for (const el of all) {{
      if (elements.length >= maxElements) break;
      if (el.shadowRoot) walk(el.shadowRoot);
    }}
  }};
  walk(document);
  const rawText = (document.body?.innerText || '').replace(/\n{{3,}}/g, '\n\n').trim();
  const truncated = rawText.length > maxChars;
  return {{
    ok: true,
    url: location.href,
    title: document.title,
    elements,
    text: truncated ? rawText.slice(0, maxChars) : rawText,
    truncated,
    loginWall: {{
      hasPasswordField: Boolean(document.querySelector('input[type="password"]')),
      hasOtpField: Boolean(document.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="2fa" i]'))
    }}
  }};
}})()"#
    )
}

fn cdp_act_script(payload_json: &str) -> String {
    format!(
        r#"(() => {{
  const spec = {payload_json};
  const findTarget = (ref, selector) => {{
    if (ref) {{
      const hit = document.querySelector('[data-mateone-ref="' + CSS.escape(ref) + '"]');
      if (hit) return hit;
    }}
    if (selector) return document.querySelector(selector);
    return null;
  }};
  const kind = String(spec.kind || 'click').toLowerCase();
  if (kind === 'scroll') {{
    const dy = Number.isFinite(Number(spec.deltaY)) ? Number(spec.deltaY) : 500;
    window.scrollBy({{ top: dy, behavior: 'auto' }});
    return {{ ok: true, kind, scrollY: window.scrollY, url: location.href, title: document.title }};
  }}
  const el = findTarget(spec.ref, spec.selector);
  if (!el) return {{ ok: false, error: 'ELEMENT_NOT_FOUND', message: 'Element not found' }};
  el.scrollIntoView?.({{ block: 'center', inline: 'nearest' }});
  if (kind === 'click') {{ el.focus?.(); el.click(); return {{ ok: true, kind, url: location.href, title: document.title }}; }}
  if (kind === 'hover') {{ el.dispatchEvent(new MouseEvent('mouseover', {{ bubbles: true }})); return {{ ok: true, kind, url: location.href, title: document.title }}; }}
  if (kind === 'type') {{
    const val = String(spec.text ?? '');
    el.focus?.();
    if ('value' in el) {{ el.value = val; el.dispatchEvent(new Event('input', {{ bubbles: true }})); el.dispatchEvent(new Event('change', {{ bubbles: true }})); }}
    else if (el.isContentEditable) {{ el.textContent = val; el.dispatchEvent(new Event('input', {{ bubbles: true }})); }}
    if (spec.submit && el.form && typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
    return {{ ok: true, kind, typedLength: val.length, url: location.href, title: document.title }};
  }}
  if (kind === 'press') {{
    const key = String(spec.key || 'Enter');
    el.focus?.();
    el.dispatchEvent(new KeyboardEvent('keydown', {{ key, bubbles: true }}));
    el.dispatchEvent(new KeyboardEvent('keyup', {{ key, bubbles: true }}));
    if (key === 'Enter' && el.form && typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
    return {{ ok: true, kind, key, url: location.href, title: document.title }};
  }}
  if (kind === 'select') {{
    if ((el.tagName || '').toLowerCase() !== 'select') return {{ ok: false, error: 'NOT_A_SELECT' }};
    el.value = String(spec.value ?? '');
    el.dispatchEvent(new Event('input', {{ bubbles: true }}));
    el.dispatchEvent(new Event('change', {{ bubbles: true }}));
    return {{ ok: true, kind, value: el.value, url: location.href, title: document.title }};
  }}
  return {{ ok: false, error: 'UNSUPPORTED_ACTION', message: 'Unsupported action kind: ' + kind }};
}})()"#
    )
}

fn cdp_extract_script(payload_json: &str) -> String {
    format!(
        r#"(() => {{
  const spec = {payload_json};
  const fields = spec.fields && typeof spec.fields === 'object' ? spec.fields : {{}};
  const readField = (scope, fSpec) => {{
    const sel = typeof fSpec === 'string' ? fSpec : fSpec?.selector;
    const attr = typeof fSpec === 'object' ? fSpec?.attr : null;
    if (!sel) return null;
    const n = scope.querySelector(sel);
    if (!n) return null;
    return attr ? n.getAttribute(attr) : (n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim();
  }};
  if (spec.multiple && spec.selector) {{
    const rows = [...document.querySelectorAll(spec.selector)].slice(0, 100);
    return {{ ok: true, url: location.href, title: document.title, records: rows.map((r) => {{ const rec = {{}}; for (const [k, f] of Object.entries(fields)) rec[k] = readField(r, f); return rec; }}) }};
  }}
  const record = {{}};
  for (const [k, f] of Object.entries(fields)) record[k] = readField(document, f);
  return {{ ok: true, url: location.href, title: document.title, record }};
}})()"#
    )
}

fn url_encode_query(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub struct IsolatedBrowserManager {
    user_data_dir: PathBuf,
    cdp_port: u16,
    http: reqwest::Client,
    child: Mutex<Option<Child>>,
}

impl IsolatedBrowserManager {
    pub fn open_beside(db_path: &Path) -> Self {
        let user_data_dir = db_path.with_file_name("browser-isolated-profile");
        let cdp_port = std::env::var("MATEONE_ISOLATED_CDP_PORT")
            .ok()
            .and_then(|s| s.trim().parse::<u16>().ok())
            .filter(|p| *p >= 1024)
            .unwrap_or(DEFAULT_CDP_PORT);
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
        let url = format!("{}/json/version", self.cdp_base());
        self.http
            .get(url)
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
    }

    async fn list_page_targets(&self) -> Result<Vec<CdpTarget>, String> {
        let url = format!("{}/json/list", self.cdp_base());
        let resp = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|e| format!("Failed to reach isolated browser CDP: {e}"))?;
        let targets: Vec<CdpTarget> = resp
            .json()
            .await
            .map_err(|e| format!("Invalid CDP target list: {e}"))?;
        Ok(targets
            .into_iter()
            .filter(|t| t.target_type == "page")
            .collect())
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

    async fn cdp_call(
        &self,
        ws_url: &str,
        method: &str,
        params: Value,
        timeout_ms: u64,
    ) -> Result<Value, String> {
        let clamped = timeout_ms.clamp(1_000, 30_000);
        tokio::time::timeout(Duration::from_millis(clamped), async {
            let (mut ws, _) = tokio_tungstenite::connect_async(ws_url)
                .await
                .map_err(|e| format!("CDP WebSocket connect failed: {e}"))?;
            let msg = json!({
                "id": 1,
                "method": method,
                "params": params,
            });
            ws.send(WsMessage::Text(msg.to_string().into()))
                .await
                .map_err(|e| format!("CDP send failed: {e}"))?;

            while let Some(Ok(frame)) = ws.next().await {
                if let WsMessage::Text(txt) = frame {
                    let Ok(val) = serde_json::from_str::<Value>(&txt) else {
                        continue;
                    };
                    if val.get("id").and_then(|v| v.as_u64()) == Some(1) {
                        let _ = ws.close(None).await;
                        if let Some(err) = val.get("error") {
                            return Err(format!("CDP error: {err}"));
                        }
                        return Ok(val.get("result").cloned().unwrap_or(Value::Null));
                    }
                }
            }
            Err("CDP WebSocket closed before response.".to_string())
        })
        .await
        .map_err(|_| format!("CDP call '{method}' timed out after {clamped}ms."))?
    }

    async fn resolve_target(&self, tab_id: Option<&str>) -> Result<CdpTarget, String> {
        let pages = self.list_page_targets().await?;
        if let Some(id) = tab_id.map(str::trim).filter(|s| !s.is_empty()) {
            return pages
                .into_iter()
                .find(|t| t.id == id)
                .ok_or_else(|| format!("Isolated browser tab '{id}' not found."));
        }
        pages
            .into_iter()
            .last()
            .ok_or_else(|| "No pages open in isolated browser. Call browser_open first.".to_string())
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

        if matches!(action, "open" | "tabs") && !self.is_cdp_alive().await {
            if action == "open" {
                let _ = self.start(false).await?;
            } else {
                return Ok(json!({ "ok": true, "backend": "isolated", "tabs": [] }));
            }
        }

        let raw_result = match action {
            "tabs" => {
                let pages = self.list_page_targets().await?;
                let tabs: Vec<Value> = pages
                    .into_iter()
                    .map(|p| {
                        json!({
                            "id": p.id,
                            "title": p.title,
                            "url": p.url,
                            "active": true,
                            "owner": "mateone",
                        })
                    })
                    .collect();
                json!({ "ok": true, "backend": "isolated", "tabs": tabs })
            }
            "open" => {
                let url = target_url.unwrap_or("about:blank");
                let endpoint = format!("{}/json/new?{}", self.cdp_base(), url_encode_query(url));
                let resp = self
                    .http
                    .put(endpoint)
                    .send()
                    .await
                    .map_err(|e| format!("Failed to open isolated tab: {e}"))?;
                let t: CdpTarget = resp
                    .json()
                    .await
                    .map_err(|e| format!("Invalid CDP new-tab response: {e}"))?;
                tokio::time::sleep(Duration::from_millis(600)).await;
                json!({
                    "ok": true,
                    "backend": "isolated",
                    "tabId": t.id,
                    "url": t.url,
                    "title": t.title,
                    "owner": "mateone",
                })
            }
            "focus" => {
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let _ = self
                    .http
                    .get(format!("{}/json/activate/{}", self.cdp_base(), tab.id))
                    .send()
                    .await;
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id })
            }
            "close" => {
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let _ = self
                    .http
                    .get(format!("{}/json/close/{}", self.cdp_base(), tab.id))
                    .send()
                    .await;
                json!({ "ok": true, "backend": "isolated", "closedTabId": tab.id })
            }
            "navigate" => {
                let url = target_url.unwrap_or("");
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let _ = self
                    .cdp_call(&tab.ws_url, "Page.navigate", json!({ "url": url }), timeout_ms)
                    .await?;
                tokio::time::sleep(Duration::from_millis(600)).await;
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id, "url": url })
            }
            "snapshot" => {
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let max_chars = payload.get("maxChars").and_then(|v| v.as_u64()).unwrap_or(12_000).clamp(500, 30_000) as usize;
                let max_els = payload.get("maxElements").and_then(|v| v.as_u64()).unwrap_or(120).clamp(10, 200) as usize;
                let res = self
                    .cdp_call(
                        &tab.ws_url,
                        "Runtime.evaluate",
                        json!({ "expression": cdp_snapshot_script(max_chars, max_els), "returnByValue": true }),
                        timeout_ms,
                    )
                    .await?;
                res.pointer("/result/value")
                    .cloned()
                    .unwrap_or_else(|| json!({ "ok": false, "error": "EMPTY_SNAPSHOT" }))
            }
            "act" | "click" | "type" | "press" | "select" | "hover" | "scroll" => {
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let mut spec = payload.clone();
                if action != "act" {
                    if let Some(obj) = spec.as_object_mut() {
                        obj.insert("kind".to_string(), Value::String(action.to_string()));
                    }
                }
                let encoded = serde_json::to_string(&spec).unwrap_or_else(|_| "{}".to_string());
                let res = self
                    .cdp_call(
                        &tab.ws_url,
                        "Runtime.evaluate",
                        json!({ "expression": cdp_act_script(&encoded), "returnByValue": true }),
                        timeout_ms,
                    )
                    .await?;
                res.pointer("/result/value")
                    .cloned()
                    .unwrap_or_else(|| json!({ "ok": false, "error": "ACTION_FAILED" }))
            }
            "extract" => {
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let encoded = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
                let res = self
                    .cdp_call(
                        &tab.ws_url,
                        "Runtime.evaluate",
                        json!({ "expression": cdp_extract_script(&encoded), "returnByValue": true }),
                        timeout_ms,
                    )
                    .await?;
                res.pointer("/result/value")
                    .cloned()
                    .unwrap_or_else(|| json!({ "ok": false, "error": "EMPTY_EXTRACT" }))
            }
            "evaluate" => {
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let script = payload
                    .get("script")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "INVALID_SCRIPT: script is required".to_string())?;
                let res = self
                    .cdp_call(
                        &tab.ws_url,
                        "Runtime.evaluate",
                        json!({ "expression": script, "returnByValue": true, "awaitPromise": true }),
                        timeout_ms,
                    )
                    .await?;
                let val = res.pointer("/result/value").cloned().unwrap_or(Value::Null);
                json!({ "ok": true, "backend": "isolated", "tabId": tab.id, "value": val })
            }
            "screenshot" => {
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let res = self
                    .cdp_call(&tab.ws_url, "Page.captureScreenshot", json!({ "format": "png" }), timeout_ms)
                    .await?;
                let data = res.get("data").and_then(|v| v.as_str()).unwrap_or("");
                json!({
                    "ok": true,
                    "backend": "isolated",
                    "tabId": tab.id,
                    "mimeType": "image/png",
                    "dataUrl": format!("data:image/png;base64,{data}"),
                })
            }
            "pdf" => {
                let tab = self.resolve_target(payload.get("tabId").and_then(|v| v.as_str())).await?;
                let res = self
                    .cdp_call(&tab.ws_url, "Page.printToPDF", json!({ "printBackground": true }), timeout_ms)
                    .await?;
                let data = res.get("data").and_then(|v| v.as_str()).unwrap_or("");
                json!({
                    "ok": true,
                    "backend": "isolated",
                    "tabId": tab.id,
                    "mimeType": "application/pdf",
                    "data": data,
                    "bytes": data.len() * 3 / 4,
                })
            }
            "wait" => {
                let ms = payload.get("waitMs").or_else(|| payload.get("timeMs")).and_then(|v| v.as_u64()).unwrap_or(1000).clamp(50, 15_000);
                tokio::time::sleep(Duration::from_millis(ms)).await;
                json!({ "ok": true, "backend": "isolated", "waitedMs": ms })
            }
            other => return Err(format!("UNSUPPORTED_ACTION: Isolated browser does not support '{other}' yet.")),
        };

        Ok(enforce_post_exec_policy(action, raw_result, policy))
    }

    async fn run_read(
        &self,
        payload: Value,
        policy: &BrowserExtPolicy,
        timeout_ms: u64,
    ) -> Result<Value, String> {
        let urls: Vec<String> = if let Some(arr) = payload.get("urls").and_then(|v| v.as_array()) {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        } else if let Some(single) = payload.get("url").and_then(|v| v.as_str()) {
            vec![single.to_string()]
        } else {
            return Err("INVALID_URL: read requires 'url' or 'urls'.".to_string());
        };
        if urls.is_empty() || urls.len() > MAX_READ_URLS {
            return Err(format!(
                "INVALID_REQUEST: read supports between 1 and {MAX_READ_URLS} URLs."
            ));
        }
        for u in &urls {
            validate_action_and_url("open", Some(u), policy)?;
        }
        let _ = self.start(true).await?;
        let mut pages = Vec::with_capacity(urls.len());
        let max_chars = payload
            .get("maxChars")
            .and_then(|v| v.as_u64())
            .unwrap_or(8_000)
            .clamp(500, 20_000);
        for u in urls {
            let opened = Box::pin(self.dispatch_action("open", json!({ "url": u }), policy, timeout_ms)).await?;
            let tab_id = opened.get("tabId").and_then(|v| v.as_str()).map(str::to_string);
            let snap = Box::pin(self.dispatch_action(
                "snapshot",
                json!({ "tabId": tab_id, "maxChars": max_chars }),
                policy,
                timeout_ms,
            ))
            .await?;
            if let Some(tid) = tab_id {
                let _ = Box::pin(self.dispatch_action("close", json!({ "tabId": tid }), policy, timeout_ms)).await;
            }
            pages.push(snap);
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
            return Err(format!(
                "INVALID_REQUEST: batch supports between 1 and {MAX_BATCH_STEPS} steps."
            ));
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

        let _ = std::fs::remove_dir_all(&dir);
    }
}
