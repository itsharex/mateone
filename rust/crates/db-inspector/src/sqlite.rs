use std::path::Path;

use mateone_db_core::DbDriver;
use serde_json::json;

use crate::model::{
    val_as_i64, val_as_str, FindingSeverity, InspectionCheck, InspectionFinding, InspectionReport,
    SkippedCheck,
};

const PROBE_TIMEOUT_SECS: u64 = 8;

pub async fn run_sqlite_checks(
    driver: &dyn DbDriver,
    file_path: Option<&str>,
    report: &mut InspectionReport,
) {
    // 1. Storage & fragmentation metrics (run independent scalar pragmas concurrently)
    let (page_count_opt, page_size_opt, freelist_opt, journal_opt) = tokio::join!(
        scalar_i64(driver, "PRAGMA page_count"),
        scalar_i64(driver, "PRAGMA page_size"),
        scalar_i64(driver, "PRAGMA freelist_count"),
        scalar_str(driver, "PRAGMA journal_mode"),
    );
    let page_count = page_count_opt.unwrap_or(0);
    let page_size = page_size_opt.unwrap_or(4096);
    let freelist_count = freelist_opt.unwrap_or(0);
    let total_bytes = page_count.saturating_mul(page_size);
    let free_bytes = freelist_count.saturating_mul(page_size);
    let frag_pct = if page_count > 0 {
        (freelist_count as f64 / page_count as f64) * 100.0
    } else {
        0.0
    };
    report.metrics.insert("dbSizeBytes".into(), json!(total_bytes));
    report.metrics.insert("reclaimableBytes".into(), json!(free_bytes));
    report.metrics.insert("fragmentationPct".into(), json!(format!("{frag_pct:.1}%")));

    let journal_mode = journal_opt.unwrap_or_else(|| "unknown".into());
    report.metrics.insert("journalMode".into(), json!(journal_mode));

    if !journal_mode.eq_ignore_ascii_case("wal") && total_bytes > 1024 * 1024 {
        report.findings.push(InspectionFinding {
            severity: FindingSeverity::P2,
            category: "concurrency".into(),
            title: format!("建议启用 WAL 日志模式（当前：{journal_mode}）"),
            detail: "WAL 模式可显著提升读写并发吞吐并降低锁冲突。".into(),
            evidence: None,
            suggested_sql: Some("PRAGMA journal_mode = WAL;".into()),
        });
    }

    if frag_pct >= 25.0 && free_bytes >= 64 * 1024 {
        report.findings.push(InspectionFinding {
            severity: FindingSeverity::P2,
            category: "fragmentation".into(),
            title: format!("数据库存在 {frag_pct:.1}% 空闲页碎片"),
            detail: format!("可回收约 {} KB 磁盘空间。", free_bytes / 1024),
            evidence: Some(format!("freelist={freelist_count} / pages={page_count}")),
            suggested_sql: Some("VACUUM;".into()),
        });
    }

    report.checks.push(InspectionCheck {
        name: "storage_and_fragmentation".into(),
        status: if frag_pct >= 25.0 { "warn".into() } else { "ok".into() },
        detail: format!("size={}KB, free={}KB ({frag_pct:.1}%), journal={journal_mode}", total_bytes / 1024, free_bytes / 1024),
    });

    // 2. Quick integrity check
    match driver.probe_rows("PRAGMA quick_check(5)", 5, PROBE_TIMEOUT_SECS).await {
        Ok((_, rows)) => {
            let first = rows
                .first()
                .and_then(|r| r.first())
                .map(val_as_str)
                .unwrap_or_default();
            if first.eq_ignore_ascii_case("ok") {
                report.checks.push(InspectionCheck {
                    name: "integrity_check".into(),
                    status: "ok".into(),
                    detail: "PRAGMA quick_check = ok".into(),
                });
            } else {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P0,
                    category: "integrity".into(),
                    title: "SQLite 完整性校验异常".into(),
                    detail: "检测到潜在页损坏或索引不一致，请立即备份并排查。".into(),
                    evidence: Some(first),
                    suggested_sql: Some("PRAGMA integrity_check;".into()),
                });
                report.checks.push(InspectionCheck {
                    name: "integrity_check".into(),
                    status: "fail".into(),
                    detail: "integrity errors detected".into(),
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "integrity_check".into(),
            reason: e.to_string(),
        }),
    }

    // 3. Foreign key consistency
    match driver.probe_rows("PRAGMA foreign_key_check", 20, PROBE_TIMEOUT_SECS).await {
        Ok((_, rows)) => {
            report.metrics.insert("fkViolations".into(), json!(rows.len()));
            report.checks.push(InspectionCheck {
                name: "foreign_key_check".into(),
                status: if rows.is_empty() { "ok".into() } else { "warn".into() },
                detail: format!("{} violations", rows.len()),
            });
            if !rows.is_empty() {
                let sample = rows
                    .first()
                    .map(|r| format!("table={} rowid={} ref={}", val_as_str(&r[0]), val_as_str(&r[1]), val_as_str(&r[2])))
                    .unwrap_or_default();
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P1,
                    category: "integrity".into(),
                    title: format!("发现 {} 条外键约束违例", rows.len()),
                    detail: "存在孤儿引用记录，可能导致业务查询关联丢失。".into(),
                    evidence: Some(sample),
                    suggested_sql: Some("PRAGMA foreign_key_check;".into()),
                });
            }
        }
        Err(e) => report.skipped_checks.push(SkippedCheck {
            check: "foreign_key_check".into(),
            reason: e.to_string(),
        }),
    }

    // 4. Schema hygiene: tables without explicit primary key via fast single-pragma probe
    let tables = driver.list_tables(None, None).await.unwrap_or_default();
    report.metrics.insert("tableCount".into(), json!(tables.len()));
    let mut keyless = Vec::new();
    let table_names: Vec<String> = tables
        .iter()
        .filter(|t| t.table_type == "TABLE")
        .take(100)
        .map(|t| t.name.clone())
        .collect();
    // Single-pass SQLite pragma_table_info subquery avoids N+1 connection opens.
    let batch_sql = "SELECT m.name FROM sqlite_master m \
        WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' \
        AND NOT EXISTS (SELECT 1 FROM pragma_table_info(m.name) p WHERE p.pk > 0) \
        ORDER BY m.name LIMIT 100";
    if let Ok((_, rows)) = driver.probe_rows(batch_sql, 100, PROBE_TIMEOUT_SECS).await {
        for r in rows {
            if let Some(name) = r.first().map(val_as_str).filter(|s| !s.is_empty()) {
                keyless.push(name);
            }
        }
    } else {
        for name in table_names.into_iter().take(50) {
            if let Ok(detail) = driver.describe_table(None, &name).await {
                if detail.primary_key.is_empty() {
                    keyless.push(name);
                }
            }
        }
    }
    if !keyless.is_empty() {
        report.findings.push(InspectionFinding {
            severity: FindingSeverity::P2,
            category: "schema".into(),
            title: format!("发现 {} 张表未声明显式主键", keyless.len()),
            detail: "建议为业务表显式添加 INTEGER PRIMARY KEY 或业务主键以提升查询与同步可预测性。".into(),
            evidence: Some(keyless.iter().take(5).cloned().collect::<Vec<_>>().join(", ")),
            suggested_sql: None,
        });
    }

    // 5. WAL file bloat check on disk
    if let Some(p) = file_path {
        let wal_str = format!("{p}-wal");
        let wal_path = Path::new(&wal_str);
        if let Ok(meta) = std::fs::metadata(wal_path) {
            let wal_mb = meta.len() as f64 / 1_048_576.0;
            report.metrics.insert("walSizeBytes".into(), json!(meta.len()));
            if wal_mb >= 64.0 {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P1,
                    category: "wal".into(),
                    title: format!("WAL 日志文件偏大（{wal_mb:.1} MB）"),
                    detail: "建议排查是否有长期未关闭的读事务阻止 checkpoint，并执行 TRUNCATE checkpoint。".into(),
                    evidence: None,
                    suggested_sql: Some("PRAGMA wal_checkpoint(TRUNCATE);".into()),
                });
            }
        }
    }
}

async fn scalar_i64(driver: &dyn DbDriver, sql: &str) -> Option<i64> {
    let (_, rows) = driver.probe_rows(sql, 1, PROBE_TIMEOUT_SECS).await.ok()?;
    rows.first()?.first().and_then(val_as_i64)
}

async fn scalar_str(driver: &dyn DbDriver, sql: &str) -> Option<String> {
    let (_, rows) = driver.probe_rows(sql, 1, PROBE_TIMEOUT_SECS).await.ok()?;
    rows.first()?.first().map(val_as_str)
}
