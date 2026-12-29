use crate::model::{FindingSeverity, InspectionReport};

pub fn compute_score_and_grade(report: &mut InspectionReport) {
    let mut penalty: i32 = 0;
    let mut p0 = 0usize;
    let mut p1 = 0usize;
    let mut p2 = 0usize;

    for f in &report.findings {
        match f.severity {
            FindingSeverity::P0 => {
                penalty += 25;
                p0 += 1;
            }
            FindingSeverity::P1 => {
                penalty += 10;
                p1 += 1;
            }
            FindingSeverity::P2 => {
                penalty += 4;
                p2 += 1;
            }
            FindingSeverity::Info => {}
        }
    }

    let score = (100 - penalty).clamp(0, 100) as u8;
    let grade = if score >= 90 {
        "A"
    } else if score >= 75 {
        "B"
    } else if score >= 60 {
        "C"
    } else if score >= 45 {
        "D"
    } else {
        "F"
    }
    .to_string();

    report.health_score = score;
    report.grade = grade.clone();
    report.summary = format!(
        "{} {} 健康评分 {score}/100 ({grade}) · P0:{p0} P1:{p1} P2:{p2} · 通过 {} 项 · 降级跳过 {} 项",
        report.variant,
        report.version,
        report.checks.iter().filter(|c| c.status == "ok").count(),
        report.skipped_checks.len(),
    );
    report.markdown = render_inspection_markdown(report);
}

pub fn render_inspection_markdown(report: &InspectionReport) -> String {
    let mut md = String::with_capacity(1024);
    md.push_str(&format!(
        "# 数据库巡检报告：{}\n\n",
        report.connection_name
    ));
    md.push_str(&format!(
        "- **引擎与版本**：`{}` ({} {})\n",
        report.engine.as_str(),
        report.variant,
        report.version
    ));
    md.push_str(&format!(
        "- **健康评分**：**{}/100（{}）**\n",
        report.health_score, report.grade
    ));
    md.push_str(&format!("- **耗时**：{} ms\n\n", report.elapsed_ms));

    if !report.metrics.is_empty() {
        md.push_str("## 核心指标\n\n| 指标 | 值 |\n| --- | --- |\n");
        for (k, v) in &report.metrics {
            let s = match v {
                serde_json::Value::String(st) => st.clone(),
                other => other.to_string(),
            };
            md.push_str(&format!("| `{k}` | `{s}` |\n"));
        }
        md.push('\n');
    }

    if report.findings.is_empty() {
        md.push_str("## 发现的问题\n\n未检测到异常风险项。\n\n");
    } else {
        md.push_str("## 发现的问题\n\n");
        for f in &report.findings {
            let sev = format!("{:?}", f.severity);
            md.push_str(&format!("### [{sev}] {}（{}）\n\n", f.title, f.category));
            md.push_str(&format!("{}\n\n", f.detail));
            if let Some(ref ev) = f.evidence {
                md.push_str(&format!("**证据**：`{ev}`\n\n"));
            }
            if let Some(ref sql) = f.suggested_sql {
                md.push_str(&format!("```sql\n{sql}\n```\n\n"));
            }
        }
    }

    if !report.skipped_checks.is_empty() {
        md.push_str("## 降级/跳过检查\n\n");
        for sk in &report.skipped_checks {
            md.push_str(&format!("- **{}**：{}\n", sk.check, sk.reason));
        }
        md.push('\n');
    }

    md
}
