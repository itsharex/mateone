use mateone_db_core::DbDriver;
use serde_json::json;

use crate::model::{
    val_as_i64, val_as_str, FindingSeverity, InspectionCheck, InspectionFinding, InspectionReport,
    SkippedCheck,
};

const PROBE_TIMEOUT_SECS: u64 = 8;

pub async fn run_mssql_checks(driver: &dyn DbDriver, report: &mut InspectionReport) {
    // 1. Blocked requests
    match driver
        .probe_rows(
            "SELECT TOP 10 session_id, blocking_session_id, wait_type, wait_time \
             FROM sys.dm_exec_requests WHERE blocking_session_id > 0 ORDER BY wait_time DESC",
            10,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            report.metrics.insert("blockedRequests".into(), json!(rows.len()));
            report.checks.push(InspectionCheck {
                name: "blocking_chains".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} blocked sessions", rows.len()),
            });
            if !rows.is_empty() {
                let sample = format!(
                    "sid={} blocked_by={} wait={}",
                    val_as_str(&rows[0][0]),
                    val_as_str(&rows[0][1]),
                    val_as_str(&rows[0][2])
                );
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P0,
                    category: "locks".into(),
                    title: format!("SQL Server 存在 {} 个阻塞会话", rows.len()),
                    detail: "请排查长事务或缺失索引导致的锁升级。".into(),
                    evidence: Some(sample),
                    suggested_sql: Some("SELECT session_id, blocking_session_id, wait_type, wait_time, status FROM sys.dm_exec_requests WHERE blocking_session_id > 0;".into()),
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "blocking_chains".into(),
            reason: e.to_string(),
        }),
    }

    // 2. Top wait stats
    match driver
        .probe_rows(
            "SELECT TOP 5 wait_type, wait_time_ms FROM sys.dm_os_wait_stats \
             WHERE wait_type NOT IN ('SLEEP_TASK','LAZYWRITER_SLEEP','BROKER_TO_FLUSH','CHECKPOINT_QUEUE') \
             ORDER BY wait_time_ms DESC",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        Ok((_, rows)) => {
            report.checks.push(InspectionCheck {
                name: "wait_stats".into(),
                status: "ok".into(),
                detail: format!("top {} waits sampled", rows.len()),
            });
            if let Some(top) = rows.first() {
                report.metrics.insert("topWaitType".into(), json!(val_as_str(&top[0])));
                report.metrics.insert("topWaitMs".into(), json!(val_as_i64(&top[1]).unwrap_or(0)));
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "wait_stats".into(),
            reason: e.to_string(),
        }),
    }

    // 3. Missing index hints
    if let Ok((_, rows)) = driver
        .probe_rows(
            "SELECT TOP 5 statement, equality_columns FROM sys.dm_db_missing_index_details",
            5,
            PROBE_TIMEOUT_SECS,
        )
        .await
    {
        if !rows.is_empty() {
            report.findings.push(InspectionFinding {
                severity: FindingSeverity::P2,
                category: "indexes".into(),
                title: format!("SQL Server 提示 {} 处潜在缺失索引", rows.len()),
                detail: "可结合执行频率与写入代价评估补充复合索引。".into(),
                evidence: Some(val_as_str(&rows[0][0])),
                suggested_sql: None,
            });
        }
    }
}
