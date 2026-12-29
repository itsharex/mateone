use std::sync::Arc;
use std::time::Instant;

use axum::{http::StatusCode, Router};
use mateone_agent_runtime::local_store::LocalWorkspaceStore;
use mateone_agent_runtime::server::RuntimeAppState;
use mateone_agent_runtime::server_db::db_routes;
use mateone_db_core::{DbEngine, DbEnvironment, UpsertDbConnectionRequest};
use serde_json::{json, Value};

fn percentile_ms(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() as f64 - 1.0) * p).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

#[tokio::test]
async fn http_200_concurrent_db_requests_stress() {
    let dir = std::env::temp_dir().join(format!(
        "mateone-db-http-stress-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let sample_db = dir.join("orders.sqlite");
    {
        let conn = rusqlite::Connection::open(&sample_db).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE orders (id INTEGER PRIMARY KEY, email TEXT, phone TEXT, amount REAL);
             BEGIN;",
        )
        .unwrap();
        {
            let mut stmt = conn
                .prepare("INSERT INTO orders (email, phone, amount) VALUES (?1, ?2, ?3)")
                .unwrap();
            for i in 0..20_000 {
                stmt.execute(rusqlite::params![
                    format!("user{i}@corp.test"),
                    format!("1390000{:04}", i % 10000),
                    (i as f64) * 2.5
                ])
                .unwrap();
            }
        }
        conn.execute_batch("COMMIT;").unwrap();
    }

    let local_store = Arc::new(LocalWorkspaceStore::open_at(dir.join("local.db")));
    let state = RuntimeAppState::with_local_store(local_store);
    let saved = state
        .db_ops
        .store
        .upsert(UpsertDbConnectionRequest {
            name: "http-stress-db".into(),
            engine: DbEngine::Sqlite,
            environment: DbEnvironment::Prod,
            read_only_lock: Some(true),
            file_path: Some(sample_db.to_string_lossy().into_owned()),
            mask_sensitive_columns: Some(true),
            max_rows: Some(100),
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

    // Verify discover non-blocking latency first
    let td = Instant::now();
    let disc = client
        .post(format!("{base}/v1/db/discover"))
        .json(&json!({ "workspaceRoot": dir.to_string_lossy(), "probeLocal": true }))
        .send()
        .await
        .unwrap();
    let disc_ms = td.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(disc.status(), StatusCode::OK);
    println!("[HTTP STRESS] /v1/db/discover (workspace + localhost probe): {disc_ms:.2}ms");

    // 200 concurrent mixed requests: reads, masked reads, DSN parse, blocked attacks, inspect
    let t0 = Instant::now();
    let mut set = tokio::task::JoinSet::new();
    for i in 0..200 {
        let c = client.clone();
        let b = base.clone();
        let cid = saved.id.clone();
        set.spawn(async move {
            let s = Instant::now();
            let (expected, resp) = match i % 10 {
                0..=5 => {
                    let off = (i % 50) * 100;
                    (
                        StatusCode::OK,
                        c.post(format!("{b}/v1/db/connections/{cid}/query"))
                            .json(&json!({ "sql": format!("SELECT id, email, phone, amount FROM orders WHERE id > {off} LIMIT 40") }))
                            .send()
                            .await
                            .unwrap(),
                    )
                }
                6 => (
                    StatusCode::OK,
                    c.post(format!("{b}/v1/db/parse-dsn"))
                        .json(&json!({ "dsn": "jdbc:mysql://root:pw@127.0.0.1:4000/orders" }))
                        .send()
                        .await
                        .unwrap(),
                ),
                7 => (
                    StatusCode::FORBIDDEN,
                    c.post(format!("{b}/v1/db/connections/{cid}/query"))
                        .json(&json!({ "sql": "SELECT 1; DROP TABLE orders;" }))
                        .send()
                        .await
                        .unwrap(),
                ),
                8 => (
                    StatusCode::OK,
                    c.get(format!("{b}/v1/db/connections"))
                        .send()
                        .await
                        .unwrap(),
                ),
                _ => (
                    StatusCode::OK,
                    c.post(format!("{b}/v1/db/connections/{cid}/inspect"))
                        .json(&json!({}))
                        .send()
                        .await
                        .unwrap(),
                ),
            };
            let status = resp.status();
            let body: Value = resp.json().await.unwrap_or(Value::Null);
            let ms = s.elapsed().as_secs_f64() * 1000.0;
            (i % 10, expected, status, body, ms)
        });
    }

    let mut latencies = Vec::with_capacity(200);
    let mut masked_verified = 0usize;
    while let Some(joined) = set.join_next().await {
        let (bucket, expected, actual, body, ms) = joined.unwrap();
        assert_eq!(actual, expected, "bucket={bucket} body={body}");
        if bucket <= 5 {
            assert_eq!(body["maskedColumns"], json!(["phone"]));
            masked_verified += 1;
        }
        latencies.push(ms);
    }
    let wall_ms = t0.elapsed().as_secs_f64() * 1000.0;
    latencies.sort_by(|a, b| a.total_cmp(b));
    let p50 = percentile_ms(&latencies, 0.50);
    let p95 = percentile_ms(&latencies, 0.95);
    let p99 = percentile_ms(&latencies, 0.99);
    let qps = 200.0 / (wall_ms / 1000.0).max(0.001);
    println!(
        "[HTTP STRESS] 200 concurrent mixed reqs: wall={wall_ms:.2}ms p50={p50:.2}ms p95={p95:.2}ms p99={p99:.2}ms QPS={qps:.0} masked_ok={masked_verified}"
    );
    assert!(p95 < 500.0, "HTTP p95 too high: {p95:.2}ms");

    server.abort();
    let _ = std::fs::remove_dir_all(&dir);
}
