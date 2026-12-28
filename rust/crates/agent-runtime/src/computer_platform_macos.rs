//! macOS Computer Use driver (JXA + CoreGraphics + screencapture).

use std::process::Command;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde_json::{json, Value};
use uuid::Uuid;

use super::{
    normalize_key_name, prune_old_screenshots, resolve_localized_app_alias, validate_app_arg,
    AxElementBounds, RawAxElement, INLINE_SCREENSHOT_MAX_BYTES, SCREENSHOT_KEEP_COUNT,
};

fn run_jxa(script: &str, envs: &[(&str, String)]) -> Result<String, String> {
    let mut cmd = Command::new("osascript");
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let out = cmd
        .args(["-l", "JavaScript", "-e", script])
        .output()
        .map_err(|e| format!("osascript failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

pub fn frontmost_os_pid() -> Option<u32> {
    let s = "const p = Application('System Events').processes.whose({ frontmost: true }); p.length > 0 ? String(p[0].unixId()) : '';";
    run_jxa(s, &[]).ok()?.trim().parse::<u32>().ok().filter(|&p| p > 0)
}

pub fn list_os_apps() -> Result<Vec<Value>, String> {
    let script = r#"
const se = Application('System Events');
const procs = se.processes.whose({ backgroundOnly: false });
const out = [];
for (let i = 0; i < procs.length; i++) {
  try {
    const p = procs[i];
    out.push({ pid: p.unixId(), name: p.name(), bundleId: p.bundleIdentifier() || '', frontmost: Boolean(p.frontmost()) });
  } catch (e) {}
}
JSON.stringify(out);
"#;
    let txt = run_jxa(script, &[])?;
    Ok(serde_json::from_str(&txt).unwrap_or_default())
}

pub fn list_os_windows(pid_filter: Option<u32>, query: Option<&str>) -> Result<Vec<Value>, String> {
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
        out.push({ pid, windowId: j, appName, title: w.name() || '', bounds: { x: pos[0], y: pos[1], width: sz[0], height: sz[1] }, onScreen: true });
      } catch (e) {}
    }
  } catch (e) {}
}
JSON.stringify(out);
"#;
    let txt = run_jxa(script, &[])?;
    let all: Vec<Value> = serde_json::from_str(&txt).unwrap_or_default();
    Ok(all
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
        .collect())
}

pub fn capture_desktop_png() -> Result<Value, String> {
    let capture_id = Uuid::new_v4().to_string();
    let temp_dir = std::env::temp_dir();
    let out_path = temp_dir.join(format!("mateone-desktop-{}.png", capture_id.replace('-', "")));
    let status = Command::new("screencapture")
        .args(["-x", "-t", "png"])
        .arg(&out_path)
        .status()
        .map_err(|e| format!("screencapture failed: {e}"))?;
    if !status.success() || !out_path.is_file() {
        return Err("screencapture failed (check Screen Recording permission).".to_string());
    }
    prune_old_screenshots(&temp_dir, SCREENSHOT_KEEP_COUNT);
    let bytes = std::fs::read(&out_path).map_err(|e| format!("Failed reading desktop screenshot: {e}"))?;
    let data_base64 = if bytes.len() <= INLINE_SCREENSHOT_MAX_BYTES {
        Some(B64.encode(&bytes))
    } else {
        None
    };
    Ok(json!({
        "ok": true,
        "captureId": capture_id,
        "screenshotPath": out_path.to_string_lossy(),
        "mimeType": "image/png",
        "bytes": bytes.len(),
        "dataBase64": data_base64,
    }))
}

pub fn inspect_window_ax(pid: u32, max_elements: usize) -> Result<Vec<RawAxElement>, String> {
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
    let role = '', label = '', subrole = '', bounds = null;
    try { role = String(el.role() || ''); } catch (e) {}
    try { subrole = String(el.subrole() || ''); } catch (e) {}
    try { label = String(el.title() || el.description() || el.name() || ''); } catch (e) {}
    try {
      const p = el.position();
      const s = el.size();
      if (p && s && Number(s[0]) > 0 && Number(s[1]) > 0) {
        bounds = { x: Number(p[0]), y: Number(p[1]), width: Number(s[0]), height: Number(s[1]) };
      }
    } catch (e) {}
    if (role) out.push({ role, label: label.slice(0, 120), isPassword: subrole === 'AXSecureTextField' || role === 'AXSecureTextField', bounds });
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
    let txt = run_jxa(
        script,
        &[
            ("MATEONE_TARGET_PID", pid.to_string()),
            ("MATEONE_MAX_ELS", max_elements.to_string()),
        ],
    )?;
    let parsed: Vec<Value> = serde_json::from_str(&txt).unwrap_or_default();
    Ok(parsed
        .into_iter()
        .map(|v| RawAxElement {
            role: v.get("role").and_then(|s| s.as_str()).unwrap_or("").to_string(),
            label: v.get("label").and_then(|s| s.as_str()).unwrap_or("").to_string(),
            is_password: v.get("isPassword").and_then(|b| b.as_bool()).unwrap_or(false),
            bounds: v
                .get("bounds")
                .and_then(|b| serde_json::from_value::<AxElementBounds>(b.clone()).ok()),
        })
        .collect())
}

pub fn launch_os_app(name: Option<&str>, bundle_id: Option<&str>) -> Result<Value, String> {
    if let Some(bid) = bundle_id {
        let safe = validate_app_arg(bid)?;
        let status = Command::new("open")
            .args(["-b", safe])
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
            .args(["-a", safe])
            .status()
            .map_err(|e| format!("open -a failed: {e}"))?;
        if status.success() {
            return Ok(json!({ "ok": true, "name": safe }));
        }
        if let Some(alias) = resolve_localized_app_alias(safe) {
            if alias != safe {
                let retry = Command::new("open")
                    .args(["-a", alias])
                    .status()
                    .map_err(|e| format!("open -a failed: {e}"))?;
                if retry.success() {
                    return Ok(json!({ "ok": true, "name": alias }));
                }
            }
        }
        return Err(format!("Failed to launch app '{safe}'."));
    }
    Err("INVALID_REQUEST: provide 'name' or 'bundleId'.".to_string())
}

pub fn perform_os_pointer(action: &str, x: f64, y: f64, to_x: f64, to_y: f64) -> Result<Value, String> {
    let (x, y) = (x.clamp(0.0, 16_384.0), y.clamp(0.0, 16_384.0));
    let (to_x, to_y) = (to_x.clamp(0.0, 16_384.0), to_y.clamp(0.0, 16_384.0));
    let script = r#"
ObjC.import('stdlib'); ObjC.import('CoreGraphics');
const act = $.getenv('MATEONE_PTR_ACT');
const x = Number($.getenv('MATEONE_PTR_X')), y = Number($.getenv('MATEONE_PTR_Y'));
const tx = Number($.getenv('MATEONE_PTR_TX')), ty = Number($.getenv('MATEONE_PTR_TY'));
const post = (ev) => { $.CGEventPost($.kCGHIDEventTap, ev); };
const clickBtn = (downT, upT, btn, clicks) => {
  for (let i = 1; i <= clicks; i++) {
    const d = $.CGEventCreateMouseEvent(null, downT, { x, y }, btn);
    $.CGEventSetIntegerValueField(d, $.kCGMouseEventClickState, i); post(d);
    const u = $.CGEventCreateMouseEvent(null, upT, { x, y }, btn);
    $.CGEventSetIntegerValueField(u, $.kCGMouseEventClickState, i); post(u);
  }
};
if (act === 'right_click') clickBtn($.kCGEventRightMouseDown, $.kCGEventRightMouseUp, $.kCGMouseButtonRight, 1);
else if (act === 'double_click') clickBtn($.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp, $.kCGMouseButtonLeft, 2);
else if (act === 'drag') {
  post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, { x, y }, $.kCGMouseButtonLeft));
  post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, { x: tx, y: ty }, $.kCGMouseButtonLeft));
  post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, { x: tx, y: ty }, $.kCGMouseButtonLeft));
} else clickBtn($.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp, $.kCGMouseButtonLeft, 1);
'ok';
"#;
    let _ = run_jxa(
        script,
        &[
            ("MATEONE_PTR_ACT", action.to_string()),
            ("MATEONE_PTR_X", format!("{x:.2}")),
            ("MATEONE_PTR_Y", format!("{y:.2}")),
            ("MATEONE_PTR_TX", format!("{to_x:.2}")),
            ("MATEONE_PTR_TY", format!("{to_y:.2}")),
        ],
    )?;
    Ok(json!({ "ok": true, "action": action, "x": x, "y": y }))
}

pub fn perform_os_type_text(text: &str) -> Result<(), String> {
    let _ = run_jxa(
        "ObjC.import('stdlib'); Application('System Events').keystroke($.getenv('MATEONE_INPUT_TEXT')); 'ok';",
        &[("MATEONE_INPUT_TEXT", text.to_string())],
    )?;
    Ok(())
}

pub fn perform_os_key_press(key: &str) -> Result<(), String> {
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
        let _ = run_jxa(&format!("Application('System Events').keyCode({kc}); 'ok';"), &[])?;
        return Ok(());
    }
    perform_os_type_text(key)
}

pub fn perform_os_hotkey(keys: &[String]) -> Result<(), String> {
    let (mut mods, mut primary) = (Vec::new(), "");
    for k in keys {
        match normalize_key_name(k).as_str() {
            "cmd" => mods.push("command down"),
            "ctrl" => mods.push("control down"),
            "alt" => mods.push("option down"),
            "shift" => mods.push("shift down"),
            _ => primary = k.as_str(),
        }
    }
    if primary.is_empty() {
        return Err("INVALID_REQUEST: hotkey missing primary key.".to_string());
    }
    let script = "ObjC.import('stdlib'); Application('System Events').keystroke($.getenv('MATEONE_HK_KEY'), { using: $.getenv('MATEONE_HK_MODS').split(',').filter(Boolean) }); 'ok';";
    let _ = run_jxa(
        script,
        &[
            ("MATEONE_HK_KEY", primary.to_string()),
            ("MATEONE_HK_MODS", mods.join(",")),
        ],
    )?;
    Ok(())
}

pub fn perform_os_scroll(delta_y: i32) -> Result<(), String> {
    let clamped = delta_y.clamp(-5000, 5000);
    let script = "ObjC.import('stdlib'); ObjC.import('CoreGraphics'); $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitPixel, 1, Number($.getenv('MATEONE_SCROLL_DY')))); 'ok';";
    let _ = run_jxa(script, &[("MATEONE_SCROLL_DY", clamped.to_string())])?;
    Ok(())
}

pub fn bring_os_pid_front(pid: u32) -> Result<(), String> {
    let script = "ObjC.import('stdlib'); const m = Application('System Events').processes.whose({ unixId: Number($.getenv('MATEONE_TARGET_PID')) }); if (m.length > 0) m[0].frontmost = true; 'ok';";
    let _ = run_jxa(script, &[("MATEONE_TARGET_PID", pid.to_string())])?;
    Ok(())
}

pub fn set_os_window_frame(pid: u32, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    let script = r#"
ObjC.import('stdlib');
const m = Application('System Events').processes.whose({ unixId: Number($.getenv('MATEONE_TARGET_PID')) });
if (m.length > 0 && m[0].windows().length > 0) {
  const win = m[0].windows()[0];
  win.position = [Number($.getenv('MATEONE_WX')), Number($.getenv('MATEONE_WY'))];
  win.size = [Number($.getenv('MATEONE_WW')), Number($.getenv('MATEONE_WH'))];
}
'ok';
"#;
    let _ = run_jxa(
        script,
        &[
            ("MATEONE_TARGET_PID", pid.to_string()),
            ("MATEONE_WX", x.to_string()),
            ("MATEONE_WY", y.to_string()),
            ("MATEONE_WW", w.to_string()),
            ("MATEONE_WH", h.to_string()),
        ],
    )?;
    Ok(())
}
