use mateone_db_core::DbDriver;
use serde_json::{json, Value};

use crate::model::{
    val_as_f64, val_as_i64, val_as_str, FindingSeverity, InspectionCheck, InspectionFinding,
    InspectionReport, SkippedCheck,
};

const PROBE_TIMEOUT_SECS: u64 = 8;

pub async fn run_clickhouse_checks(driver: &dyn DbDriver, report: &mut InspectionReport) {
    // Run independent ClickHouse system-view probes concurrently to cut remote latency ~3x.
    let (parts_res, disks_res, qlog_res, repl_res) = tokio::join!(
        driver.probe_rows(
            "SELECT database, table, count() AS active_parts, sum(bytes_on_disk) AS bytes \
             FROM system.parts WHERE active = 1 \
             GROUP BY database, table HAVING active_parts >= 100 \
             ORDER BY active_parts DESC LIMIT 10",
            10,
            PROBE_TIMEOUT_SECS,
        ),
        driver.probe_rows(
            "SELECT name, free_space, total_space FROM system.disks LIMIT 10",
            10,
            PROBE_TIMEOUT_SECS,
        ),
        driver.probe_rows(
            "SELECT query_duration_ms, left(query, 140) FROM system.query_log \
             WHERE type = 'QueryFinish' AND event_time > now() - INTERVAL 1 DAY AND query_duration_ms >= 2000 \
             ORDER BY query_duration_ms DESC LIMIT 5",
            5,
            PROBE_TIMEOUT_SECS,
        ),
        driver.probe_rows(
            "SELECT database, table, queue_size, absolute_delay FROM system.replicas \
             WHERE queue_size > 20 OR absolute_delay > 60 LIMIT 5",
            5,
            PROBE_TIMEOUT_SECS,
        ),
    );

    // 1. Active parts / too-many-parts risk
    match parts_res {
        Ok((_, rows)) => {
            report.metrics.insert("hotPartTables".into(), json!(rows.len()));
            report.checks.push(InspectionCheck {
                name: "active_parts".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} tables with >=100 active parts", rows.len()),
            });
            for r in rows {
                let parts = val_as_i64(&r[2]).unwrap_or(0);
                let tbl = format!("{}.{}", val_as_str(&r[0]), val_as_str(&r[1]));
                report.findings.push(InspectionFinding {
                    severity: if parts >= 300 { FindingSeverity::P0 } else { FindingSeverity::P1 },
                    category: "parts".into(),
                    title: format!("表 {tbl} 活跃分区碎片过多（{parts} parts）"),
                    detail: "ClickHouse 活跃 parts 过多会触发 Too many parts 写入拒收，请改为批量写入并检查分区键粒度。".into(),
                    evidence: None,
                    suggested_sql: None,
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "active_parts".into(),
            reason: e.to_string(),
        }),
    }

    // 2. Disk free space
    match disks_res {
        Ok((_, rows)) => {
            for r in rows {
                let name = val_as_str(&r[0]);
                let free = val_as_f64(&r[1]).unwrap_or(0.0);
                let total = val_as_f64(&r[2]).unwrap_or(1.0).max(1.0);
                let used_pct = (1.0 - free / total) * 100.0;
                report.metrics.insert(format!("diskUsed_{name}"), json!(format!("{used_pct:.1}%")));
                if used_pct >= 85.0 {
                    report.findings.push(InspectionFinding {
                        severity: if used_pct >= 93.0 { FindingSeverity::P0 } else { FindingSeverity::P1 },
                        category: "storage".into(),
                        title: format!("ClickHouse 磁盘 {name} 使用率 {used_pct:.1}%"),
                        detail: "ClickHouse 后台 merge 需要预留临时空间，磁盘接近满载会导致合并与写入中断。".into(),
                        evidence: None,
                        suggested_sql: None,
                    });
                }
            }
            report.checks.push(InspectionCheck {
                name: "disks".into(),
                status: "ok".into(),
                detail: "disk usage checked".into(),
            });
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "disks".into(),
            reason: e.to_string(),
        }),
    }

    // 3. Recent slow queries (graceful skip when query_log disabled)
    match qlog_res {
        Ok((_, rows)) => {
            report.metrics.insert("slowQueries24h".into(), json!(rows.len()));
            report.checks.push(InspectionCheck {
                name: "query_log".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} queries >=2s in 24h", rows.len()),
            });
            if let Some(top) = rows.first() {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P2,
                    category: "slow_sql".into(),
                    title: format!("24h 内发现 {} 条 ≥2s 慢查询", rows.len()),
                    detail: format!("最慢单条耗时 {} ms。", val_as_i64(&top[0]).unwrap_or(0)),
                    evidence: Some(val_as_str(&top[1])),
                    suggested_sql: None,
                });
            }
        }
        Err(_) => report.skipped_checks.push(SkippedCheck {
            check: "query_log".into(),
            reason: "system.query_log 未开启或无权限".into(),
        }),
    }

    // 4. Replication queue lag
    if let Ok((_, rows)) = repl_res {
        if !rows.is_empty() {
            let sample = rows
                .first()
                .map(|r| format!("{}.{} queue={} delay={}s", val_as_str(&r[0]), val_as_str(&r[1]), val_as_str(&r[2]), val_as_str(&r[3])))
                .unwrap_or_default();
            report.findings.push(InspectionFinding {
                severity: FindingSeverity::P1,
                category: "replication".into(),
                title: format!("{} 个副本表存在复制积压或延迟", rows.len()),
                detail: "请检查 ZooKeeper/Keeper 状态与网络带宽。".into(),
                evidence: Some(sample),
                suggested_sql: None,
            });
        }
    }
    let _ = Value::Null;
}
