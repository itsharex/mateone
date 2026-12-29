use mateone_db_core::DbDriver;
use serde_json::json;

use crate::model::{
    val_as_f64, val_as_i64, val_as_str, FindingSeverity, InspectionCheck, InspectionFinding,
    InspectionReport, SkippedCheck,
};

const PROBE_TIMEOUT_SECS: u64 = 8;

pub async fn run_postgres_checks(driver: &dyn DbDriver, report: &mut InspectionReport) {
    // 1. Connections & idle-in-transaction
    match driver
        .probe_rows(
            "SELECT \
               (SELECT setting::int FROM pg_settings WHERE name = 'max_connections') AS max_conn, \
               COUNT(*)::int AS total_conn, \
               COUNT(*) FILTER (WHERE state = 'active')::int AS active_conn, \
               COUNT(*) FILTER (WHERE state = 'idle in transaction' AND now() - state_change > interval '60 seconds')::int AS long_idle_tx \
             FROM pg_stat_activity",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) if !rows.is_empty() => {
            let max_conn = val_as_i64(&rows[0][0]).unwrap_or(100).max(1);
            let total = val_as_i64(&rows[0][1]).unwrap_or(0);
            let active = val_as_i64(&rows[0][2]).unwrap_or(0);
            let long_idle_tx = val_as_i64(&rows[0][3]).unwrap_or(0);
            let pct = (total as f64 / max_conn as f64) * 100.0;
            report.metrics.insert("connections".into(), json!(format!("{total}/{max_conn} ({pct:.1}%)")));
            report.metrics.insert("activeConnections".into(), json!(active));
            report.metrics.insert("longIdleTransactions".into(), json!(long_idle_tx));
            report.checks.push(InspectionCheck {
                name: "connection_pool".into(),
                status: if pct >= 85.0 || long_idle_tx > 0 { "warn".into() } else { "ok".into() },
                detail: format!("{total}/{max_conn} ({pct:.1}%), active={active}, idle_in_tx>60s={long_idle_tx}"),
            });
            if pct >= 90.0 {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P0,
                    category: "connections".into(),
                    title: "连接池接近耗尽".into(),
                    detail: format!("当前连接数 {total}/{max_conn}（{pct:.1}%），可能导致业务新连接拒绝。"),
                    evidence: None,
                    suggested_sql: Some("SELECT pid, usename, state, now() - query_start AS duration, left(query, 120) FROM pg_stat_activity ORDER BY query_start ASC LIMIT 20;".into()),
                });
            } else if pct >= 75.0 {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P1,
                    category: "connections".into(),
                    title: "连接数偏高".into(),
                    detail: format!("当前连接数 {total}/{max_conn}（{pct:.1}%），建议检查连接池复用或接入 PgBouncer。"),
                    evidence: None,
                    suggested_sql: None,
                });
            }
            if long_idle_tx > 0 {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P1,
                    category: "transactions".into(),
                    title: format!("存在 {long_idle_tx} 个长空闲事务（>60s）"),
                    detail: "长时间 idle in transaction 会阻止 autovacuum 回收死元组并持有锁。".into(),
                    evidence: None,
                    suggested_sql: Some("SELECT pid, usename, now() - state_change AS idle_for, left(query, 120) FROM pg_stat_activity WHERE state = 'idle in transaction' ORDER BY state_change ASC LIMIT 10;".into()),
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "connection_pool".into(),
            reason: e.to_string(),
        }),
        _ => {}
    }

    // 2. Buffer cache hit ratio
    match driver
        .probe_rows(
            "SELECT CASE WHEN (blks_hit + blks_read) = 0 THEN 100.0 \
                    ELSE round(100.0 * blks_hit / (blks_hit + blks_read), 2)::float8 END AS hit_ratio \
             FROM pg_stat_database WHERE datname = current_database()",
            1,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) if !rows.is_empty() => {
            let ratio = val_as_f64(&rows[0][0]).unwrap_or(100.0);
            report.metrics.insert("cacheHitRatioPct".into(), json!(format!("{ratio:.2}%")));
            report.checks.push(InspectionCheck {
                name: "cache_hit_ratio".into(),
                status: if ratio < 95.0 { "warn".into() } else { "ok".into() },
                detail: format!("{ratio:.2}%"),
            });
            if ratio < 90.0 {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P1,
                    category: "memory".into(),
                    title: "缓存命中率偏低".into(),
                    detail: format!("当前库块缓存命中率仅 {ratio:.2}%（建议 ≥95%），存在较多磁盘物理读。"),
                    evidence: None,
                    suggested_sql: None,
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "cache_hit_ratio".into(),
            reason: e.to_string(),
        }),
        _ => {}
    }

    // 3. Blocking lock chains
    match driver
        .probe_rows(
            "SELECT a.pid, pg_blocking_pids(a.pid)::text, left(a.query, 120) \
             FROM pg_stat_activity a WHERE cardinality(pg_blocking_pids(a.pid)) > 0 LIMIT 10",
            10,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            report.metrics.insert("blockedQueries".into(), json!(rows.len()));
            report.checks.push(InspectionCheck {
                name: "blocking_locks".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} blocked sessions", rows.len()),
            });
            if !rows.is_empty() {
                let sample = format!("pid={} blocked_by={}", val_as_str(&rows[0][0]), val_as_str(&rows[0][1]));
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P0,
                    category: "locks".into(),
                    title: format!("检测到 {} 个锁阻塞会话", rows.len()),
                    detail: "当前存在行锁/表锁等待链，可能拖慢业务吞吐。".into(),
                    evidence: Some(sample),
                    suggested_sql: Some("SELECT a.pid, pg_blocking_pids(a.pid), now() - a.query_start AS wait_time, left(a.query, 160) FROM pg_stat_activity a WHERE cardinality(pg_blocking_pids(a.pid)) > 0;".into()),
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "blocking_locks".into(),
            reason: e.to_string(),
        }),
    }

    // 4. Slow queries (pg_stat_statements with graceful fallback to active pg_stat_activity)
    match driver
        .probe_rows(
            "SELECT round(mean_exec_time::numeric, 2)::float8, calls::bigint, left(query, 160) \
             FROM pg_stat_statements ORDER BY mean_exec_time DESC LIMIT 5",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            report.checks.push(InspectionCheck {
                name: "slow_queries".into(),
                status: "ok".into(),
                detail: format!("pg_stat_statements top {} sampled", rows.len()),
            });
            for r in rows {
                let mean_ms = val_as_f64(&r[0]).unwrap_or(0.0);
                if mean_ms >= 500.0 {
                    report.findings.push(InspectionFinding {
                        severity: if mean_ms >= 2000.0 { FindingSeverity::P1 } else { FindingSeverity::P2 },
                        category: "slow_sql".into(),
                        title: format!("高频慢 SQL 平均耗时 {mean_ms:.1} ms"),
                        detail: format!("调用次数 {} 次，建议先执行 EXPLAIN 分析索引覆盖情况。", val_as_i64(&r[1]).unwrap_or(0)),
                        evidence: Some(val_as_str(&r[2])),
                        suggested_sql: None,
                    });
                }
            }
        }
        Err(_) => {
            report.skipped_checks.push(SkippedCheck {
                check: "pg_stat_statements".into(),
                reason: "pg_stat_statements 不可用或无权限，已降级为活跃长查询检查".into(),
            });
            if let Ok((_, rows)) = driver
                .probe_rows(
                    "SELECT pid, round(extract(epoch from (now() - query_start))::numeric, 1)::float8, left(query, 120) \
                     FROM pg_stat_activity WHERE state = 'active' AND pid <> pg_backend_pid() \
                     AND now() - query_start > interval '5 seconds' LIMIT 5",
                    5,
                    PROBE_TIMEOUT_SECS,
                )
                .await
            {
                if !rows.is_empty() {
                    report.findings.push(InspectionFinding {
                        severity: FindingSeverity::P1,
                        category: "slow_sql".into(),
                        title: format!("当前存在 {} 个运行超过 5s 的活跃查询", rows.len()),
                        detail: "请结合执行计划排查全表扫描或锁等待。".into(),
                        evidence: Some(val_as_str(&rows[0][2])),
                        suggested_sql: None,
                    });
                }
            }
        }
    }

    // 5. Dead-tuple bloat
    match driver
        .probe_rows(
            "SELECT schemaname || '.' || relname, n_live_tup::bigint, n_dead_tup::bigint, \
             round(100.0 * n_dead_tup / GREATEST(n_live_tup + n_dead_tup, 1), 1)::float8 AS dead_pct \
             FROM pg_stat_user_tables WHERE n_dead_tup > 10000 \
             ORDER BY n_dead_tup DESC LIMIT 5",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            report.checks.push(InspectionCheck {
                name: "table_bloat".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} bloated table candidates", rows.len()),
            });
            for r in rows {
                let tbl = val_as_str(&r[0]);
                let dead = val_as_i64(&r[2]).unwrap_or(0);
                let pct = val_as_f64(&r[3]).unwrap_or(0.0);
                if pct >= 20.0 {
                    report.findings.push(InspectionFinding {
                        severity: FindingSeverity::P2,
                        category: "bloat".into(),
                        title: format!("表 {tbl} 死元组占比 {pct:.1}%"),
                        detail: format!("当前 dead_tup={dead}，建议检查 autovacuum 策略并择机执行 VACUUM ANALYZE。"),
                        evidence: None,
                        suggested_sql: Some(format!("VACUUM (ANALYZE) {tbl};")),
                    });
                }
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "table_bloat".into(),
            reason: e.to_string(),
        }),
    }

    // 6. Unused & invalid indexes
    match driver
        .probe_rows(
            "SELECT s.schemaname || '.' || s.relname || ' (' || s.indexrelname || ')', \
             pg_relation_size(s.indexrelid)::bigint \
             FROM pg_stat_user_indexes s JOIN pg_index i ON i.indexrelid = s.indexrelid \
             WHERE s.idx_scan = 0 AND NOT i.indisunique AND NOT i.indisprimary \
             AND pg_relation_size(s.indexrelid) > 1048576 \
             ORDER BY pg_relation_size(s.indexrelid) DESC LIMIT 5",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            report.checks.push(InspectionCheck {
                name: "index_hygiene".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} unused indexes >1MB", rows.len()),
            });
            for r in rows {
                let name = val_as_str(&r[0]);
                let mb = val_as_f64(&r[1]).unwrap_or(0.0) / 1_048_576.0;
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P2,
                    category: "indexes".into(),
                    title: format!("未使用索引 {name}"),
                    detail: format!("自统计重置以来扫描次数为 0，占用约 {mb:.1} MB 写入开销（确认低频报表未使用后再清理）。"),
                    evidence: None,
                    suggested_sql: None,
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "index_hygiene".into(),
            reason: e.to_string(),
        }),
    }

    // 7. Replication lag (replica side)
    if let Ok((_, rows)) = driver
        .probe_rows(
            "SELECT CASE WHEN pg_is_in_recovery() THEN COALESCE(extract(epoch from (now() - pg_last_xact_replay_timestamp()))::float8, 0.0) ELSE -1.0 END",
            1,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        if let Some(lag) = rows.first().and_then(|r| r.first()).and_then(val_as_f64) {
            if lag >= 0.0 {
                report.metrics.insert("replicaLagSecs".into(), json!(format!("{lag:.1}")));
                if lag >= 30.0 {
                    report.findings.push(InspectionFinding {
                        severity: if lag >= 300.0 { FindingSeverity::P0 } else { FindingSeverity::P1 },
                        category: "replication".into(),
                        title: format!("从库复制延迟 {lag:.1}s"),
                        detail: "请排查主库 WAL 产生速率与从库回放阻塞。".into(),
                        evidence: None,
                        suggested_sql: None,
                    });
                }
            }
        }
    }
}
