use mateone_db_core::DbDriver;
use serde_json::json;

use crate::model::{
    InspectionCheck, InspectionFinding, InspectionReport, FindingSeverity, SkippedCheck,
};

pub async fn run_mongodb_checks(driver: &dyn DbDriver, report: &mut InspectionReport) {
    let tables = match driver.list_tables(None, None).await {
        Ok(t) => t,
        Err(e) => {
            report.skipped_checks.push(SkippedCheck {
                check: "collections".into(),
                reason: e.to_string(),
            });
            return;
        }
    };
    report.metrics.insert("collectionCount".into(), json!(tables.len()));
    report.checks.push(InspectionCheck {
        name: "collections".into(),
        status: "ok".into(),
        detail: format!("{} collections accessible", tables.len()),
    });
    if tables.len() > 200 {
        report.findings.push(InspectionFinding {
            severity: FindingSeverity::P2,
            category: "schema".into(),
            title: format!("集合数量较多（{}）", tables.len()),
            detail: "过多集合会增加 WiredTiger 文件句柄与元数据内存压力。".into(),
            evidence: None,
            suggested_sql: None,
        });
    }
}
