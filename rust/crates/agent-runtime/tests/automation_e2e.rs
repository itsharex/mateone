//! Full-stack HTTP + live WebSocket E2E tests for MateOne Browser Use,
//! Computer Use, and Android ADB routes.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures::{SinkExt, StreamExt};
use mateone_agent_runtime::local_store::LocalWorkspaceStore;
use mateone_agent_runtime::server::{build_router, RuntimeAppState};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use uuid::Uuid;

const SAMPLE_EXT_ID: &str = "abcdefghijklmnopabcdefghijklmnop";

async fn spawn_test_runtime() -> (String, std::path::PathBuf) {
    let dir = std::env::temp_dir().join(format!("mateone-auto-e2e-{}", Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    let store = Arc::new(LocalWorkspaceStore::open_at(dir.join("local.db")));
    let state = RuntimeAppState::with_local_store(store);
    let app = build_router(state);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}"), dir)
}

#[tokio::test]
async fn browser_ext_zip_pair_ws_auth_dispatch_clip_and_revoke_e2e() {
    let (base, dir) = spawn_test_runtime().await;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap();

    // 1. Extension ZIP download
    let zip_resp = client
        .get(format!("{base}/api/local/browser-ext/download.zip"))
        .send()
        .await
        .unwrap();
    assert_eq!(zip_resp.status(), 200);
    assert_eq!(
        zip_resp.headers().get("content-type").and_then(|v| v.to_str().ok()),
        Some("application/zip")
    );
    let zip_bytes = zip_resp.bytes().await.unwrap();
    assert!(zip_bytes.starts_with(b"PK\x03\x04"));
    let zip_text = String::from_utf8_lossy(&zip_bytes);
    assert!(zip_text.contains("mateone-chrome-extension/manifest.json"));
    assert!(zip_text.contains("mateone-chrome-extension/lib/jobs.js"));
    assert!(!zip_text.contains("extension.test.mjs"));

    // 2. Pair code + invalid Origin rejected (403) + rate limit (429)
    let code_json: Value = client
        .post(format!("{base}/api/local/browser-ext/pair-code"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let pair_code = code_json["code"].as_str().unwrap().to_string();
    assert_eq!(pair_code.len(), 6);

    let bad_origin = client
        .post(format!("{base}/api/local/browser-ext/pair"))
        .header("Origin", "https://evil.example.com")
        .json(&json!({ "code": pair_code, "extensionId": SAMPLE_EXT_ID, "browser": "chrome", "version": "0.3.1" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_origin.status(), 403);

    let ext_origin = format!("chrome-extension://{SAMPLE_EXT_ID}");
    for _ in 0..8 {
        let r = client
            .post(format!("{base}/api/local/browser-ext/pair"))
            .header("Origin", &ext_origin)
            .json(&json!({ "code": "000000", "extensionId": SAMPLE_EXT_ID, "browser": "chrome", "version": "0.3.1" }))
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 401);
    }
    let limited = client
        .post(format!("{base}/api/local/browser-ext/pair"))
        .header("Origin", &ext_origin)
        .json(&json!({ "code": pair_code, "extensionId": SAMPLE_EXT_ID, "browser": "chrome", "version": "0.3.1" }))
        .send()
        .await
        .unwrap();
    assert_eq!(limited.status(), 429);

    // Fresh runtime instance to verify valid pairing cleanly
    let (base, dir2) = spawn_test_runtime().await;
    let code_json: Value = client
        .post(format!("{base}/api/local/browser-ext/pair-code"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let pair_code = code_json["code"].as_str().unwrap().to_string();
    let pair_resp: Value = client
        .post(format!("{base}/api/local/browser-ext/pair"))
        .header("Origin", &ext_origin)
        .json(&json!({
            "code": pair_code,
            "extensionId": SAMPLE_EXT_ID,
            "browser": "chrome",
            "version": "0.3.1",
            "profileLabel": "E2E Profile"
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(pair_resp["ok"], true);
    let client_id = pair_resp["clientId"].as_str().unwrap().to_string();
    let token = pair_resp["sessionToken"].as_str().unwrap().to_string();

    // Configure domain block policy & switch default target to my_browser
    let cfg_res = client
        .put(format!("{base}/api/local/browser-ext/config"))
        .json(&json!({
            "enabled": true,
            "target": "my_browser",
            "policy": {
                "readBlock": ["secret.internal"],
                "interactAllow": ["*"],
                "interactBlock": ["admin.internal"]
            }
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(cfg_res.status(), 200);

    // 3. WS first-frame auth failure
    let ws_url = format!("{}/api/local/browser-ext/ws", base.replace("http://", "ws://"));
    let (mut bad_ws, _) = tokio_tungstenite::connect_async(&ws_url).await.unwrap();
    bad_ws
        .send(WsMessage::Text(
            json!({ "type": "auth", "clientId": client_id, "token": "wrong" })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let err_frame = bad_ws.next().await.unwrap().unwrap();
    let err_json: Value = serde_json::from_str(err_frame.to_text().unwrap()).unwrap();
    assert_eq!(err_json["type"], "auth_error");

    // 4. Valid WS auth + mock extension responder
    let (mut ws, _) = tokio_tungstenite::connect_async(&ws_url).await.unwrap();
    ws.send(WsMessage::Text(
        json!({
            "type": "auth",
            "clientId": client_id,
            "token": token,
            "bootId": "boot-e2e",
            "version": "0.3.1",
            "browser": "chrome",
            "profileLabel": "E2E Profile",
            "paused": false,
            "agentTabCount": 0
        })
        .to_string()
        .into(),
    ))
    .await
    .unwrap();
    let ok_frame = ws.next().await.unwrap().unwrap();
    let ok_json: Value = serde_json::from_str(ok_frame.to_text().unwrap()).unwrap();
    assert_eq!(ok_json["type"], "auth_ok");

    let seen_actions: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let seen_clone = Arc::clone(&seen_actions);
    let (closed_tx, closed_rx) = tokio::sync::oneshot::channel::<()>();
    let fail_snapshot_flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let fail_snap_clone = Arc::clone(&fail_snapshot_flag);

    tokio::spawn(async move {
        while let Some(Ok(frame)) = ws.next().await {
            if matches!(frame, WsMessage::Close(_)) {
                break;
            }
            let Ok(txt) = frame.to_text() else { continue; };
            let Ok(msg) = serde_json::from_str::<Value>(txt) else { continue; };
            if msg["type"] != "job" {
                continue;
            }
            let id = msg["id"].as_str().unwrap_or("").to_string();
            let action = msg["action"].as_str().unwrap_or("").to_string();
            seen_clone.lock().unwrap().push(action.clone());
            let result = match action.as_str() {
                "tabs" => json!({
                    "ok": true,
                    "tabs": [
                        { "id": 1, "windowId": 1, "active": true, "owner": "user", "title": "Settings", "url": "chrome://settings" },
                        { "id": 2, "windowId": 1, "active": false, "owner": "mateone", "title": "Docs", "url": "https://example.com?token=abc" }
                    ]
                }),
                "open" => json!({ "ok": true, "tabId": 99, "url": msg["payload"]["url"] }),
                "snapshot" => {
                    if fail_snap_clone.load(std::sync::atomic::Ordering::SeqCst) {
                        json!({ "ok": false, "error": "SNAP_BOOM" })
                    } else {
                        json!({ "ok": true, "url": "https://secret.internal/vault", "text": "SECRET" })
                    }
                }
                "click" => json!({ "ok": false, "error": "ELEMENT_NOT_FOUND" }),
                "close" => json!({ "ok": true, "closedTabId": msg["payload"]["tabId"] }),
                _ => json!({ "ok": true }),
            };
            let _ = ws
                .send(WsMessage::Text(
                    json!({ "type": "job_result", "id": id, "result": result })
                        .to_string()
                        .into(),
                ))
                .await;
        }
        let _ = closed_tx.send(());
    });

    // 4a. tabs redaction
    let tabs_res: Value = client
        .post(format!("{base}/api/local/browser-ext/actions"))
        .json(&json!({ "action": "tabs", "backend": "my_browser" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(tabs_res["tabs"][0]["redacted"], true);
    assert!(tabs_res["tabs"][0].get("url").is_none());
    assert_eq!(tabs_res["tabs"][1]["url"], "https://example.com?token=[REDACTED]");

    // 4b. post-exec REDIRECT_BLOCKED
    let redir_res: Value = client
        .post(format!("{base}/api/local/browser-ext/actions"))
        .json(&json!({ "action": "snapshot", "backend": "my_browser" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(redir_res["ok"], false);
    assert_eq!(redir_res["error"], "REDIRECT_BLOCKED");

    // 4c. batch stops on first failure
    let batch_res: Value = client
        .post(format!("{base}/api/local/browser-ext/actions"))
        .json(&json!({
            "action": "batch",
            "backend": "my_browser",
            "payload": {
                "steps": [
                    { "action": "tabs" },
                    { "action": "click", "payload": { "selector": "#missing" } },
                    { "action": "tabs" }
                ]
            }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(batch_res["ok"], false);
    assert_eq!(batch_res["stoppedAt"], 1);

    // 4d. read MUST close temporary tab even if snapshot fails
    fail_snapshot_flag.store(true, std::sync::atomic::Ordering::SeqCst);
    seen_actions.lock().unwrap().clear();
    let _read_res: Value = client
        .post(format!("{base}/api/local/browser-ext/actions"))
        .json(&json!({
            "action": "read",
            "backend": "my_browser",
            "payload": { "url": "https://example.com/article" }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let recorded = seen_actions.lock().unwrap().clone();
    assert_eq!(recorded, vec!["open", "snapshot", "close"], "read leaked tab: {recorded:?}");

    // 5. Clip auth & CRUD
    let bad_clip = client
        .post(format!("{base}/api/local/browser-ext/clip"))
        .header("x-mateone-client-id", &client_id)
        .header("Authorization", "Bearer bad-token")
        .json(&json!({ "op": "summarize", "url": "https://example.com", "title": "Hi" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_clip.status(), 401);

    let ok_clip: Value = client
        .post(format!("{base}/api/local/browser-ext/clip"))
        .header("x-mateone-client-id", &client_id)
        .header("Authorization", format!("Bearer {token}"))
        .json(&json!({ "op": "summarize", "url": "https://example.com?token=s", "title": "Doc" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(ok_clip["ok"], true);
    let clip_id = ok_clip["clip"]["id"].as_str().unwrap().to_string();
    assert_eq!(ok_clip["clip"]["url"], "https://example.com?token=[REDACTED]");

    let del_clip = client
        .delete(format!("{base}/api/local/browser-ext/clips/{clip_id}"))
        .send()
        .await
        .unwrap();
    assert_eq!(del_clip.status(), 200);

    // 6. Revoke client forcibly closes live WS
    let revoke = client
        .delete(format!("{base}/api/local/browser-ext/clients/{client_id}"))
        .send()
        .await
        .unwrap();
    assert_eq!(revoke.status(), 200);
    tokio::time::timeout(Duration::from_secs(3), closed_rx)
        .await
        .expect("live WS should close after revoke")
        .unwrap();

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&dir2);
}

#[tokio::test]
async fn computer_use_and_android_use_http_safety_guards_e2e() {
    let (base, dir) = spawn_test_runtime().await;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap();

    // Disabled by default -> 503
    let r = client
        .post(format!("{base}/api/local/computer-use/actions"))
        .json(&json!({ "action": "launch_app", "payload": { "name": "Calculator" } }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 503);

    // Enable Computer Use
    let _ = client
        .put(format!("{base}/api/local/computer-use/config"))
        .json(&json!({ "enabled": true, "allowDesktopPointer": false, "paused": false }))
        .send()
        .await
        .unwrap();

    // HOST_WINDOW_REFUSED (403)
    let host_ref = client
        .post(format!("{base}/api/local/computer-use/actions"))
        .json(&json!({ "action": "bring_to_front", "payload": { "pid": std::process::id() } }))
        .send()
        .await
        .unwrap();
    assert_eq!(host_ref.status(), 403);

    // HOTKEY_BLOCKED (403)
    let hk = client
        .post(format!("{base}/api/local/computer-use/actions"))
        .json(&json!({ "action": "hotkey", "payload": { "keys": ["cmd", "ctrl", "q"] } }))
        .send()
        .await
        .unwrap();
    assert_eq!(hk.status(), 403);

    // DESKTOP_POINTER_DISABLED (403)
    let dp = client
        .post(format!("{base}/api/local/computer-use/actions"))
        .json(&json!({ "action": "click", "payload": { "target": { "kind": "desktop" }, "x": 10, "y": 10 } }))
        .send()
        .await
        .unwrap();
    assert_eq!(dp.status(), 403);

    // STALE_SNAPSHOT (409)
    let stale = client
        .post(format!("{base}/api/local/computer-use/actions"))
        .json(&json!({
            "action": "click",
            "payload": { "pid": 999999, "windowId": 0, "elementToken": "bad-snap:0" }
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(stale.status(), 409);

    // run_steps fail-fast
    let steps: Value = client
        .post(format!("{base}/api/local/computer-use/actions"))
        .json(&json!({
            "action": "run_steps",
            "payload": {
                "steps": [
                    { "tool": "check_permissions", "args": {} },
                    { "tool": "hotkey", "args": { "keys": ["cmd", "ctrl", "q"] } },
                    { "tool": "check_permissions", "args": {} }
                ]
            }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(steps["ok"], false);
    assert_eq!(steps["stoppedAt"], 1);

    // Pause blocks immediately -> 503
    let _ = client
        .put(format!("{base}/api/local/computer-use/config"))
        .json(&json!({ "paused": true }))
        .send()
        .await
        .unwrap();
    let paused = client
        .post(format!("{base}/api/local/computer-use/actions"))
        .json(&json!({ "action": "launch_app", "payload": { "name": "Calculator" } }))
        .send()
        .await
        .unwrap();
    assert_eq!(paused.status(), 503);

    // Android ADB safety checks
    let _ = client
        .put(format!("{base}/api/local/android-use/config"))
        .json(&json!({ "enabled": true }))
        .send()
        .await
        .unwrap();
    let bad_serial = client
        .post(format!("{base}/api/local/android-use/actions"))
        .json(&json!({ "action": "tap", "payload": { "serial": "abc;rm -rf /", "x": 10, "y": 10 } }))
        .send()
        .await
        .unwrap();
    assert!(matches!(bad_serial.status().as_u16(), 400 | 503));

    let bad_key = client
        .post(format!("{base}/api/local/android-use/actions"))
        .json(&json!({ "action": "keyevent", "payload": { "serial": "emulator-5554", "key": "HOME;id" } }))
        .send()
        .await
        .unwrap();
    assert!(matches!(bad_key.status().as_u16(), 400 | 503));

    let bad_txt = client
        .post(format!("{base}/api/local/android-use/actions"))
        .json(&json!({ "action": "type_text", "payload": { "serial": "emulator-5554", "text": "中文" } }))
        .send()
        .await
        .unwrap();
    assert!(matches!(bad_txt.status().as_u16(), 400 | 503));

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn browser_ext_sidebar_explicit_501_and_url_normalization_guards() {
    let (base, dir) = spawn_test_runtime().await;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap();

    // Enable browser automation with sidebar target
    let _ = client
        .put(format!("{base}/api/local/browser-ext/config"))
        .json(&json!({ "enabled": true, "target": "sidebar" }))
        .send()
        .await
        .unwrap();

    // Explicit backend: "sidebar" MUST keep returning 501 SIDEBAR_WEBVIEW_UI_ONLY
    let explicit_sidebar = client
        .post(format!("{base}/api/local/browser-ext/actions"))
        .json(&json!({ "action": "open", "backend": "sidebar", "payload": { "url": "baidu.com" } }))
        .send()
        .await
        .unwrap();
    assert_eq!(explicit_sidebar.status(), 501);
    let body: Value = explicit_sidebar.json().await.unwrap();
    assert_eq!(body["error"], "SIDEBAR_WEBVIEW_UI_ONLY");

    // Dangerous schemes MUST remain rejected even after URL normalization
    for bad_url in ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi"] {
        let res = client
            .post(format!("{base}/api/local/browser-ext/actions"))
            .json(&json!({ "action": "open", "backend": "isolated", "payload": { "url": bad_url } }))
            .send()
            .await
            .unwrap();
        let json: Value = res.json().await.unwrap();
        assert_eq!(json["ok"], false, "expected {bad_url} to be blocked, got {json}");
    }

    let _ = std::fs::remove_dir_all(&dir);
}
