use std::sync::Arc;
use std::time::Instant;

use mateone_db_core::driver::DbDriver;
use mateone_db_core::drivers::sqlite::SqliteDriver;
use mateone_db_core::{
    enforce_payload_budget, estimate_value_bytes, DbConnectionManager, DbConnectionStore,
    DbEngine, DbEnvironment, DbError, UpsertDbConnectionRequest, MAX_CELL_CHARS,
    MAX_PAYLOAD_BYTES,
};
use mateone_ops_platform::MemorySecretStore;
use mateone_ssh_core::{HostAssetStore, HostKeyStore, SshConnectionPool};

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "mateone-extreme-{tag}-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn percentile_ms(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() as f64 - 1.0) * p).round() as usize;
    sorted[idx.min(sorted.len() - 1)]
}

#[tokio::test]
async fn wide_50k_table_and_megablob_payload_budget() {
    let dir = temp_dir("blob");
    let db_path = dir.join("heavy.sqlite");
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL);
             CREATE TABLE blobs (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
             BEGIN;",
        )
        .unwrap();
        {
            let mut stmt = conn
                .prepare("INSERT INTO events (kind, payload) VALUES (?1, ?2)")
                .unwrap();
            for i in 0..50_000 {
                stmt.execute(rusqlite::params![
                    if i % 3 == 0 { "click" } else { "view" },
                    format!("event-payload-{i}")
                ])
                .unwrap();
            }
        }
        {
            let huge = "X".repeat(50_000);
            let mut stmt = conn
                .prepare("INSERT INTO blobs (body) VALUES (?1)")
                .unwrap();
            for _ in 0..200 {
                stmt.execute(rusqlite::params![&huge]).unwrap();
            }
        }
        conn.execute_batch("COMMIT;").unwrap();
    }

    let drv = SqliteDriver::new(db_path.to_string_lossy().into_owned(), true).unwrap();

    // 50k rows capped to 200
    let t0 = Instant::now();
    let res50k = drv
        .execute_query("SELECT id, kind, payload FROM events ORDER BY id", 200, 10, true)
        .await
        .unwrap();
    let cap_ms = t0.elapsed().as_secs_f64() * 1000.0;
    println!("[STRESS] 50k-row table capped to 200 rows: {cap_ms:.2}ms truncated={}", res50k.truncated);
    assert_eq!(res50k.row_count, 200);
    assert!(res50k.truncated);
    assert!(cap_ms < 250.0, "50k row cap too slow: {cap_ms:.2}ms");

    // 200 x 50KB = ~10MB raw blobs must be strictly capped inside SQLite driver & budget guard
    let t1 = Instant::now();
    let mut blob_res = drv
        .execute_query("SELECT id, body FROM blobs", 200, 10, true)
        .await
        .unwrap();
    let _ = enforce_payload_budget(&mut blob_res, MAX_CELL_CHARS, MAX_PAYLOAD_BYTES);
    let blob_ms = t1.elapsed().as_secs_f64() * 1000.0;
    let total_est: usize = blob_res
        .rows
        .iter()
        .map(|r| r.iter().map(estimate_value_bytes).sum::<usize>())
        .sum();
    println!(
        "[STRESS] 10MB raw blob table guarded: {blob_ms:.2}ms rows={} est_bytes={total_est} truncated={}",
        blob_res.row_count, blob_res.truncated
    );
    assert!(blob_res.truncated);
    assert!(total_est <= MAX_PAYLOAD_BYTES);
    for row in &blob_res.rows {
        if let Some(s) = row.get(1).and_then(|v| v.as_str()) {
            assert!(s.contains("[truncated"));
            assert!(s.len() <= MAX_CELL_CHARS + 64);
        }
    }
    assert!(blob_ms < 200.0, "blob guard too slow: {blob_ms:.2}ms");

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn sqlite_runaway_cte_aborted_promptly_by_interrupt() {
    let dir = temp_dir("interrupt");
    let db_path = dir.join("runaway.sqlite");
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch("CREATE TABLE t (id INTEGER PRIMARY KEY); INSERT INTO t VALUES (1);")
            .unwrap();
    }
    let drv = SqliteDriver::new(db_path.to_string_lossy().into_owned(), true).unwrap();

    let runaway = "WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM c WHERE n < 900000000) SELECT sum(n) FROM c";
    let t0 = Instant::now();
    let err = drv.execute_query(runaway, 10, 1, true).await.unwrap_err();
    let abort_ms = t0.elapsed().as_secs_f64() * 1000.0;
    println!("[STRESS] SQLite runaway CTE aborted in {abort_ms:.2}ms -> {err:?}");
    assert!(matches!(err, DbError::Timeout(1)));
    assert!(abort_ms < 1800.0, "interrupt abort took too long: {abort_ms:.2}ms");

    // Subsequent query MUST succeed immediately (proving worker wasn't leaked/hung)
    let t1 = Instant::now();
    let ok = drv.execute_query("SELECT id FROM t", 10, 5, true).await.unwrap();
    let recover_ms = t1.elapsed().as_secs_f64() * 1000.0;
    println!("[STRESS] Post-interrupt recovery query: {recover_ms:.2}ms");
    assert_eq!(ok.row_count, 1);
    assert!(recover_ms < 100.0);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn singleflight_50_concurrent_connect_and_100_mixed_queries_storm() {
    let dir = temp_dir("storm");
    let db_path = dir.join("storm.sqlite");
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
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
            for i in 0..10_000 {
                stmt.execute(rusqlite::params![
                    format!("u{i}@example.com"),
                    format!("1380013{:04}", i % 10000),
                    (i as f64) * 1.25
                ])
                .unwrap();
            }
        }
        conn.execute_batch("COMMIT;").unwrap();
    }

    let secrets = Arc::new(MemorySecretStore::new());
    let store = Arc::new(DbConnectionStore::open_at(dir.join("conns.json"), secrets.clone()));
    let ssh_assets = Arc::new(HostAssetStore::open_at(dir.join("hosts.json"), secrets));
    let ssh_keys = Arc::new(HostKeyStore::open_at(dir.join("kh.json")));
    let ssh_pool = Arc::new(SshConnectionPool::new(ssh_assets, ssh_keys));
    let mgr = Arc::new(DbConnectionManager::new(Arc::clone(&store), ssh_pool));

    let saved = store
        .upsert(UpsertDbConnectionRequest {
            name: "storm-sqlite".into(),
            engine: DbEngine::Sqlite,
            environment: DbEnvironment::Dev,
            read_only_lock: Some(true),
            file_path: Some(db_path.to_string_lossy().into_owned()),
            ..Default::default()
        })
        .unwrap();

    // 1. 50 concurrent cache-miss get_or_connect calls (singleflight)
    let t_sf = Instant::now();
    let mut sf_set = tokio::task::JoinSet::new();
    for _ in 0..50 {
        let m = Arc::clone(&mgr);
        let id = saved.id.clone();
        sf_set.spawn(async move { m.get_or_connect(&id).await.map(|(_, d)| d) });
    }
    let mut ptrs = Vec::with_capacity(50);
    while let Some(j) = sf_set.join_next().await {
        let d = j.unwrap().unwrap();
        ptrs.push(Arc::as_ptr(&d) as *const () as usize);
    }
    let sf_ms = t_sf.elapsed().as_secs_f64() * 1000.0;
    let first_ptr = ptrs[0];
    let distinct = ptrs.iter().collect::<std::collections::HashSet<_>>().len();
    println!("[STRESS] Singleflight 50 concurrent connects: {sf_ms:.2}ms distinct_handles={distinct}");
    assert_eq!(distinct, 1, "singleflight should produce exactly 1 shared driver handle");
    assert!(sf_ms < 250.0);

    // 2. 100 concurrent WAL read queries storm
    let (_, drv) = mgr.get_or_connect(&saved.id).await.unwrap();
    let t_q = Instant::now();
    let mut q_set = tokio::task::JoinSet::new();
    for i in 0..100 {
        let d = Arc::clone(&drv);
        let offset = (i % 40) * 200;
        q_set.spawn(async move {
            let s = Instant::now();
            let res = d
                .execute_query(
                    &format!("SELECT id, email, phone, amount FROM orders WHERE id > {offset} LIMIT 50"),
                    50,
                    10,
                    true,
                )
                .await?;
            Ok::<(usize, f64), DbError>((res.row_count, s.elapsed().as_secs_f64() * 1000.0))
        });
    }
    let mut latencies = Vec::with_capacity(100);
    while let Some(j) = q_set.join_next().await {
        let (cnt, ms) = j.unwrap().unwrap();
        assert_eq!(cnt, 50);
        latencies.push(ms);
    }
    let wall_ms = t_q.elapsed().as_secs_f64() * 1000.0;
    latencies.sort_by(|a, b| a.total_cmp(b));
    let p50 = percentile_ms(&latencies, 0.50);
    let p95 = percentile_ms(&latencies, 0.95);
    let p99 = percentile_ms(&latencies, 0.99);
    let qps = 100.0 / (wall_ms / 1000.0).max(0.001);
    println!(
        "[STRESS] 100 concurrent WAL queries: wall={wall_ms:.2}ms p50={p50:.2}ms p95={p95:.2}ms p99={p99:.2}ms QPS={qps:.0} ptr={first_ptr}"
    );
    assert!(p95 < 250.0, "p95 too high: {p95:.2}ms");

    let _ = std::fs::remove_dir_all(&dir);
}
