use std::sync::Arc;

use axum::{http::StatusCode, Router};
use mateone_agent_runtime::local_store::LocalWorkspaceStore;
use mateone_agent_runtime::server::RuntimeAppState;
use mateone_agent_runtime::server_db::db_routes;
use mateone_db_core::{DbEngine, DbEnvironment, UpsertDbConnectionRequest};
use serde_json::{json, Value};

#[tokio::test]
async fn db_security_full_lifecycle_e2e() {
    let dir = std::env::temp_dir().join(format!(
        "mateone-db-sec-e2e-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let sample_db = dir.join("prod_app.sqlite");
    {
        let conn = rusqlite::Connection::open(&sample_db).unwrap();
        conn.execute_batch(
            "CREATE TABLE users (
               id INTEGER PRIMARY KEY,
               name TEXT,
               phone TEXT,
               password_hash TEXT,
               note TEXT
             );
             INSERT INTO users (name, phone, password_hash, note)
             VALUES ('Alice', '13800138000', '$2b$12$SuperSecretHashValue12345', 'sk-proj-secret1234567890abcdefgh');",
        )
        .unwrap();
    }

    let local_store = Arc::new(LocalWorkspaceStore::open_at(dir.join("local.db")));
    let state = RuntimeAppState::with_local_store(local_store);
    let saved = state
        .db_ops
        .store
        .upsert(UpsertDbConnectionRequest {
            name: "prod-users".into(),
            engine: DbEngine::Sqlite,
            environment: DbEnvironment::Prod,
            read_only_lock: Some(true),
            file_path: Some(sample_db.to_string_lossy().into_owned()),
            mask_sensitive_columns: Some(true),
            max_rows: Some(50),
            ..Default::default()
        })
        .unwrap();

    let app: Router = db_routes().with_state(state);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let base = format!("http://{addr}");
    let client = reqwest::Client::new();
    let cid = saved.id;

    // 1. Fail-closed Prod creation (always starts readOnlyLock=true) followed by
    //    explicit two-step PUT unlock (must emit `prod_write_unlocked` HighRisk audit entry).
    let payload = json!({
        "name": "prod-unlocked-check",
        "engine": "sqlite",
        "environment": "prod",
        "readOnlyLock": false,
        "filePath": sample_db.to_string_lossy(),
        "maskSensitiveColumns": true
    });
    let upsert_resp = client
        .post(format!("{base}/v1/db/connections"))
        .header("x-mateone-actor", "human_ui")
        .json(&payload)
        .send()
        .await
        .unwrap();
    assert_eq!(upsert_resp.status(), StatusCode::CREATED);
    let created: Value = upsert_resp.json().await.unwrap();
    assert_eq!(
        created["readOnlyLock"],
        json!(true),
        "Prod creation must fail closed with readOnlyLock=true: {created}"
    );
    let created_id = created["id"].as_str().unwrap().to_string();

    let unlock_resp = client
        .put(format!("{base}/v1/db/connections/{created_id}"))
        .header("x-mateone-actor", "human_ui")
        .json(&payload)
        .send()
        .await
        .unwrap();
    assert_eq!(unlock_resp.status(), StatusCode::OK);
    let updated: Value = unlock_resp.json().await.unwrap();
    assert_eq!(
        updated["readOnlyLock"],
        json!(false),
        "Explicit PUT should unlock Prod writes: {updated}"
    );

    // 2. Schema list
    let schemas_resp = client
        .get(format!("{base}/v1/db/connections/{cid}/schemas"))
        .header("x-mateone-actor", "agent_mcp")
        .send()
        .await
        .unwrap();
    assert_eq!(schemas_resp.status(), StatusCode::OK);

    // 3. Monotonic masking: even when caller sends maskSensitive=false on Prod,
    //    aliases (`phone AS x`, `password_hash AS y`) AND value-patterns (`note`) are masked!
    let q_resp = client
        .post(format!("{base}/v1/db/connections/{cid}/query"))
        .header("x-mateone-actor", "agent_mcp")
        .json(&json!({
            "sql": "SELECT id, phone AS x, password_hash AS y, note FROM users",
            "maskSensitive": false
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(q_resp.status(), StatusCode::OK);
    let q_json: Value = q_resp.json().await.unwrap();
    let row = &q_json["rows"][0];
    assert_ne!(row[1].as_str().unwrap_or(""), "13800138000");
    assert_ne!(row[2].as_str().unwrap_or(""), "$2b$12$SuperSecretHashValue12345");
    assert!(!row[3].as_str().unwrap_or("").contains("secret1234567890abcdefgh"));

    // 4. Explain blocks high-risk SQL
    let exp_bad = client
        .post(format!("{base}/v1/db/connections/{cid}/explain"))
        .header("x-mateone-actor", "agent_mcp")
        .json(&json!({ "sql": "EXPLAIN ANALYZE DELETE FROM users WHERE id = 1" }))
        .send()
        .await
        .unwrap();
    assert_eq!(exp_bad.status(), StatusCode::FORBIDDEN);

    let exp_ok = client
        .post(format!("{base}/v1/db/connections/{cid}/explain"))
        .header("x-mateone-actor", "agent_mcp")
        .json(&json!({ "sql": "SELECT id, name FROM users WHERE id = 1" }))
        .send()
        .await
        .unwrap();
    assert_eq!(exp_ok.status(), StatusCode::OK);

    // 5. Propose -> Approve -> Execute guarded write (on unlocked check conn? Use prod cid with token)
    let prop_resp = client
        .post(format!("{base}/v1/db/connections/{cid}/execute/propose"))
        .header("x-mateone-actor", "agent_mcp")
        .json(&json!({
            "sql": "UPDATE users SET name = 'Alice2' WHERE id = 1",
            "rationale": "E2E security check"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(prop_resp.status(), StatusCode::CREATED);
    let prop_json: Value = prop_resp.json().await.unwrap();
    let prop_id = prop_json["id"].as_str().unwrap().to_string();

    let approve_resp = client
        .post(format!("{base}/v1/db/connections/{cid}/execute/approve"))
        .header("x-mateone-actor", "human_ui")
        .json(&json!({ "proposalId": prop_id, "approved": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(approve_resp.status(), StatusCode::OK);
    let approve_json: Value = approve_resp.json().await.unwrap();
    let token = approve_json["approvalToken"].as_str().unwrap().to_string();

    // TOCTOU tamper attempt fails with 403
    let bad_exec = client
        .post(format!("{base}/v1/db/connections/{cid}/execute"))
        .header("x-mateone-actor", "agent_mcp")
        .json(&json!({
            "sql": "UPDATE users SET name = 'PWNED' WHERE id = 1",
            "approvalToken": token
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_exec.status(), StatusCode::FORBIDDEN);

    // 6. Health inspect
    let insp = client
        .post(format!("{base}/v1/db/connections/{cid}/inspect"))
        .header("x-mateone-actor", "workflow")
        .send()
        .await
        .unwrap();
    assert_eq!(insp.status(), StatusCode::OK);

    // 7. Audit list attribution & filters
    let audit_agent: Value = client
        .get(format!("{base}/v1/db/audit?actor=agent_mcp&limit=50"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(audit_agent.as_array().unwrap().len() >= 4);

    let audit_unlocked: Value = client
        .get(format!("{base}/v1/db/audit?decision=prod_write_unlocked&limit=10"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(!audit_unlocked.as_array().unwrap().is_empty());

    // 8. Verify SHA-256 hash chain over entire lifecycle
    let verify: Value = client
        .get(format!("{base}/v1/db/audit/verify"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(verify["valid"], json!(true), "chain verify failed: {verify}");
    assert!(verify["verifiedEntries"].as_u64().unwrap() >= 8);

    // 9. Export CSV & NDJSON
    let csv_resp = client
        .get(format!("{base}/v1/db/audit/export?format=csv"))
        .send()
        .await
        .unwrap();
    assert_eq!(csv_resp.status(), StatusCode::OK);
    let csv_body = csv_resp.text().await.unwrap();
    assert!(csv_body.starts_with("id,tsMs,actor,"));

    let ndjson_resp = client
        .get(format!("{base}/v1/db/audit/export?format=ndjson"))
        .send()
        .await
        .unwrap();
    assert_eq!(ndjson_resp.status(), StatusCode::OK);
    let ndjson_body = ndjson_resp.text().await.unwrap();
    assert!(ndjson_body.lines().count() >= 8);

    server.abort();
    let _ = std::fs::remove_dir_all(&dir);
}
