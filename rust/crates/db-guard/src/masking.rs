use std::collections::BTreeSet;
use std::sync::OnceLock;

use mateone_db_core::QueryResult;
use regex::Regex;
use serde_json::Value;

const SENSITIVE_COL_TOKENS: &[&str] = &[
    "password",
    "passwd",
    "pwd",
    "secret",
    "api_key",
    "apikey",
    "access_token",
    "refresh_token",
    "auth_token",
    "private_key",
    "id_card",
    "idcard",
    "ssn",
    "bank_card",
    "credit_card",
    "cvv",
    "phone",
    "mobile",
    "cellphone",
];

pub fn is_sensitive_column(col_name: &str) -> bool {
    let lower = col_name.trim().to_ascii_lowercase();
    SENSITIVE_COL_TOKENS
        .iter()
        .any(|tok| lower == *tok || lower.contains(tok))
}

fn secret_value_patterns() -> &'static Vec<(&'static str, Regex)> {
    static PATTERNS: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        let specs = [
            ("private_key", r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"),
            ("bcrypt_hash", r"^\$2[aby]\$\d{2}\$.{20,}"),
            ("argon2_hash", r"^\$argon2(i|d|id)\$"),
            ("openai_style_key", r"\bsk-[A-Za-z0-9_-]{20,}\b"),
            ("github_pat", r"\bgh[pousr]_[A-Za-z0-9]{20,}\b"),
            ("aws_access_key", r"\bAKIA[0-9A-Z]{16}\b"),
            (
                "jwt",
                r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b",
            ),
            ("cn_mobile", r"^1[3-9]\d{9}$"),
            (
                "cn_id_card",
                r"^[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$",
            ),
        ];
        specs
            .into_iter()
            .filter_map(|(name, pat)| Regex::new(pat).ok().map(|re| (name, re)))
            .collect()
    })
}

pub fn matches_sensitive_value(text: &str) -> Option<&'static str> {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.len() < 11 {
        return None;
    }
    for (label, re) in secret_value_patterns() {
        if re.is_match(trimmed) {
            return Some(*label);
        }
    }
    None
}

/// Backwards-compatible wrapper running column-name + value-pattern masking.
pub fn mask_query_result(result: &mut QueryResult) {
    mask_query_result_with_indices(result, &[], true);
}

/// 3-layer anti-bypass masking:
/// 1) Output column name matching
/// 2) AST-derived `forced_sensitive_indices` (catches `SELECT phone AS a`, `SUBSTR(api_key,1,20)`)
/// 3) Optional value-pattern scanning for secrets, hashes, tokens, mobile numbers & ID cards
pub fn mask_query_result_with_indices(
    result: &mut QueryResult,
    forced_sensitive_indices: &[usize],
    scan_values: bool,
) {
    let mut forced_set: BTreeSet<usize> = result
        .columns
        .iter()
        .enumerate()
        .filter_map(|(idx, col)| is_sensitive_column(col).then_some(idx))
        .collect();
    for &idx in forced_sensitive_indices {
        if idx < result.columns.len() {
            forced_set.insert(idx);
        }
    }

    let mut masked_col_indices: BTreeSet<usize> = forced_set.clone();

    for row in &mut result.rows {
        for (idx, cell) in row.iter_mut().enumerate() {
            if matches!(cell, Value::Null) {
                continue;
            }
            if forced_set.contains(&idx) {
                *cell = Value::String(mask_value(cell));
                continue;
            }
            if scan_values {
                if let Value::String(ref s) = cell {
                    if let Some(kind) = matches_sensitive_value(s) {
                        *cell = Value::String(mask_by_kind(s, kind));
                        masked_col_indices.insert(idx);
                    }
                }
            }
        }
    }

    if !masked_col_indices.is_empty() {
        result.masked_columns = masked_col_indices
            .into_iter()
            .filter_map(|idx| result.columns.get(idx).cloned())
            .collect();
    }
}

fn mask_by_kind(s: &str, kind: &str) -> String {
    let chars: Vec<char> = s.trim().chars().collect();
    match kind {
        "cn_mobile" if chars.len() == 11 => {
            let p: String = chars[..3].iter().collect();
            let q: String = chars[7..].iter().collect();
            format!("{p}****{q}")
        }
        "cn_id_card" if chars.len() == 18 => {
            let p: String = chars[..4].iter().collect();
            let q: String = chars[14..].iter().collect();
            format!("{p}**********{q}")
        }
        "private_key" => "[REDACTED PRIVATE KEY]".into(),
        "jwt" => "eyJ***[REDACTED JWT]".into(),
        _ => {
            if chars.len() <= 4 {
                "****".into()
            } else {
                format!("{}***", chars[..3].iter().collect::<String>())
            }
        }
    }
}

fn mask_value(val: &Value) -> String {
    match val {
        Value::String(s) => {
            let chars: Vec<char> = s.chars().collect();
            if chars.len() <= 4 {
                "****".into()
            } else if chars.len() >= 11 && chars.iter().all(|c| c.is_ascii_digit()) {
                let prefix: String = chars[..3].iter().collect();
                let suffix: String = chars[chars.len() - 4..].iter().collect();
                format!("{prefix}****{suffix}")
            } else {
                format!("{}***", chars[..2].iter().collect::<String>())
            }
        }
        _ => "****".into(),
    }
}
