use serde_json::Value;

use crate::model::QueryResult;

/// Default maximum characters retained per cell before truncation.
pub const MAX_CELL_CHARS: usize = 4_096;

/// Default maximum estimated JSON byte budget for a single query result payload.
pub const MAX_PAYLOAD_BYTES: usize = 2 * 1024 * 1024;

/// Estimates the serialized JSON byte size of a cell without allocating.
#[inline]
pub fn estimate_value_bytes(val: &Value) -> usize {
    match val {
        Value::Null => 4,
        Value::Bool(b) => {
            if *b {
                4
            } else {
                5
            }
        }
        Value::Number(_) => 12,
        Value::String(s) => s.len() + 2,
        Value::Array(arr) => 2 + arr.iter().map(|v| estimate_value_bytes(v) + 1).sum::<usize>(),
        Value::Object(map) => {
            2 + map
                .iter()
                .map(|(k, v)| k.len() + 4 + estimate_value_bytes(v))
                .sum::<usize>()
        }
    }
}

/// Truncates oversized cell strings or deeply nested JSON blobs to prevent UI/WebView freezes.
pub fn truncate_cell_value(val: Value, max_chars: usize) -> (Value, bool) {
    match val {
        Value::String(s) => {
            let limit = max_chars.max(16);
            if s.len() <= limit {
                return (Value::String(s), false);
            }
            let total_chars = s.chars().count();
            if total_chars <= limit {
                return (Value::String(s), false);
            }
            let mut prefix: String = s.chars().take(limit).collect();
            let dropped = total_chars.saturating_sub(limit);
            prefix.push_str(&format!("… [truncated {dropped} chars]"));
            (Value::String(prefix), true)
        }
        other @ (Value::Array(_) | Value::Object(_)) => {
            let json_limit = max_chars.saturating_mul(2).max(64);
            if estimate_value_bytes(&other) <= json_limit {
                return (other, false);
            }
            let Ok(serialized) = serde_json::to_string(&other) else {
                return (other, false);
            };
            let total_chars = serialized.chars().count();
            if total_chars <= json_limit {
                return (other, false);
            }
            let mut prefix: String = serialized.chars().take(json_limit).collect();
            let dropped = total_chars.saturating_sub(json_limit);
            prefix.push_str(&format!("… [truncated {dropped} chars]"));
            (Value::String(prefix), true)
        }
        scalar => (scalar, false),
    }
}

/// Enforces per-cell character limits and a total result byte budget in place.
/// Returns the number of cells truncated (if any).
pub fn enforce_payload_budget(
    result: &mut QueryResult,
    max_cell_chars: usize,
    max_total_bytes: usize,
) -> usize {
    let mut used_bytes = result
        .columns
        .iter()
        .map(|c| c.len() + 3)
        .sum::<usize>()
        + result
            .column_types
            .iter()
            .map(|c| c.len() + 3)
            .sum::<usize>()
        + result.executed_sql.len()
        + 128;

    let mut truncated_cells = 0usize;
    let mut kept_rows = 0usize;
    let mut budget_hit = false;

    let orig_rows = std::mem::take(&mut result.rows);
    let mut new_rows = Vec::with_capacity(orig_rows.len());

    for row in orig_rows {
        let mut row_bytes = 2usize;
        let mut out_row = Vec::with_capacity(row.len());
        for cell in row {
            let (clean, was_trunc) = truncate_cell_value(cell, max_cell_chars);
            if was_trunc {
                truncated_cells += 1;
            }
            row_bytes += estimate_value_bytes(&clean) + 1;
            out_row.push(clean);
        }

        if kept_rows > 0 && used_bytes.saturating_add(row_bytes) > max_total_bytes {
            budget_hit = true;
            break;
        }
        used_bytes = used_bytes.saturating_add(row_bytes);
        kept_rows += 1;
        new_rows.push(out_row);
    }

    result.rows = new_rows;
    result.row_count = kept_rows;
    if budget_hit || truncated_cells > 0 {
        result.truncated = true;
    }
    truncated_cells
}
