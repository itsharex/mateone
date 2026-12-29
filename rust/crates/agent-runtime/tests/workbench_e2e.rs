use std::sync::Arc;

use axum::{
    extract::Json as AxumJson,
    http::{HeaderMap, StatusCode},
    routing::post,
    Router,
};
use mateone_agent_runtime::local_store::LocalWorkspaceStore;
use mateone_agent_runtime::server::RuntimeAppState;
use mateone_agent_runtime::server_workbench::workbench_routes;
use serde_json::{json, Value};

async fn echo_handler(headers: HeaderMap, AxumJson(body): AxumJson<Value>) -> AxumJson<Value> {
    let auth = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    AxumJson(json!({
        "ok": true,
        "auth": auth,
        "data": { "items": [{ "id": 42, "echo": body }] }
    }))
}

#[tokio::test]
async fn workbench_full_e2e() {
    let dir = std::env::temp_dir().join(format!(
        "mateone-workbench-e2e-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();

    // Ephemeral echo server
    let echo_app = Router::new().route("/echo", post(echo_handler));
    let echo_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let echo_addr = echo_listener.local_addr().unwrap();
    let echo_srv = tokio::spawn(async move {
        let _ = axum::serve(echo_listener, echo_app).await;
    });

    // Ephemeral workbench server
    let local_store = Arc::new(LocalWorkspaceStore::open_at(dir.join("local.db")));
    let state = RuntimeAppState::with_local_store(local_store);
    let wb_app = workbench_routes().with_state(state);
    let wb_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let wb_addr = wb_listener.local_addr().unwrap();
    let wb_srv = tokio::spawn(async move {
        let _ = axum::serve(wb_listener, wb_app).await;
    });

    let base = format!("http://{wb_addr}");
    let client = reqwest::Client::new();

    // 1. API send with {{TOKEN}} interpolation + 4 assertions
    let send_resp = client
        .post(format!("{base}/v1/workbench/api/send"))
        .json(&json!({
            "method": "POST",
            "url": format!("http://{echo_addr}/echo"),
            "headers": {
                "Content-Type": "application/json",
                "Authorization": "Bearer {{TOKEN}}"
            },
            "envVars": { "TOKEN": "super-secret-token" },
            "body": "{\"hello\":\"world\"}",
            "assertions": [
                { "kind": "status_equals", "expected": 200 },
                { "kind": "max_latency_ms", "expected": 5000 },
                { "kind": "body_contains", "expected": "super-secret-token" },
                { "kind": "json_path_equals", "target": "data.items.0.id", "expected": "42" }
            ]
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(send_resp.status(), StatusCode::OK);
    let send_json: Value = send_resp.json().await.unwrap();
    assert_eq!(send_json["status"], json!(200));
    assert_eq!(send_json["isJson"], json!(true));
    let assertions = send_json["assertions"].as_array().unwrap();
    assert_eq!(assertions.len(), 4);
    assert!(
        assertions.iter().all(|a| a["passed"] == json!(true)),
        "expected all assertions to pass: {assertions:?}"
    );

    // 2. Verify history redacted Authorization header
    let state_json: Value = client
        .get(format!("{base}/v1/workbench/api/state"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let hist = state_json["history"].as_array().unwrap();
    assert_eq!(hist.len(), 1);
    assert_eq!(
        hist[0]["headers"]["Authorization"],
        json!("***REDACTED***")
    );

    // 3. PUT / GET state roundtrip
    let put_resp = client
        .put(format!("{base}/v1/workbench/api/state"))
        .json(&json!({
            "collections": [{ "id": "c1", "name": "Smoke", "method": "GET", "url": "https://example.com" }],
            "environments": [{ "id": "dev", "name": "Dev", "vars": { "BASE": "http://127.0.0.1" } }],
            "history": []
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(put_resp.status(), StatusCode::OK);
    let state_after: Value = client
        .get(format!("{base}/v1/workbench/api/state"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(state_after["collections"].as_array().unwrap().len(), 1);
    assert_eq!(state_after["environments"].as_array().unwrap().len(), 1);

    // 4. Multi-line cURL parsing
    let curl_cmd = "curl -X POST \\\n  'https://api.example.com/v1/orders' \\\n  -H 'Authorization: Bearer abc' \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"item\":\"book\"}'";
    let curl_resp = client
        .post(format!("{base}/v1/workbench/api/parse-curl"))
        .json(&json!({ "curl": curl_cmd }))
        .send()
        .await
        .unwrap();
    assert_eq!(curl_resp.status(), StatusCode::OK);
    let curl_json: Value = curl_resp.json().await.unwrap();
    assert_eq!(curl_json["method"], json!("POST"));
    assert_eq!(curl_json["url"], json!("https://api.example.com/v1/orders"));
    assert_eq!(curl_json["headers"]["Authorization"], json!("Bearer abc"));
    assert_eq!(curl_json["body"], json!("{\"item\":\"book\"}"));

    // 5. Docker action rejects shell-injection container IDs
    let bad_docker = client
        .post(format!("{base}/v1/workbench/containers/docker/action"))
        .json(&json!({ "containerId": "foo; rm -rf /", "action": "logs" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_docker.status(), StatusCode::BAD_REQUEST);

    // 6. Ports scan & kill confirmation guard
    let ports_resp = client
        .get(format!("{base}/v1/workbench/ports"))
        .send()
        .await
        .unwrap();
    assert_eq!(ports_resp.status(), StatusCode::OK);
    let ports_json: Value = ports_resp.json().await.unwrap();
    assert!(ports_json["ports"].is_array());

    let bad_kill = client
        .post(format!("{base}/v1/workbench/ports/kill"))
        .json(&json!({ "pid": 99999, "port": 3000, "confirmed": false }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_kill.status(), StatusCode::BAD_REQUEST);

    // 7. Unified logs query on temp JSONL file + sensitive path rejection
    let log_file = dir.join("app.jsonl");
    std::fs::write(
        &log_file,
        "{\"ts\":\"2026-12-29T00:00:01Z\",\"level\":\"INFO\",\"msg\":\"started\",\"traceId\":\"tr-1\"}\n\
         {\"ts\":\"2026-12-29T00:00:02Z\",\"level\":\"ERROR\",\"msg\":\"db timeout\",\"traceId\":\"tr-2\"}\n\
         {\"ts\":\"2026-12-29T00:00:03Z\",\"level\":\"ERROR\",\"msg\":\"other\",\"traceId\":\"tr-3\"}\n",
    )
    .unwrap();
    let logs_resp = client
        .post(format!("{base}/v1/workbench/logs/query"))
        .json(&json!({
            "source": "file",
            "target": log_file.to_string_lossy(),
            "level": "ERROR",
            "traceId": "tr-2"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(logs_resp.status(), StatusCode::OK);
    let logs_json: Value = logs_resp.json().await.unwrap();
    assert_eq!(logs_json["totalMatched"], json!(1));
    assert_eq!(logs_json["entries"][0]["traceId"], json!("tr-2"));

    let blocked_log = client
        .post(format!("{base}/v1/workbench/logs/query"))
        .json(&json!({
            "source": "file",
            "target": "/etc/passwd"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(blocked_log.status(), StatusCode::FORBIDDEN);

    wb_srv.abort();
    echo_srv.abort();
    let _ = std::fs::remove_dir_all(&dir);
}
