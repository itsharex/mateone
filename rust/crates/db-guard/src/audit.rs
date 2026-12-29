use std::fs;
use std::path::PathBuf;

use chrono::Utc;
use parking_lot::Mutex;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ast::SqlRiskClass;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbAuditEntry {
    pub id: i64,
    pub ts_ms: i64,
    pub connection_id: String,
    pub connection_name: String,
    pub engine: String,
    pub action: String,
    pub sql_hash: String,
    pub sql_preview: String,
    pub classification: SqlRiskClass,
    pub decision: String,
    pub row_count: Option<u64>,
    pub elapsed_ms: u64,
    pub error: Option<String>,
}

pub struct DbAuditLedger {
    conn: Mutex<Connection>,
}

impl DbAuditLedger {
    pub fn open_at(path: impl Into<PathBuf>) -> Result<Self, String> {
        let path = path.into();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(&path).map_err(|e| e.to_string())?;
        let _ = conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS db_audit (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               ts_ms INTEGER NOT NULL,
               connection_id TEXT NOT NULL,
               connection_name TEXT NOT NULL,
               engine TEXT NOT NULL,
               action TEXT NOT NULL,
               sql_hash TEXT NOT NULL,
               sql_preview TEXT NOT NULL,
               classification TEXT NOT NULL,
               decision TEXT NOT NULL,
               row_count INTEGER,
               elapsed_ms INTEGER NOT NULL,
               error TEXT
             );
             CREATE INDEX IF NOT EXISTS idx_db_audit_ts ON db_audit(ts_ms DESC);",
        );
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record(
        &self,
        connection_id: &str,
        connection_name: &str,
        engine: &str,
        action: &str,
        sql: &str,
        classification: SqlRiskClass,
        decision: &str,
        row_count: Option<u64>,
        elapsed_ms: u64,
        error: Option<&str>,
    ) {
        let sql_hash = hash_sql(sql);
        let preview = truncate_chars(sql, 400);
        let cls_str = serde_json::to_value(classification)
            .ok()
            .and_then(|v| v.as_str().map(ToString::to_string))
            .unwrap_or_else(|| "high_risk".into());
        let ts_ms = Utc::now().timestamp_millis();
        let guard = self.conn.lock();
        let _ = guard.execute(
            "INSERT INTO db_audit \
             (ts_ms, connection_id, connection_name, engine, action, sql_hash, sql_preview, classification, decision, row_count, elapsed_ms, error) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
            params![
                ts_ms,
                connection_id,
                connection_name,
                engine,
                action,
                sql_hash,
                preview,
                cls_str,
                decision,
                row_count.map(|v| v as i64),
                elapsed_ms as i64,
                error,
            ],
        );
    }

    pub fn list(&self, connection_id: Option<&str>, limit: usize) -> Vec<DbAuditEntry> {
        let cap = limit.clamp(1, 500) as i64;
        let guard = self.conn.lock();
        let mut out = Vec::new();
        let sql = if connection_id.is_some() {
            "SELECT id, ts_ms, connection_id, connection_name, engine, action, sql_hash, sql_preview, classification, decision, row_count, elapsed_ms, error \
             FROM db_audit WHERE connection_id = ?1 ORDER BY id DESC LIMIT ?2"
        } else {
            "SELECT id, ts_ms, connection_id, connection_name, engine, action, sql_hash, sql_preview, classification, decision, row_count, elapsed_ms, error \
             FROM db_audit ORDER BY id DESC LIMIT ?1"
        };
        let Ok(mut stmt) = guard.prepare(sql) else {
            return out;
        };
        let parse_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<DbAuditEntry> {
            let cls_str: String = r.get(8)?;
            let classification = match cls_str.as_str() {
                "safe_read" => SqlRiskClass::SafeRead,
                "guarded_write" => SqlRiskClass::GuardedWrite,
                _ => SqlRiskClass::HighRisk,
            };
            Ok(DbAuditEntry {
                id: r.get(0)?,
                ts_ms: r.get(1)?,
                connection_id: r.get(2)?,
                connection_name: r.get(3)?,
                engine: r.get(4)?,
                action: r.get(5)?,
                sql_hash: r.get(6)?,
                sql_preview: r.get(7)?,
                classification,
                decision: r.get(9)?,
                row_count: r.get::<_, Option<i64>>(10)?.map(|v| v.max(0) as u64),
                elapsed_ms: r.get::<_, i64>(11)?.max(0) as u64,
                error: r.get(12)?,
            })
        };
        if let Some(cid) = connection_id {
            if let Ok(rows) = stmt.query_map(params![cid, cap], parse_row) {
                out.extend(rows.flatten());
            }
        } else if let Ok(rows) = stmt.query_map(params![cap], parse_row) {
            out.extend(rows.flatten());
        }
        out
    }
}

pub fn hash_sql(sql: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(sql.trim().as_bytes());
    hex::encode(&hasher.finalize()[..12])
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max_chars).collect();
        out.push_str("...");
        out
    }
}
