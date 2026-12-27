//! Chrome/Edge binary discovery and low-level CDP HTTP/WebSocket transport helpers.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use futures::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::Message as WsMessage;

use crate::browser_isolated_scripts::cdp_observer_init_script;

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
pub struct CdpTarget {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub url: String,
    #[serde(rename = "type", default)]
    pub target_type: String,
    #[serde(rename = "webSocketDebuggerUrl", default)]
    pub ws_url: String,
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
            (r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe", "Brave"),
        ]
    } else {
        &[
            ("/usr/bin/google-chrome", "Google Chrome"),
            ("/usr/bin/google-chrome-stable", "Google Chrome"),
            ("/usr/bin/chromium", "Chromium"),
            ("/usr/bin/chromium-browser", "Chromium"),
            ("/usr/bin/microsoft-edge", "Microsoft Edge"),
            ("/usr/bin/brave-browser", "Brave"),
            ("/snap/bin/chromium", "Chromium"),
            ("/var/lib/flatpak/exports/bin/com.google.Chrome", "Google Chrome"),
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

    if cfg!(target_os = "windows") {
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            let base = PathBuf::from(local_app);
            for (rel, label) in [
                (r"Google\Chrome\Application\chrome.exe", "Google Chrome"),
                (r"Microsoft\Edge\Application\msedge.exe", "Microsoft Edge"),
                (r"BraveSoftware\Brave-Browser\Application\brave.exe", "Brave"),
            ] {
                let p = base.join(rel);
                if p.is_file() {
                    return Some(BrowserBinaryInfo {
                        executable_path: p.to_string_lossy().to_string(),
                        browser_name: label.to_string(),
                    });
                }
            }
        }
        for (bin, label) in [("chrome", "Google Chrome"), ("msedge", "Microsoft Edge"), ("brave", "Brave")] {
            if let Some(p) = crate::computer_platform::find_in_path(bin) {
                return Some(BrowserBinaryInfo {
                    executable_path: p.to_string_lossy().to_string(),
                    browser_name: label.to_string(),
                });
            }
        }
    } else if cfg!(not(target_os = "macos")) {
        for (bin, label) in [
            ("google-chrome", "Google Chrome"),
            ("google-chrome-stable", "Google Chrome"),
            ("chromium", "Chromium"),
            ("chromium-browser", "Chromium"),
            ("microsoft-edge", "Microsoft Edge"),
            ("brave-browser", "Brave"),
        ] {
            if let Some(p) = crate::computer_platform::find_in_path(bin) {
                return Some(BrowserBinaryInfo {
                    executable_path: p.to_string_lossy().to_string(),
                    browser_name: label.to_string(),
                });
            }
        }
    }
    None
}

pub fn url_encode_query(s: &str) -> String {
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

pub fn extract_tab_id(payload: &Value) -> Option<String> {
    let v = payload.get("tabId")?;
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    } else if let Some(n) = v.as_u64() {
        return Some(n.to_string());
    } else if let Some(n) = v.as_i64() {
        return Some(n.to_string());
    }
    None
}

pub async fn cdp_send<S>(ws: &mut S, id: u64, method: &str, params: Value) -> Result<Value, String>
where
    S: SinkExt<WsMessage>
        + StreamExt<Item = Result<WsMessage, tokio_tungstenite::tungstenite::Error>>
        + Unpin,
    S::Error: std::fmt::Display,
{
    let msg = json!({ "id": id, "method": method, "params": params });
    ws.send(WsMessage::Text(msg.to_string().into()))
        .await
        .map_err(|e| format!("CDP send failed: {e}"))?;
    while let Some(Ok(frame)) = ws.next().await {
        if let WsMessage::Text(txt) = frame {
            let Ok(val) = serde_json::from_str::<Value>(&txt) else {
                continue;
            };
            if val.get("id").and_then(|v| v.as_u64()) == Some(id) {
                if let Some(err) = val.get("error") {
                    return Err(format!("CDP error: {err}"));
                }
                return Ok(val.get("result").cloned().unwrap_or(Value::Null));
            }
        }
    }
    Err("CDP WebSocket closed before response.".to_string())
}

pub async fn cdp_call(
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
        let res = cdp_send(&mut ws, 1, method, params).await;
        let _ = ws.close(None).await;
        res
    })
    .await
    .map_err(|_| format!("CDP call '{method}' timed out after {clamped}ms."))?
}

pub async fn navigate_and_wait_ready(
    ws_url: &str,
    url: &str,
    timeout_ms: u64,
) -> Result<(String, String), String> {
    let clamped = timeout_ms.clamp(1_000, 30_000);
    tokio::time::timeout(Duration::from_millis(clamped), async {
        let (mut ws, _) = tokio_tungstenite::connect_async(ws_url)
            .await
            .map_err(|e| format!("CDP WebSocket connect failed: {e}"))?;
        let _ = cdp_send(&mut ws, 1, "Page.enable", json!({})).await;
        let _ = cdp_send(
            &mut ws,
            2,
            "Page.addScriptToEvaluateOnNewDocument",
            json!({ "source": cdp_observer_init_script() }),
        )
        .await;
        let _ = cdp_send(&mut ws, 3, "Page.navigate", json!({ "url": url })).await?;

        let deadline = Instant::now() + Duration::from_secs(8);
        let mut next_id = 4u64;
        let mut final_url = url.to_string();
        let mut final_title = String::new();
        while Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let probe = cdp_send(
                &mut ws,
                next_id,
                "Runtime.evaluate",
                json!({
                    "expression": "({ state: document.readyState, url: location.href, title: document.title })",
                    "returnByValue": true
                }),
            )
            .await;
            next_id += 1;
            if let Ok(val) = probe {
                if let Some(obj) = val.pointer("/result/value") {
                    if let Some(u) = obj.get("url").and_then(|v| v.as_str()) {
                        if u != "about:blank" {
                            final_url = u.to_string();
                        }
                    }
                    if let Some(t) = obj.get("title").and_then(|v| v.as_str()) {
                        final_title = t.to_string();
                    }
                    if obj.get("state").and_then(|v| v.as_str()) == Some("complete")
                        && final_url != "about:blank"
                    {
                        break;
                    }
                }
            }
        }
        let _ = cdp_send(
            &mut ws,
            next_id,
            "Runtime.evaluate",
            json!({ "expression": cdp_observer_init_script(), "returnByValue": true }),
        )
        .await;
        let _ = ws.close(None).await;
        Ok((final_url, final_title))
    })
    .await
    .map_err(|_| format!("Navigation to '{url}' timed out after {clamped}ms."))?
}

pub async fn dispatch_mouse_click(
    ws_url: &str,
    x: f64,
    y: f64,
    button: &str,
    double_click: bool,
    timeout_ms: u64,
) -> Result<Value, String> {
    let clamped = timeout_ms.clamp(1_000, 30_000);
    let btn = match button.to_ascii_lowercase().as_str() {
        "right" => "right",
        "middle" => "middle",
        _ => "left",
    };
    let clicks = if double_click { 2 } else { 1 };
    tokio::time::timeout(Duration::from_millis(clamped), async {
        let (mut ws, _) = tokio_tungstenite::connect_async(ws_url)
            .await
            .map_err(|e| format!("CDP WebSocket connect failed: {e}"))?;
        for c in 1..=clicks {
            let _ = cdp_send(&mut ws, (c * 2 - 1) as u64, "Input.dispatchMouseEvent", json!({
                "type": "mousePressed", "x": x, "y": y, "button": btn, "clickCount": c
            })).await?;
            let _ = cdp_send(&mut ws, (c * 2) as u64, "Input.dispatchMouseEvent", json!({
                "type": "mouseReleased", "x": x, "y": y, "button": btn, "clickCount": c
            })).await?;
        }
        let _ = ws.close(None).await;
        Ok(json!({ "ok": true, "kind": "clickCoords", "x": x, "y": y, "button": btn }))
    })
    .await
    .map_err(|_| format!("CDP clickCoords timed out after {clamped}ms."))?
}

pub async fn dispatch_mouse_drag(
    ws_url: &str,
    sx: f64,
    sy: f64,
    ex: f64,
    ey: f64,
    timeout_ms: u64,
) -> Result<Value, String> {
    let clamped = timeout_ms.clamp(1_000, 30_000);
    tokio::time::timeout(Duration::from_millis(clamped), async {
        let (mut ws, _) = tokio_tungstenite::connect_async(ws_url)
            .await
            .map_err(|e| format!("CDP WebSocket connect failed: {e}"))?;
        let _ = cdp_send(&mut ws, 1, "Input.dispatchMouseEvent", json!({
            "type": "mousePressed", "x": sx, "y": sy, "button": "left", "clickCount": 1
        })).await?;
        for step in 1..=6 {
            let t = step as f64 / 6.0;
            let _ = cdp_send(&mut ws, 1 + step, "Input.dispatchMouseEvent", json!({
                "type": "mouseMoved", "x": sx + (ex - sx) * t, "y": sy + (ey - sy) * t, "button": "left"
            })).await?;
        }
        let _ = cdp_send(&mut ws, 8, "Input.dispatchMouseEvent", json!({
            "type": "mouseReleased", "x": ex, "y": ey, "button": "left", "clickCount": 1
        })).await?;
        let _ = ws.close(None).await;
        Ok(json!({ "ok": true, "kind": "drag", "from": [sx, sy], "to": [ex, ey] }))
    })
    .await
    .map_err(|_| format!("CDP drag timed out after {clamped}ms."))?
}
