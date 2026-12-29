use std::sync::Arc;
use std::time::Instant;

use mateone_db_core::driver::DbDriver;
use mateone_db_core::drivers::mongodb::validate_mongo_pipeline;
use mateone_db_core::drivers::redis::validate_redis_read_command;
use mateone_db_core::drivers::sqlite::SqliteDriver;
use serde_json::json;

#[tokio::test]
async fn sqlite_wal_20_concurrent_readers_and_20k_row_truncation_cap() {
    let dir = std::env::temp_dir().join(format!(
        "mateone-db-perf-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("perf.sqlite");

    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL);
             BEGIN;",
        )
        .unwrap();
        {
            let mut stmt = conn
                .prepare("INSERT INTO events (kind, payload) VALUES (?1, ?2)")
                .unwrap();
            for i in 0..20_000 {
                stmt.execute(rusqlite::params![if i % 2 == 0 { "click" } else { "view" }, format!("payload-{i}")])
                    .unwrap();
            }
        }
        conn.execute_batch("COMMIT;").unwrap();
    }

    let drv = Arc::new(SqliteDriver::new(db_path.to_string_lossy().into_owned(), true).unwrap());

    // 1. 20k row table capped to 200 rows fast
    let t0 = Instant::now();
    let res = drv
        .execute_query("SELECT id, kind, payload FROM events ORDER BY id", 200, 10, true)
        .await
        .unwrap();
    let cap_ms = t0.elapsed().as_millis();
    assert_eq!(res.row_count, 200);
    assert!(res.truncated);
    assert!(cap_ms < 500, "20k row truncation cap took too long: {cap_ms}ms");

    // 2. 20 concurrent readers over WAL
    let t1 = Instant::now();
    let mut set = tokio::task::JoinSet::new();
    for i in 0..20 {
        let d = Arc::clone(&drv);
        let target = i * 500 + 1;
        set.spawn(async move {
            let sql = format!("SELECT id, kind FROM events WHERE id >= {target} ORDER BY id LIMIT 25");
            d.execute_query(&sql, 50, 10, true).await
        });
    }
    let mut total_rows = 0usize;
    while let Some(joined) = set.join_next().await {
        let r = joined.unwrap().unwrap();
        total_rows += r.row_count;
    }
    let conc_ms = t1.elapsed().as_millis();
    assert_eq!(total_rows, 500);
    assert!(conc_ms < 2000, "20 concurrent WAL readers took too long: {conc_ms}ms");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn redis_and_mongo_guards_reject_destructive_or_blocking_ops() {
    assert!(validate_redis_read_command("INFO server").is_ok());
    assert!(validate_redis_read_command("SCAN 0 MATCH user:* COUNT 100").is_ok());
    assert!(validate_redis_read_command("SLOWLOG GET 10").is_ok());
    assert!(validate_redis_read_command("CLIENT LIST").is_ok());

    for bad in [
        "FLUSHALL",
        "FLUSHDB",
        "SHUTDOWN NOSAVE",
        "KEYS *",
        "EVAL \"return 1\" 0",
        "DEBUG SLEEP 10",
        "CONFIG SET dir /tmp",
        "CLIENT KILL 127.0.0.1:1234",
        "SET foo bar",
    ] {
        assert!(validate_redis_read_command(bad).is_err(), "expected block for: {bad}");
    }

    assert!(validate_mongo_pipeline(&[json!({"$match": {"active": true}}), json!({"$limit": 10})]).is_ok());
    assert!(validate_mongo_pipeline(&[json!({"$match": {}}), json!({"$out": "evil"})]).is_err());
    assert!(validate_mongo_pipeline(&[json!({"$merge": {"into": "prod"}})]).is_err());
}
