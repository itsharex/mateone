use mateone_db_core::DbDriver;
use serde_json::json;

use crate::model::{
    val_as_f64, val_as_i64, val_as_str, FindingSeverity, InspectionCheck, InspectionFinding,
    InspectionReport, SkippedCheck,
};

const PROBE_TIMEOUT_SECS: u64 = 8;

pub async fn run_mysql_checks(driver: &dyn DbDriver, report: &mut InspectionReport) {
    // Use SHOW GLOBAL STATUS / VARIABLES so MySQL 5.7, 8.0+, 8.4, MariaDB, TiDB, and OceanBase
    // all work without failing on removed information_schema.GLOBAL_STATUS tables.
    let status_map = fetch_kv_map(driver, "SHOW GLOBAL STATUS").await;
    let var_map = fetch_kv_map(driver, "SHOW GLOBAL VARIABLES").await;

    // 1. Connections usage
    let connected = status_map.get("threads_connected").and_then(|s| s.parse::<i64>().ok());
    let running = status_map.get("threads_running").and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
    let max_conn = var_map.get("max_connections").and_then(|s| s.parse::<i64>().ok()).map(|v| v.max(1));
    if let (Some(connected), Some(max_conn)) = (connected, max_conn) {
        let pct = (connected as f64 / max_conn as f64) * 100.0;
        report.metrics.insert("connections".into(), json!(format!("{connected}/{max_conn} ({pct:.1}%)")));
        report.metrics.insert("threadsRunning".into(), json!(running));
        report.checks.push(InspectionCheck {
            name: "connection_pool".into(),
            status: if pct >= 85.0 { "warn".into() } else { "ok".into() },
            detail: format!("{connected}/{max_conn} ({pct:.1}%), running={running}"),
        });
        if pct >= 90.0 {
            report.findings.push(InspectionFinding {
                severity: FindingSeverity::P0,
                category: "connections".into(),
                title: "MySQL 连接数接近上限".into(),
                detail: format!("当前连接数 {connected}/{max_conn}（{pct:.1}%），随时可能触发 Too many connections。"),
                evidence: None,
                suggested_sql: Some("SHOW FULL PROCESSLIST;".into()),
            });
        } else if pct >= 75.0 {
            report.findings.push(InspectionFinding {
                severity: FindingSeverity::P1,
                category: "connections".into(),
                title: "MySQL 连接使用率偏高".into(),
                detail: format!("当前连接数 {connected}/{max_conn}（{pct:.1}%）。"),
                evidence: None,
                suggested_sql: None,
            });
        }
    } else {
        report.skipped_checks.push(SkippedCheck {
            check: "connection_pool".into(),
            reason: "SHOW GLOBAL STATUS/VARIABLES 不可用或无权限".into(),
        });
    }

    // 2. InnoDB Buffer Pool hit ratio
    let reqs = status_map
        .get("innodb_buffer_pool_read_requests")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);
    let reads = status_map
        .get("innodb_buffer_pool_reads")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);
    if reqs > 0.0 {
        let ratio = (1.0 - (reads / reqs)).clamp(0.0, 1.0) * 100.0;
        report.metrics.insert("bufferPoolHitRatioPct".into(), json!(format!("{ratio:.2}%")));
        report.checks.push(InspectionCheck {
            name: "buffer_pool_hit_ratio".into(),
            status: if ratio < 95.0 { "warn".into() } else { "ok".into() },
            detail: format!("{ratio:.2}%"),
        });
        if ratio < 95.0 {
            report.findings.push(InspectionFinding {
                severity: FindingSeverity::P1,
                category: "memory".into(),
                title: "InnoDB Buffer Pool 命中率偏低".into(),
                detail: format!("当前命中率 {ratio:.2}%（建议 ≥99%），建议评估扩大 innodb_buffer_pool_size。"),
                evidence: None,
                suggested_sql: None,
            });
        }
    } else {
        report.skipped_checks.push(SkippedCheck {
            check: "buffer_pool_hit_ratio".into(),
            reason: "InnoDB 缓冲池计数器不可用（可能为非 InnoDB/TiDB/StarRocks 引擎）".into(),
        });
    }

    // 3. Slow queries (performance_schema with fallback)
    match driver
        .probe_rows(
            "SELECT ROUND(AVG_TIMER_WAIT / 1e9, 2) AS avg_ms, COUNT_STAR, LEFT(DIGEST_TEXT, 140) \
             FROM performance_schema.events_statements_summary_by_digest \
             WHERE DIGEST_TEXT IS NOT NULL ORDER BY AVG_TIMER_WAIT DESC LIMIT 5",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            report.checks.push(InspectionCheck {
                name: "slow_queries".into(),
                status: "ok".into(),
                detail: format!("performance_schema top {} digests", rows.len()),
            });
            for r in rows {
                let avg_ms = val_as_f64(&r[0]).unwrap_or(0.0);
                if avg_ms >= 500.0 {
                    report.findings.push(InspectionFinding {
                        severity: if avg_ms >= 2000.0 { FindingSeverity::P1 } else { FindingSeverity::P2 },
                        category: "slow_sql".into(),
                        title: format!("慢 SQL 平均耗时 {avg_ms:.1} ms"),
                        detail: format!("累计执行 {} 次。", val_as_i64(&r[1]).unwrap_or(0)),
                        evidence: Some(val_as_str(&r[2])),
                        suggested_sql: None,
                    });
                }
            }
        }
        Err(_) => {
            report.skipped_checks.push(SkippedCheck {
                check: "performance_schema_digest".into(),
                reason: "performance_schema 不可用或无权限（常见于 TiDB/受限账号），已跳过摘要分析".into(),
            });
        }
    }

    // 4. Long transactions (information_schema.innodb_trx)
    match driver
        .probe_rows(
            "SELECT trx_id, trx_mysql_thread_id, TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS secs, LEFT(trx_query, 120) \
             FROM information_schema.innodb_trx WHERE TIMESTAMPDIFF(SECOND, trx_started, NOW()) > 30 LIMIT 5",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            report.metrics.insert("longTransactions".into(), json!(rows.len()));
            report.checks.push(InspectionCheck {
                name: "long_transactions".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} trx > 30s", rows.len()),
            });
            if !rows.is_empty() {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P1,
                    category: "transactions".into(),
                    title: format!("检测到 {} 个超过 30s 的长事务", rows.len()),
                    detail: "长事务会导致 undo log 膨胀与行锁阻塞。".into(),
                    evidence: Some(val_as_str(&rows[0][3])),
                    suggested_sql: Some("SELECT trx_id, trx_state, trx_started, trx_rows_locked, trx_query FROM information_schema.innodb_trx;".into()),
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "long_transactions".into(),
            reason: e.to_string(),
        }),
    }

    // 5. Keyless InnoDB tables & fragmentation
    match driver
        .probe_rows(
            "SELECT TABLE_SCHEMA, TABLE_NAME, ROUND((DATA_FREE / 1048576), 1) AS free_mb, \
             ROUND((DATA_LENGTH + INDEX_LENGTH) / 1048576, 1) AS total_mb \
             FROM information_schema.TABLES \
             WHERE TABLE_SCHEMA NOT IN ('mysql','information_schema','performance_schema','sys') \
             AND DATA_FREE > 52428800 \
             ORDER BY DATA_FREE DESC LIMIT 5",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            for r in &rows {
                let tbl = format!("{}.{}", val_as_str(&r[0]), val_as_str(&r[1]));
                let free_mb = val_as_f64(&r[2]).unwrap_or(0.0);
                let total_mb = val_as_f64(&r[3]).unwrap_or(1.0).max(1.0);
                if free_mb / total_mb >= 0.25 {
                    report.findings.push(InspectionFinding {
                        severity: FindingSeverity::P2,
                        category: "fragmentation".into(),
                        title: format!("表 {tbl} 存在约 {free_mb:.1} MB 碎片空间"),
                        detail: "建议在业务低峰期评估执行 OPTIMIZE TABLE 回收空间。".into(),
                        evidence: None,
                        suggested_sql: Some(format!("OPTIMIZE TABLE `{}`.`{}`;", val_as_str(&r[0]), val_as_str(&r[1]))),
                    });
                }
            }
            report.checks.push(InspectionCheck {
                name: "table_fragmentation".into(),
                status: "ok".into(),
                detail: format!("{} high-free-space tables checked", rows.len()),
            });
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "table_fragmentation".into(),
            reason: e.to_string(),
        }),
    }

    // 6. Tables without primary key
    match driver
        .probe_rows(
            "SELECT t.TABLE_SCHEMA, t.TABLE_NAME \
             FROM information_schema.TABLES t \
             LEFT JOIN information_schema.TABLE_CONSTRAINTS c \
               ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME AND c.CONSTRAINT_TYPE = 'PRIMARY KEY' \
             WHERE t.TABLE_TYPE = 'BASE TABLE' \
             AND t.TABLE_SCHEMA NOT IN ('mysql','information_schema','performance_schema','sys') \
             AND c.CONSTRAINT_NAME IS NULL LIMIT 10",
            10,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            if !rows.is_empty() {
                let names: Vec<String> = rows
                    .iter()
                    .take(5)
                    .map(|r| format!("{}.{}", val_as_str(&r[0]), val_as_str(&r[1])))
                    .collect();
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P2,
                    category: "schema".into(),
                    title: format!("发现 {} 张表缺少主键", rows.len()),
                    detail: "无主键 InnoDB 表会导致主从复制行扫描变慢与隐式 6 字节聚簇键开销。".into(),
                    evidence: Some(names.join(", ")),
                    suggested_sql: None,
                });
            }
            report.checks.push(InspectionCheck {
                name: "primary_key_check".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} keyless tables", rows.len()),
            });
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "primary_key_check".into(),
            reason: e.to_string(),
        }),
    }
}

async fn fetch_kv_map(driver: &dyn DbDriver, sql: &str) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    if let Ok((_, rows)) = driver.probe_rows(sql, 2000, PROBE_TIMEOUT_SECS).await {
        for r in rows {
            if r.len() >= 2 {
                map.insert(val_as_str(&r[0]).to_ascii_lowercase(), val_as_str(&r[1]));
            }
        }
    }
    map
}
