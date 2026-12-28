use std::collections::BTreeSet;

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::types::ArtifactCapabilities;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuditSeverity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditIssue {
    pub severity: AuditSeverity,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditCheck {
    pub id: String,
    pub passed: bool,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditReport {
    pub score: u8,
    pub issues: Vec<AuditIssue>,
    pub checks: Vec<AuditCheck>,
    pub has_errors: bool,
}

/// Performs deterministic static verification on an artifact's HTML, supporting files,
/// declared capabilities, and JSON script blocks.
pub fn verify_html_and_files(
    html: &str,
    file_paths: &[String],
    capabilities: &ArtifactCapabilities,
    is_3d: bool,
) -> AuditReport {
    let mut issues = Vec::new();
    let mut checks = Vec::new();

    // 1. Doctype check
    let trimmed = html.trim_start().to_ascii_lowercase();
    let has_doctype = trimmed.starts_with("<!doctype html>");
    checks.push(AuditCheck {
        id: "doctype".into(),
        passed: has_doctype,
        label: "HTML5 doctype present".into(),
    });
    if !has_doctype {
        issues.push(AuditIssue {
            severity: AuditSeverity::Warning,
            code: "missing_doctype".into(),
            message: "Page omits <!doctype html>; runtime wrapper will inject one automatically."
                .into(),
        });
    }

    // 2. Title check
    let has_title = Regex::new(r"(?is)<title\b[^>]*>\s*[^<\s]+")
        .map(|re| re.is_match(html))
        .unwrap_or(false);
    checks.push(AuditCheck {
        id: "title".into(),
        passed: has_title,
        label: "Non-empty <title> tag".into(),
    });
    if !has_title {
        issues.push(AuditIssue {
            severity: AuditSeverity::Warning,
            code: "missing_title".into(),
            message: "Add a <title> tag for clearer display in Artifact Hub and exported HTML.".into(),
        });
    }

    // 3. Balanced <script> tags
    let open_scripts = Regex::new(r"(?i)<script\b")
        .map(|re| re.find_iter(html).count())
        .unwrap_or(0);
    let close_scripts = Regex::new(r"(?i)</script\s*>")
        .map(|re| re.find_iter(html).count())
        .unwrap_or(0);
    let scripts_balanced = open_scripts == close_scripts;
    checks.push(AuditCheck {
        id: "scripts_balanced".into(),
        passed: scripts_balanced,
        label: "Balanced <script> tags".into(),
    });
    if !scripts_balanced {
        issues.push(AuditIssue {
            severity: AuditSeverity::Error,
            code: "unbalanced_script_tags".into(),
            message: format!(
                "Found {open_scripts} opening <script> tags but {close_scripts} closing </script> tags."
            ),
        });
    }

    // 4. Valid JSON inside <script type="application/json">
    let mut json_ok = true;
    if let Ok(re) = Regex::new(r#"(?is)<script\b[^>]*type\s*=\s*["']application/json["'][^>]*>(.*?)</script>"#) {
        for cap in re.captures_iter(html) {
            if let Some(m) = cap.get(1) {
                if serde_json::from_str::<serde_json::Value>(m.as_str().trim()).is_err() {
                    json_ok = false;
                    issues.push(AuditIssue {
                        severity: AuditSeverity::Error,
                        code: "invalid_json_block".into(),
                        message: "Embedded <script type=\"application/json\"> contains invalid JSON."
                            .into(),
                    });
                }
            }
        }
    }
    checks.push(AuditCheck {
        id: "json_blocks".into(),
        passed: json_ok,
        label: "Embedded JSON blocks valid".into(),
    });

    // 5. Broken relative asset references
    let existing: BTreeSet<String> = file_paths
        .iter()
        .map(|p| p.to_ascii_lowercase())
        .collect();
    let mut broken_refs = Vec::new();
    if let Ok(re) = Regex::new(r#"(?is)\b(?:src|href)\s*=\s*["']([^"']+)["']"#) {
        for cap in re.captures_iter(html) {
            let Some(m) = cap.get(1) else { continue };
            let raw = m.as_str().trim();
            if raw.is_empty()
                || raw.starts_with('#')
                || raw.starts_with("http://")
                || raw.starts_with("https://")
                || raw.starts_with("data:")
                || raw.starts_with("blob:")
                || raw.starts_with("mailto:")
                || raw.starts_with("javascript:")
                || raw.starts_with("/a/")
                || raw.starts_with("/_blob/")
                || raw.starts_with("//")
                || raw.contains("${")
                || raw.contains("{{")
            {
                continue;
            }
            let cleaned = raw
                .split(['?', '#'])
                .next()
                .unwrap_or(raw)
                .trim_start_matches("./")
                .trim_start_matches('/');
            if cleaned.is_empty() {
                continue;
            }
            if !existing.contains(&cleaned.to_ascii_lowercase()) {
                broken_refs.push(raw.to_string());
            }
        }
    }
    checks.push(AuditCheck {
        id: "relative_refs".into(),
        passed: broken_refs.is_empty(),
        label: "Relative file references valid".into(),
    });
    for r in broken_refs.into_iter().take(8) {
        issues.push(AuditIssue {
            severity: AuditSeverity::Warning,
            code: "broken_relative_ref".into(),
            message: format!("Referenced relative file not found in this version: {r}"),
        });
    }

    // 6. Undeclared runtime capability calls
    let mut undeclared = Vec::new();
    if let Ok(re) = Regex::new(r#"(?is)(?:claude|mateone\.artifact)\.use\(\s*["']([a-z0-9_-]+)["']\s*\)"#) {
        for cap in re.captures_iter(html) {
            if let Some(m) = cap.get(1) {
                let cap_name = m.as_str().to_ascii_lowercase();
                if cap_name != "permissions" && !capabilities.has(&cap_name) {
                    if !undeclared.contains(&cap_name) {
                        undeclared.push(cap_name);
                    }
                }
            }
        }
    }
    checks.push(AuditCheck {
        id: "capabilities".into(),
        passed: undeclared.is_empty(),
        label: "Runtime capabilities declared".into(),
    });
    for cap_name in undeclared {
        issues.push(AuditIssue {
            severity: AuditSeverity::Warning,
            code: "undeclared_capability".into(),
            message: format!(
                "Page calls use(\"{cap_name}\") but capability \"{cap_name}\" is not declared."
            ),
        });
    }

    // 7. Flag inline javascript: URIs
    let has_js_uri = Regex::new(r#"(?is)\b(?:href|src)\s*=\s*["']\s*javascript:"#)
        .map(|re| re.is_match(html))
        .unwrap_or(false);
    if has_js_uri {
        issues.push(AuditIssue {
            severity: AuditSeverity::Error,
            code: "javascript_uri".into(),
            message: "Unsafe javascript: URI detected in HTML attributes.".into(),
        });
    }
    checks.push(AuditCheck {
        id: "no_js_uri".into(),
        passed: !has_js_uri,
        label: "No javascript: URIs".into(),
    });

    // 8. 3D scene manifest / script check
    if is_3d {
        let has_manifest = existing.contains("scene.mate3d.json");
        let has_bpy = existing.contains("build_scene.py");
        checks.push(AuditCheck {
            id: "scene3d_metadata".into(),
            passed: has_manifest || has_bpy,
            label: "3D scene manifest or Blender script present".into(),
        });
        if !has_manifest && !has_bpy {
            issues.push(AuditIssue {
                severity: AuditSeverity::Info,
                code: "scene3d_no_manifest".into(),
                message: "Consider adding scene.mate3d.json or build_scene.py for full 3D Studio telemetry.".into(),
            });
        }
    }

    let mut score: i32 = 100;
    let mut has_errors = false;
    for issue in &issues {
        match issue.severity {
            AuditSeverity::Error => {
                score -= 25;
                has_errors = true;
            }
            AuditSeverity::Warning => score -= 8,
            AuditSeverity::Info => score -= 2,
        }
    }
    let score = score.clamp(0, 100) as u8;

    AuditReport {
        score,
        issues,
        checks,
        has_errors,
    }
}
