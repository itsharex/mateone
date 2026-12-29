use mateone_db_core::QueryResult;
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

pub fn mask_query_result(result: &mut QueryResult) {
    let sensitive_indices: Vec<usize> = result
        .columns
        .iter()
        .enumerate()
        .filter_map(|(idx, col)| is_sensitive_column(col).then_some(idx))
        .collect();
    if sensitive_indices.is_empty() {
        return;
    }
    let mut masked_names = Vec::with_capacity(sensitive_indices.len());
    for &idx in &sensitive_indices {
        masked_names.push(result.columns[idx].clone());
    }
    for row in &mut result.rows {
        for &idx in &sensitive_indices {
            if let Some(cell) = row.get_mut(idx) {
                if !matches!(cell, Value::Null) {
                    *cell = Value::String(mask_value(cell));
                }
            }
        }
    }
    result.masked_columns = masked_names;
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
