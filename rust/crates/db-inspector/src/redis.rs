use std::collections::HashMap;

use mateone_db_core::DbDriver;
use serde_json::json;

use crate::model::{
    FindingSeverity, InspectionCheck, InspectionFinding, InspectionReport, SkippedCheck,
};

const PROBE_TIMEOUT_SECS: u64 = 6;

pub async fn run_redis_checks(driver: &dyn DbDriver, report: &mut InspectionReport) {
    let info_raw = match driver.probe_rows("INFO", 1, PROBE_TIMEOUT_SECS).await {
        Ok((_, rows)) => rows
            .first()
            .and_then(|r| r.get(1))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        Err(e) => {
            report.skipped_checks.push(SkippedCheck {
                check: "redis_info".into(),
                reason: e.to_string(),
            });
            return;
        }
    };

    let kv = parse_redis_info(&info_raw);
    let used_mem = kv.get("used_memory").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
    let max_mem = kv.get("maxmemory").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
    let frag = kv.get("mem_fragmentation_ratio").and_then(|s| s.parse::<f64>().ok()).unwrap_or(1.0);
    let evicted = kv.get("evicted_keys").and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
    let clients = kv.get("connected_clients").and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
    let hits = kv.get("keyspace_hits").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
    let misses = kv.get("keyspace_misses").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);

    report.metrics.insert("usedMemoryMB".into(), json!(format!("{:.1}", used_mem / 1_048_576.0)));
    report.metrics.insert("fragmentationRatio".into(), json!(format!("{frag:.2}")));
    report.metrics.insert("connectedClients".into(), json!(clients));
    report.metrics.insert("evictedKeys".into(), json!(evicted));

    if hits + misses > 0.0 {
        let hit_pct = (hits / (hits + misses)) * 100.0;
        report.metrics.insert("cacheHitRatePct".into(), json!(format!("{hit_pct:.2}%")));
        if hit_pct < 75.0 {
            report.findings.push(InspectionFinding {
                severity: FindingSeverity::P1,
                category: "cache".into(),
                title: format!("缓存命中率偏低（{hit_pct:.1}%）"),
                detail: "存在较高缓存穿透或 TTL 设置过短风险。".into(),
                evidence: None,
                suggested_sql: None,
            });
        }
    }

    if max_mem > 0.0 {
        let mem_pct = (used_mem / max_mem) * 100.0;
        report.metrics.insert("memoryUsedPct".into(), json!(format!("{mem_pct:.1}%")));
        if mem_pct >= 90.0 {
            report.findings.push(InspectionFinding {
                severity: FindingSeverity::P0,
                category: "memory".into(),
                title: format!("Redis 内存使用率达到 {mem_pct:.1}%"),
                detail: "接近 maxmemory 上限，即将触发驱逐或 OOM 拒写。".into(),
                evidence: None,
                suggested_sql: None,
            });
        } else if mem_pct >= 80.0 {
            report.findings.push(InspectionFinding {
                severity: FindingSeverity::P1,
                category: "memory".into(),
                title: format!("Redis 内存使用率偏高（{mem_pct:.1}%）"),
                detail: "建议扩容或排查大 Key 与未设过期时间的 Key。".into(),
                evidence: None,
                suggested_sql: None,
            });
        }
    } else {
        report.findings.push(InspectionFinding {
            severity: FindingSeverity::P2,
            category: "memory".into(),
            title: "未配置 maxmemory 上限".into(),
            detail: "建议设置 maxmemory 与合适的淘汰策略，避免突发流量打爆宿主机内存。".into(),
            evidence: None,
            suggested_sql: None,
        });
    }

    if frag > 1.8 && used_mem > 50.0 * 1_048_576.0 {
        report.findings.push(InspectionFinding {
            severity: FindingSeverity::P2,
            category: "memory".into(),
            title: format!("内存碎片率偏高（{frag:.2}）"),
            detail: "可评估开启 activedefrag 或低峰期主从切换重建。".into(),
            evidence: None,
            suggested_sql: None,
        });
    }

    if evicted > 0 {
        report.findings.push(InspectionFinding {
            severity: FindingSeverity::P1,
            category: "memory".into(),
            title: format!("累计发生 {evicted} 次 Key 淘汰驱逐"),
            detail: "表明内存压力导致业务数据被提前淘汰。".into(),
            evidence: None,
            suggested_sql: None,
        });
    }

    report.checks.push(InspectionCheck {
        name: "redis_info".into(),
        status: "ok".into(),
        detail: format!("used={:.1}MB, clients={clients}, frag={frag:.2}", used_mem / 1_048_576.0),
    });

    // Slowlog check
    if let Ok((_, rows)) = driver.probe_rows("SLOWLOG LEN", 1, PROBE_TIMEOUT_SECS).await {
        if let Some(len) = rows.first().and_then(|r| r.get(1)).and_then(|v| v.as_i64()) {
            report.metrics.insert("slowlogLen".into(), json!(len));
            report.checks.push(InspectionCheck {
                name: "slowlog".into(),
                status: if len > 0 { "warn".into() } else { "ok".into() },
                detail: format!("{len} entries"),
            });
            if len >= 20 {
                report.findings.push(InspectionFinding {
                    severity: FindingSeverity::P1,
                    category: "latency".into(),
                    title: format!("慢日志存在 {len} 条记录"),
                    detail: "请运行 SLOWLOG GET 10 检查是否出现大 Key 操作或阻塞命令。".into(),
                    evidence: None,
                    suggested_sql: Some("SLOWLOG GET 10".into()),
                });
            }
        }
    }
}

pub fn parse_redis_info(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = t.split_once(':') {
            map.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    map
}
