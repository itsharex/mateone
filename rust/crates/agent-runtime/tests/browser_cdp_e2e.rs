//! Live headless Chrome/Edge CDP end-to-end integration test.
//!
//! Spins up an in-process Axum HTML fixture server on `127.0.0.1:0`, launches a real
//! isolated headless Chromium browser on a free ephemeral port, exercises every core
//! browser automation capability, and guarantees clean teardown (0 orphaned processes).
//! Skips gracefully if no Chrome/Edge/Chromium binary is installed.

use axum::{response::Html, routing::get, Router};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use mateone_agent_runtime::browser_isolated::{discover_browser_executable, IsolatedBrowserManager};
use mateone_agent_runtime::browser_policy::BrowserExtPolicy;
use serde_json::{json, Value};
use tokio::net::TcpListener;
use uuid::Uuid;

fn pick_free_port() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.local_addr().unwrap().port()
}

async fn spawn_fixture_server() -> String {
    let app = Router::new()
        .route(
            "/",
            get(|| async {
                Html(
                    r#"<!doctype html>
<html>
<head><meta charset="utf-8"><title>MateOne CDP Fixture</title></head>
<body>
  <h1>Fixture Home</h1>
  <form id="f">
    <input id="name" placeholder="Your name" />
    <select id="color">
      <option value="blue">Blue</option>
      <option value="green">Green</option>
    </select>
    <input id="up" type="file" />
    <button id="go" type="button">Submit</button>
  </form>
  <div id="out">waiting</div>
  <script>
    console.log("mateone-load-log");
    document.getElementById("go").addEventListener("click", () => {
      const n = document.getElementById("name").value;
      const c = document.getElementById("color").value;
      document.getElementById("out").textContent = "Hello " + n + " (" + c + ")";
      console.log("mateone-e2e-log");
    });
  </script>
</body>
</html>"#,
                )
            }),
        )
        .route(
            "/login",
            get(|| async {
                Html(
                    r#"<!doctype html>
<html>
<head><meta charset="utf-8"><title>Login Fixture</title></head>
<body>
  <h1>Sign In</h1>
  <input type="text" placeholder="Username" />
  <input type="password" placeholder="Password" />
</body>
</html>"#,
                )
            }),
        );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    format!("http://{addr}")
}

#[tokio::test]
async fn live_headless_chrome_cdp_full_lifecycle() {
    let Some(binary) = discover_browser_executable() else {
        eprintln!("SKIP live_headless_chrome_cdp_full_lifecycle: no Chrome/Edge binary found");
        return;
    };
    eprintln!("Running live CDP E2E against: {} ({})", binary.browser_name, binary.executable_path);

    let fixture_base = spawn_fixture_server().await;
    let dir = std::env::temp_dir().join(format!("mateone-cdp-e2e-{}", Uuid::new_v4().simple()));
    let profile_dir = dir.join("profile");
    std::fs::create_dir_all(&profile_dir).unwrap();
    let upload_file = dir.join("note.txt");
    std::fs::write(&upload_file, b"cdp upload ok").unwrap();

    let port = pick_free_port();
    let mgr = IsolatedBrowserManager::open_with_port(profile_dir, port);
    let policy = BrowserExtPolicy::default();

    // 1. Start headless
    let started = mgr
        .dispatch_action("start", json!({ "headless": true }), &policy, 15_000)
        .await
        .expect("start headless Chrome");
    assert_eq!(started["ok"], true);
    assert_eq!(started["status"]["running"], true);

    // 2. Open fixture home (waits for readyState === 'complete')
    let opened = mgr
        .dispatch_action("open", json!({ "url": fixture_base }), &policy, 15_000)
        .await
        .expect("open fixture");
    assert_eq!(opened["ok"], true);
    let tab_id = opened["tabId"].as_str().unwrap().to_string();

    // 3. Snapshot captures interactive refs
    let snap = mgr
        .dispatch_action("snapshot", json!({ "tabId": tab_id }), &policy, 10_000)
        .await
        .expect("snapshot");
    assert_eq!(snap["ok"], true);
    assert_eq!(snap["title"], "MateOne CDP Fixture");
    let els = snap["elements"].as_array().unwrap();
    assert!(els.len() >= 3, "expected input/select/button refs, got {els:?}");

    // 4. Act: type name, select color, click submit
    let t_res = mgr
        .dispatch_action(
            "act",
            json!({ "tabId": tab_id, "kind": "type", "selector": "#name", "text": "MateOne" }),
            &policy,
            10_000,
        )
        .await
        .expect("type name");
    assert_eq!(t_res["ok"], true);

    let s_res = mgr
        .dispatch_action(
            "act",
            json!({ "tabId": tab_id, "kind": "select", "selector": "#color", "value": "green" }),
            &policy,
            10_000,
        )
        .await
        .expect("select green");
    assert_eq!(s_res["ok"], true);
    assert_eq!(s_res["value"], "green");

    let c_res = mgr
        .dispatch_action(
            "act",
            json!({ "tabId": tab_id, "kind": "click", "selector": "#go" }),
            &policy,
            10_000,
        )
        .await
        .expect("click submit");
    assert_eq!(c_res["ok"], true);

    // 5. Condition wait for updated DOM text
    let waited = mgr
        .dispatch_action(
            "wait",
            json!({ "tabId": tab_id, "text": "Hello MateOne (green)", "timeoutMs": 5_000 }),
            &policy,
            10_000,
        )
        .await
        .expect("wait text");
    assert_eq!(waited["ok"], true);

    // 6. Structured extract confirms updated DOM
    let extracted = mgr
        .dispatch_action(
            "extract",
            json!({ "tabId": tab_id, "fields": { "greeting": "#out" } }),
            &policy,
            10_000,
        )
        .await
        .expect("extract");
    assert_eq!(extracted["record"]["greeting"], "Hello MateOne (green)");

    // 7. Console observer captured both load-time and click-time logs
    let logs = mgr
        .dispatch_action("console", json!({ "tabId": tab_id }), &policy, 10_000)
        .await
        .expect("console");
    let log_texts: Vec<String> = logs["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|m| m["text"].as_str().map(str::to_string))
        .collect();
    assert!(
        log_texts.iter().any(|t| t.contains("mateone-e2e-log")),
        "missing click console log in {log_texts:?}"
    );
    assert!(
        log_texts.iter().any(|t| t.contains("mateone-load-log")),
        "missing load console log in {log_texts:?}"
    );

    // 8. Safe upload attaches file onto <input type="file">
    let up = mgr
        .dispatch_action(
            "upload",
            json!({
                "tabId": tab_id,
                "selector": "#up",
                "paths": [upload_file.to_string_lossy()]
            }),
            &policy,
            10_000,
        )
        .await
        .expect("upload");
    assert_eq!(up["ok"], true);
    assert_eq!(up["count"], 1);
    assert_eq!(up["files"][0], "note.txt");

    // 9. Screenshot returns valid PNG magic bytes
    let shot = mgr
        .dispatch_action("screenshot", json!({ "tabId": tab_id }), &policy, 10_000)
        .await
        .expect("screenshot");
    let data_url = shot["dataUrl"].as_str().unwrap();
    let png_b64 = data_url.strip_prefix("data:image/png;base64,").unwrap();
    let png_bytes = B64.decode(png_b64).unwrap();
    assert!(png_bytes.starts_with(b"\x89PNG\r\n\x1a\n"));

    // 10. PDF returns valid %PDF- magic bytes
    let pdf = mgr
        .dispatch_action("pdf", json!({ "tabId": tab_id }), &policy, 15_000)
        .await
        .expect("pdf");
    let pdf_bytes = B64.decode(pdf["data"].as_str().unwrap()).unwrap();
    assert!(pdf_bytes.starts_with(b"%PDF-"));

    // 11. Read /login detects loginWall AND closes temporary tab (no tab leak)
    let tabs_before: Value = mgr
        .dispatch_action("tabs", json!({}), &policy, 10_000)
        .await
        .unwrap();
    let count_before = tabs_before["tabs"].as_array().unwrap().len();

    let read = mgr
        .dispatch_action(
            "read",
            json!({ "url": format!("{fixture_base}/login") }),
            &policy,
            15_000,
        )
        .await
        .expect("read login");
    assert_eq!(read["ok"], true);
    assert_eq!(read["pages"][0]["loginWall"]["hasPasswordField"], true);

    let tabs_after: Value = mgr
        .dispatch_action("tabs", json!({}), &policy, 10_000)
        .await
        .unwrap();
    assert_eq!(tabs_after["tabs"].as_array().unwrap().len(), count_before);

    // 12. Batch executes sequential actions
    let batch = mgr
        .dispatch_action(
            "batch",
            json!({
                "tabId": tab_id,
                "steps": [
                    { "action": "resize", "payload": { "width": 1024, "height": 768 } },
                    { "action": "evaluate", "payload": { "script": "({ w: window.innerWidth, h: window.innerHeight })" } }
                ]
            }),
            &policy,
            10_000,
        )
        .await
        .expect("batch");
    assert_eq!(batch["ok"], true);
    assert_eq!(batch["results"][1]["result"]["value"]["w"], 1024);

    // 13. Stop cleanly tears down Chrome process
    let stopped = mgr
        .dispatch_action("stop", json!({}), &policy, 10_000)
        .await
        .expect("stop");
    assert_eq!(stopped["status"]["running"], false);

    let _ = std::fs::remove_dir_all(&dir);
}
