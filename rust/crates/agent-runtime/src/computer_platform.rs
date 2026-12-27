//! Cross-platform OS drivers (macOS / Windows / Linux) for MateOne Computer Use.
//!
//! All user-supplied values pass through `Command::arg` or environment variables —
//! zero shell/script string interpolation.

use std::path::Path;
use std::process::Command;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

const INLINE_SCREENSHOT_MAX_BYTES: usize = 140_000;
const SCREENSHOT_KEEP_COUNT: usize = 5;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AxElementBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone)]
pub struct RawAxElement {
    pub role: String,
    pub label: String,
    pub is_password: bool,
    pub bounds: Option<AxElementBounds>,
}

pub fn normalize_key_name(raw: &str) -> String {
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

pub fn validate_app_arg(value: &str) -> Result<&str, String> {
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

pub fn prune_old_screenshots(dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(std::time::SystemTime, std::path::PathBuf)> = entries
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if !name.starts_with("mateone-desktop-") || !name.ends_with(".png") {
                return None;
            }
            let modified = e.metadata().ok()?.modified().ok()?;
            Some((modified, e.path()))
        })
        .collect();
    if files.len() <= keep {
        return;
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, old_path) in files.into_iter().skip(keep) {
        let _ = std::fs::remove_file(old_path);
    }
}

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "windows")]
fn run_ps(script: &str, envs: &[(&str, String)]) -> Result<String, String> {
    let mut cmd = Command::new("powershell");
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let out = cmd
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .output()
        .map_err(|e| format!("powershell failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

pub fn frontmost_os_pid() -> Option<u32> {
    #[cfg(target_os = "macos")]
    {
        let s = "const p = Application('System Events').processes.whose({ frontmost: true }); p.length > 0 ? String(p[0].unixId()) : '';";
        return run_jxa(s, &[]).ok()?.trim().parse::<u32>().ok().filter(|&p| p > 0);
    }
    #[cfg(target_os = "windows")]
    {
        let s = r#"
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MoFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@
$h = [MoFg]::GetForegroundWindow()
$p = 0
[MoFg]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
Write-Output $p
"#;
        return run_ps(s, &[]).ok()?.trim().parse::<u32>().ok().filter(|&p| p > 0);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let out = Command::new("xdotool").args(["getactivewindow", "getwindowpid"]).output().ok()?;
        if !out.status.success() {
            return None;
        }
        String::from_utf8_lossy(&out.stdout).trim().parse::<u32>().ok().filter(|&p| p > 0)
    }
}

pub fn list_os_apps() -> Result<Vec<Value>, String> {
    #[cfg(target_os = "macos")]
    {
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
        return Ok(serde_json::from_str(&txt).unwrap_or_default());
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
  [PSCustomObject]@{ pid = $_.Id; name = $_.ProcessName; bundleId = $_.Path; frontmost = $false }
} | ConvertTo-Json -Compress
"#;
        let txt = run_ps(script, &[])?;
        let trimmed = txt.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let v: Value = serde_json::from_str(trimmed).unwrap_or(Value::Null);
        return Ok(if let Some(a) = v.as_array() { a.clone() } else if v.is_object() { vec![v] } else { Vec::new() });
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let windows = list_os_windows(None, None)?;
        let mut seen = std::collections::HashSet::new();
        let mut apps = Vec::new();
        for w in windows {
            if let Some(pid) = w.get("pid").and_then(|v| v.as_u64()) {
                if seen.insert(pid) {
                    apps.push(json!({ "pid": pid, "name": w.get("appName").cloned().unwrap_or(json!("")), "bundleId": "", "frontmost": false }));
                }
            }
        }
        Ok(apps)
    }
}

pub fn list_os_windows(pid_filter: Option<u32>, query: Option<&str>) -> Result<Vec<Value>, String> {
    let all: Vec<Value> = {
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
        out.push({ pid, windowId: j, appName, title: w.name() || '', bounds: { x: pos[0], y: pos[1], width: sz[0], height: sz[1] }, onScreen: true });
      } catch (e) {}
    }
  } catch (e) {}
}
JSON.stringify(out);
"#;
            let txt = run_jxa(script, &[])?;
            serde_json::from_str(&txt).unwrap_or_default()
        }
        #[cfg(target_os = "windows")]
        {
            let script = r#"
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
  [PSCustomObject]@{ pid = $_.Id; windowId = 0; appName = $_.ProcessName; title = $_.MainWindowTitle; onScreen = $true }
} | ConvertTo-Json -Compress
"#;
            let txt = run_ps(script, &[])?;
            let trimmed = txt.trim();
            if trimmed.is_empty() {
                Vec::new()
            } else {
                let v: Value = serde_json::from_str(trimmed).unwrap_or(Value::Null);
                if let Some(a) = v.as_array() { a.clone() } else if v.is_object() { vec![v] } else { Vec::new() }
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let out = Command::new("wmctrl")
                .args(["-lpG"])
                .output()
                .map_err(|e| format!("UNAVAILABLE: wmctrl is required on Linux for list_windows ({e})"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            let mut rows = Vec::new();
            for (idx, line) in String::from_utf8_lossy(&out.stdout).lines().enumerate() {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 8 {
                    let pid = parts[2].parse::<u32>().unwrap_or(0);
                    let x = parts[3].parse::<i32>().unwrap_or(0);
                    let y = parts[4].parse::<i32>().unwrap_or(0);
                    let w = parts[5].parse::<i32>().unwrap_or(0);
                    let h = parts[6].parse::<i32>().unwrap_or(0);
                    let title = parts[8..].join(" ");
                    rows.push(json!({
                        "pid": pid,
                        "windowId": idx,
                        "appName": parts[7],
                        "title": title,
                        "bounds": { "x": x, "y": y, "width": w, "height": h },
                        "onScreen": true
                    }));
                }
            }
            rows
        }
    };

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
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$bmp.Save($env:MATEONE_SHOT_PATH, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
"#;
        let _ = run_ps(script, &[("MATEONE_SHOT_PATH", out_path.to_string_lossy().to_string())])?;
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let ok = if std::env::var("WAYLAND_DISPLAY").is_ok() {
            Command::new("grim").arg(&out_path).status().is_ok_and(|s| s.success())
        } else {
            Command::new("scrot").arg(&out_path).status().is_ok_and(|s| s.success())
        };
        if !ok || !out_path.is_file() {
            return Err("UNAVAILABLE: Install grim (Wayland) or scrot (X11) for desktop screenshots.".to_string());
        }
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
        let txt = run_jxa(script, &[("MATEONE_TARGET_PID", pid.to_string()), ("MATEONE_MAX_ELS", max_elements.to_string())])?;
        let parsed: Vec<Value> = serde_json::from_str(&txt).unwrap_or_default();
        return Ok(parsed
            .into_iter()
            .map(|v| {
                let bounds = v.get("bounds").and_then(|b| serde_json::from_value::<AxElementBounds>(b.clone()).ok());
                RawAxElement {
                    role: v.get("role").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                    label: v.get("label").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                    is_password: v.get("isPassword").and_then(|b| b.as_bool()).unwrap_or(false),
                    bounds,
                }
            })
            .collect());
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$targetPid = [int]$env:MATEONE_TARGET_PID
$cap = [int]$env:MATEONE_MAX_ELS
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $targetPid)
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not $win) { '[]'; exit 0 }
$els = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$out = @()
for ($i = 0; $i -lt [Math]::Min($els.Count, $cap); $i++) {
  $c = $els[$i].Current
  $r = $c.BoundingRectangle
  $b = $null
  if ($r.Width -gt 0 -and $r.Height -gt 0 -and -not [double]::IsInfinity($r.X)) {
    $b = @{ x = $r.X; y = $r.Y; width = $r.Width; height = $r.Height }
  }
  $out += [PSCustomObject]@{ role = $c.ControlType.ProgrammaticName; label = ($c.Name + '').Substring(0, [Math]::Min(120, ($c.Name + '').Length)); isPassword = [bool]$c.IsPassword; bounds = $b }
}
$out | ConvertTo-Json -Compress -Depth 4
"#;
        let txt = run_ps(script, &[("MATEONE_TARGET_PID", pid.to_string()), ("MATEONE_MAX_ELS", max_elements.to_string())])?;
        let trimmed = txt.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let v: Value = serde_json::from_str(trimmed).unwrap_or(Value::Null);
        let arr = if let Some(a) = v.as_array() { a.clone() } else if v.is_object() { vec![v] } else { Vec::new() };
        return Ok(arr
            .into_iter()
            .map(|item| RawAxElement {
                role: item.get("role").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                label: item.get("label").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                is_password: item.get("isPassword").and_then(|b| b.as_bool()).unwrap_or(false),
                bounds: item.get("bounds").and_then(|b| serde_json::from_value::<AxElementBounds>(b.clone()).ok()),
            })
            .collect());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (pid, max_elements);
        Ok(Vec::new())
    }
}

pub fn launch_os_app(name: Option<&str>, bundle_id: Option<&str>) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        if let Some(bid) = bundle_id {
            let safe = validate_app_arg(bid)?;
            let status = Command::new("open").args(["-g", "-b", safe]).status().map_err(|e| format!("open -b failed: {e}"))?;
            if !status.success() { return Err(format!("Failed to launch bundle '{safe}'.")); }
            return Ok(json!({ "ok": true, "bundleId": safe }));
        }
        if let Some(n) = name {
            let safe = validate_app_arg(n)?;
            let status = Command::new("open").args(["-g", "-a", safe]).status().map_err(|e| format!("open -a failed: {e}"))?;
            if !status.success() { return Err(format!("Failed to launch app '{safe}'.")); }
            return Ok(json!({ "ok": true, "name": safe }));
        }
        return Err("INVALID_REQUEST: provide 'name' or 'bundleId'.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let target = bundle_id.or(name).ok_or_else(|| "INVALID_REQUEST: provide 'name' or 'bundleId'.".to_string())?;
        let safe = validate_app_arg(target)?;
        let _ = run_ps("Start-Process -FilePath $env:MATEONE_APP_NAME", &[("MATEONE_APP_NAME", safe.to_string())])?;
        return Ok(json!({ "ok": true, "name": safe }));
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let target = bundle_id.or(name).ok_or_else(|| "INVALID_REQUEST: provide 'name' or 'bundleId'.".to_string())?;
        let safe = validate_app_arg(target)?;
        let ok = Command::new("gtk-launch").arg(safe).spawn().is_ok()
            || Command::new("xdg-open").arg(safe).spawn().is_ok();
        if !ok { return Err(format!("UNAVAILABLE: Could not launch '{safe}' via gtk-launch or xdg-open.")); }
        Ok(json!({ "ok": true, "name": safe }))
    }
}

pub fn perform_os_pointer(action: &str, x: f64, y: f64, to_x: f64, to_y: f64) -> Result<Value, String> {
    let (x, y) = (x.clamp(0.0, 16_384.0), y.clamp(0.0, 16_384.0));
    let (to_x, to_y) = (to_x.clamp(0.0, 16_384.0), to_y.clamp(0.0, 16_384.0));
    #[cfg(target_os = "macos")]
    {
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
        let _ = run_jxa(script, &[
            ("MATEONE_PTR_ACT", action.to_string()),
            ("MATEONE_PTR_X", format!("{x:.2}")),
            ("MATEONE_PTR_Y", format!("{y:.2}")),
            ("MATEONE_PTR_TX", format!("{to_x:.2}")),
            ("MATEONE_PTR_TY", format!("{to_y:.2}")),
        ])?;
        return Ok(json!({ "ok": true, "action": action, "x": x, "y": y }));
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
Add-Type @"
using System.Runtime.InteropServices;
public class MoMouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, uint data, System.UIntPtr extra);
}
"@
$x = [int][double]$env:MATEONE_PTR_X; $y = [int][double]$env:MATEONE_PTR_Y
$tx = [int][double]$env:MATEONE_PTR_TX; $ty = [int][double]$env:MATEONE_PTR_TY
[MoMouse]::SetCursorPos($x, $y) | Out-Null
switch ($env:MATEONE_PTR_ACT) {
  'right_click' { [MoMouse]::mouse_event(0x0008,0,0,0,[UIntPtr]::Zero); [MoMouse]::mouse_event(0x0010,0,0,0,[UIntPtr]::Zero) }
  'double_click' { 1..2 | ForEach-Object { [MoMouse]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero); [MoMouse]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero) } }
  'drag' { [MoMouse]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero); [MoMouse]::SetCursorPos($tx,$ty) | Out-Null; [MoMouse]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero) }
  default { [MoMouse]::mouse_event(0x0002,0,0,0,[UIntPtr]::Zero); [MoMouse]::mouse_event(0x0004,0,0,0,[UIntPtr]::Zero) }
}
"#;
        let _ = run_ps(script, &[
            ("MATEONE_PTR_ACT", action.to_string()),
            ("MATEONE_PTR_X", format!("{x:.2}")),
            ("MATEONE_PTR_Y", format!("{y:.2}")),
            ("MATEONE_PTR_TX", format!("{to_x:.2}")),
            ("MATEONE_PTR_TY", format!("{to_y:.2}")),
        ])?;
        return Ok(json!({ "ok": true, "action": action, "x": x, "y": y }));
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let (ix, iy) = ((x as i32).to_string(), (y as i32).to_string());
        let ok = match action {
            "right_click" => Command::new("xdotool").args(["mousemove", &ix, &iy, "click", "3"]).status(),
            "double_click" => Command::new("xdotool").args(["mousemove", &ix, &iy, "click", "--repeat", "2", "1"]).status(),
            "drag" => {
                let (itx, ity) = ((to_x as i32).to_string(), (to_y as i32).to_string());
                Command::new("xdotool").args(["mousemove", &ix, &iy, "mousedown", "1", "mousemove", &itx, &ity, "mouseup", "1"]).status()
            }
            _ => Command::new("xdotool").args(["mousemove", &ix, &iy, "click", "1"]).status(),
        }
        .map_err(|e| format!("UNAVAILABLE: xdotool failed ({e})"))?
        .success();
        if !ok { return Err("xdotool pointer action failed.".to_string()); }
        Ok(json!({ "ok": true, "action": action, "x": x, "y": y }))
    }
}

pub fn perform_os_type_text(text: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let _ = run_jxa("ObjC.import('stdlib'); Application('System Events').keystroke($.getenv('MATEONE_INPUT_TEXT')); 'ok';", &[("MATEONE_INPUT_TEXT", text.to_string())])?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        let _ = run_ps("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait($env:MATEONE_INPUT_TEXT)", &[("MATEONE_INPUT_TEXT", text.to_string())])?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let status = Command::new("xdotool").args(["type", "--clearmodifiers", "--", text]).status().map_err(|e| format!("UNAVAILABLE: xdotool failed ({e})"))?;
        if !status.success() { return Err("xdotool type failed.".to_string()); }
        Ok(())
    }
}

pub fn perform_os_key_press(key: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let code: Option<i32> = match normalize_key_name(key).as_str() {
            "enter" => Some(36), "tab" => Some(48), "space" => Some(49), "del" | "backspace" => Some(51),
            "esc" => Some(53), "left" => Some(123), "right" => Some(124), "down" => Some(125), "up" => Some(126),
            _ => None,
        };
        if let Some(kc) = code {
            let _ = run_jxa(&format!("Application('System Events').keyCode({kc}); 'ok';"), &[])?;
            return Ok(());
        }
        return perform_os_type_text(key);
    }
    #[cfg(target_os = "windows")]
    {
        let mapped = match normalize_key_name(key).as_str() {
            "enter" => "{ENTER}", "tab" => "{TAB}", "space" => " ", "del" | "backspace" => "{BS}",
            "esc" => "{ESC}", "left" => "{LEFT}", "right" => "{RIGHT}", "down" => "{DOWN}", "up" => "{UP}",
            _ => key,
        };
        return perform_os_type_text(mapped);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let mapped = match normalize_key_name(key).as_str() {
            "enter" => "Return", "tab" => "Tab", "space" => "space", "del" | "backspace" => "BackSpace",
            "esc" => "Escape", "left" => "Left", "right" => "Right", "down" => "Down", "up" => "Up",
            _ => key,
        };
        let status = Command::new("xdotool").args(["key", "--", mapped]).status().map_err(|e| format!("UNAVAILABLE: xdotool failed ({e})"))?;
        if !status.success() { return Err("xdotool key failed.".to_string()); }
        Ok(())
    }
}

pub fn perform_os_hotkey(keys: &[String]) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let (mut mods, mut primary) = (Vec::new(), "");
        for k in keys {
            match normalize_key_name(k).as_str() {
                "cmd" => mods.push("command down"), "ctrl" => mods.push("control down"),
                "alt" => mods.push("option down"), "shift" => mods.push("shift down"),
                _ => primary = k.as_str(),
            }
        }
        if primary.is_empty() { return Err("INVALID_REQUEST: hotkey missing primary key.".to_string()); }
        let script = "ObjC.import('stdlib'); Application('System Events').keystroke($.getenv('MATEONE_HK_KEY'), { using: $.getenv('MATEONE_HK_MODS').split(',').filter(Boolean) }); 'ok';";
        let _ = run_jxa(script, &[("MATEONE_HK_KEY", primary.to_string()), ("MATEONE_HK_MODS", mods.join(","))])?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        let (mut prefix, mut primary) = (String::new(), "");
        for k in keys {
            match normalize_key_name(k).as_str() {
                "ctrl" => prefix.push('^'), "alt" => prefix.push('%'), "shift" => prefix.push('+'),
                "cmd" => {}
                _ => primary = k.as_str(),
            }
        }
        if primary.is_empty() { return Err("INVALID_REQUEST: hotkey missing primary key.".to_string()); }
        return perform_os_type_text(&format!("{prefix}{primary}"));
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let combo = keys.iter().map(|k| match normalize_key_name(k).as_str() {
            "cmd" => "super", "ctrl" => "ctrl", "alt" => "alt", "shift" => "shift", "enter" => "Return", "esc" => "Escape", _ => k.as_str(),
        }).collect::<Vec<_>>().join("+");
        let status = Command::new("xdotool").args(["key", "--", &combo]).status().map_err(|e| format!("UNAVAILABLE: xdotool failed ({e})"))?;
        if !status.success() { return Err("xdotool hotkey failed.".to_string()); }
        Ok(())
    }
}

pub fn perform_os_scroll(delta_y: i32) -> Result<(), String> {
    let clamped = delta_y.clamp(-5000, 5000);
    #[cfg(target_os = "macos")]
    {
        let script = "ObjC.import('stdlib'); ObjC.import('CoreGraphics'); $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitPixel, 1, Number($.getenv('MATEONE_SCROLL_DY')))); 'ok';";
        let _ = run_jxa(script, &[("MATEONE_SCROLL_DY", clamped.to_string())])?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        let script = "Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class MoScr { [DllImport(\"user32.dll\")] public static extern void mouse_event(uint f,int dx,int dy,int d,System.UIntPtr e); }'; [MoScr]::mouse_event(0x0800,0,0,[int]$env:MATEONE_SCROLL_DY,[UIntPtr]::Zero)";
        let _ = run_ps(script, &[("MATEONE_SCROLL_DY", clamped.to_string())])?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let btn = if clamped >= 0 { "4" } else { "5" };
        let clicks = (clamped.abs() / 100).clamp(1, 20).to_string();
        let status = Command::new("xdotool").args(["click", "--repeat", &clicks, btn]).status().map_err(|e| format!("UNAVAILABLE: xdotool failed ({e})"))?;
        if !status.success() { return Err("xdotool scroll failed.".to_string()); }
        Ok(())
    }
}

pub fn bring_os_pid_front(pid: u32) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let script = "ObjC.import('stdlib'); const m = Application('System Events').processes.whose({ unixId: Number($.getenv('MATEONE_TARGET_PID')) }); if (m.length > 0) m[0].frontmost = true; 'ok';";
        let _ = run_jxa(script, &[("MATEONE_TARGET_PID", pid.to_string())])?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class MoAct { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }'
$p = Get-Process -Id ([int]$env:MATEONE_TARGET_PID) -ErrorAction Stop
[MoAct]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
"#;
        let _ = run_ps(script, &[("MATEONE_TARGET_PID", pid.to_string())])?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let status = Command::new("xdotool").args(["search", "--pid", &pid.to_string(), "windowactivate"]).status().map_err(|e| format!("UNAVAILABLE: xdotool failed ({e})"))?;
        if !status.success() { return Err("xdotool windowactivate failed.".to_string()); }
        Ok(())
    }
}

pub fn set_os_window_frame(pid: u32, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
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
        let _ = run_jxa(script, &[
            ("MATEONE_TARGET_PID", pid.to_string()),
            ("MATEONE_WX", x.to_string()), ("MATEONE_WY", y.to_string()),
            ("MATEONE_WW", w.to_string()), ("MATEONE_WH", h.to_string()),
        ])?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class MoMv { [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int ht,bool r); }'
$p = Get-Process -Id ([int]$env:MATEONE_TARGET_PID) -ErrorAction Stop
[MoMv]::MoveWindow($p.MainWindowHandle,[int]$env:MATEONE_WX,[int]$env:MATEONE_WY,[int]$env:MATEONE_WW,[int]$env:MATEONE_WH,$true) | Out-Null
"#;
        let _ = run_ps(script, &[
            ("MATEONE_TARGET_PID", pid.to_string()),
            ("MATEONE_WX", x.to_string()), ("MATEONE_WY", y.to_string()),
            ("MATEONE_WW", w.to_string()), ("MATEONE_WH", h.to_string()),
        ])?;
        return Ok(());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let out = Command::new("xdotool").args(["search", "--pid", &pid.to_string()]).output().map_err(|e| format!("UNAVAILABLE: xdotool failed ({e})"))?;
        let win_id = String::from_utf8_lossy(&out.stdout).lines().next().unwrap_or("").trim().to_string();
        if win_id.is_empty() { return Err(format!("No window found for pid {pid}.")); }
        let _ = Command::new("xdotool").args(["windowmove", &win_id, &x.to_string(), &y.to_string()]).status();
        let _ = Command::new("xdotool").args(["windowsize", &win_id, &w.to_string(), &h.to_string()]).status();
        Ok(())
    }
}
