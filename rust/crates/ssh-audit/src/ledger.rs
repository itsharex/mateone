use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::command_extract::redact_secrets;

#[derive(Debug, Error)]
pub enum AuditError {
    #[error("audit lock poisoned")]
    LockPoisoned,
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("serialization error: {0}")]
    Serde(#[from] serde_json::Error),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandAuditEntry {
    pub id: String,
    pub session_id: String,
    pub host_id: String,
    pub host_name: String,
    pub actor: String,
    pub command: String,
    pub risk_level: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review_decision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(default)]
    pub duration_ms: u64,
    #[serde(default)]
    pub stdout_preview: String,
    pub started_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditQueryFilter {
    #[serde(default)]
    pub host_id: Option<String>,
    #[serde(default)]
    pub risk_level: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
    #[serde(default)]
    pub since_ms: Option<i64>,
    #[serde(default)]
    pub limit: Option<usize>,
}

pub struct AuditLedger {
    conn: Mutex<Connection>,
    db_path: PathBuf,
}

impl AuditLedger {
    pub fn open_at(db_path: impl Into<PathBuf>) -> Result<Self, AuditError> {
        let db_path = db_path.into();
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&db_path)?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             CREATE TABLE IF NOT EXISTS ssh_command_audit (
               id TEXT PRIMARY KEY,
               session_id TEXT NOT NULL,
               host_id TEXT NOT NULL,
               host_name TEXT NOT NULL,
               actor TEXT NOT NULL,
               command TEXT NOT NULL,
               risk_level TEXT NOT NULL,
               review_id TEXT,
               review_decision TEXT,
               exit_code INTEGER,
               duration_ms INTEGER NOT NULL DEFAULT 0,
               stdout_preview TEXT NOT NULL DEFAULT '',
               started_at_ms INTEGER NOT NULL,
               finished_at_ms INTEGER
             );
             CREATE INDEX IF NOT EXISTS idx_ssh_audit_host_time ON ssh_command_audit(host_id, started_at_ms DESC);
             CREATE INDEX IF NOT EXISTS idx_ssh_audit_risk ON ssh_command_audit(risk_level);",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
            db_path,
        })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn record(&self, mut entry: CommandAuditEntry) -> Result<CommandAuditEntry, AuditError> {
        if entry.id.trim().is_empty() {
            entry.id = format!("aud_{}", &Uuid::new_v4().simple().to_string()[..12]);
        }
        if entry.started_at_ms == 0 {
            entry.started_at_ms = Utc::now().timestamp_millis();
        }
        entry.command = redact_secrets(&entry.command);
        let preview_redacted = redact_secrets(&entry.stdout_preview);
        entry.stdout_preview = preview_redacted.chars().take(1024).collect();

        let guard = self.conn.lock().map_err(|_| AuditError::LockPoisoned)?;
        guard.execute(
            "INSERT OR REPLACE INTO ssh_command_audit (
               id, session_id, host_id, host_name, actor, command, risk_level,
               review_id, review_decision, exit_code, duration_ms, stdout_preview,
               started_at_ms, finished_at_ms
             ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
            params![
                entry.id,
                entry.session_id,
                entry.host_id,
                entry.host_name,
                entry.actor,
                entry.command,
                entry.risk_level,
                entry.review_id,
                entry.review_decision,
                entry.exit_code,
                entry.duration_ms as i64,
                entry.stdout_preview,
                entry.started_at_ms,
                entry.finished_at_ms,
            ],
        )?;
        Ok(entry)
    }

    pub fn query(&self, filter: &AuditQueryFilter) -> Result<Vec<CommandAuditEntry>, AuditError> {
        let limit = filter.limit.unwrap_or(200).clamp(1, 1000) as i64;
        let guard = self.conn.lock().map_err(|_| AuditError::LockPoisoned)?;

        let mut stmt = guard.prepare(
            "SELECT id, session_id, host_id, host_name, actor, command, risk_level,
                    review_id, review_decision, exit_code, duration_ms, stdout_preview,
                    started_at_ms, finished_at_ms
             FROM ssh_command_audit
             WHERE (?1 IS NULL OR host_id = ?1)
               AND (?2 IS NULL OR UPPER(risk_level) = UPPER(?2))
               AND (?3 IS NULL OR started_at_ms >= ?3)
               AND (?4 IS NULL OR command LIKE ?4 OR host_name LIKE ?4 OR actor LIKE ?4)
             ORDER BY started_at_ms DESC
             LIMIT ?5",
        )?;

        let like_term = filter
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{s}%"));

        let host_f = filter.host_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let risk_f = filter.risk_level.as_deref().map(str::trim).filter(|s| !s.is_empty());

        let rows = stmt.query_map(
            params![host_f, risk_f, filter.since_ms, like_term, limit],
            |row| {
                Ok(CommandAuditEntry {
                    id: row.get(0)?,
                    session_id: row.get(1)?,
                    host_id: row.get(2)?,
                    host_name: row.get(3)?,
                    actor: row.get(4)?,
                    command: row.get(5)?,
                    risk_level: row.get(6)?,
                    review_id: row.get(7)?,
                    review_decision: row.get(8)?,
                    exit_code: row.get(9)?,
                    duration_ms: row.get::<_, i64>(10)?.max(0) as u64,
                    stdout_preview: row.get(11)?,
                    started_at_ms: row.get(12)?,
                    finished_at_ms: row.get(13)?,
                })
            },
        )?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn export_json(&self, filter: &AuditQueryFilter) -> Result<String, AuditError> {
        let rows = self.query(filter)?;
        Ok(serde_json::to_string_pretty(&rows)?)
    }

    pub fn export_csv(&self, filter: &AuditQueryFilter) -> Result<String, AuditError> {
        let rows = self.query(filter)?;
        let mut csv = String::from(
            "id,started_at_ms,host_name,actor,risk_level,review_decision,exit_code,duration_ms,command\n",
        );
        for r in rows {
            let esc = |s: &str| format!("\"{}\"", s.replace('"', "\"\""));
            csv.push_str(&format!(
                "{},{},{},{},{},{},{},{},{}\n",
                esc(&r.id),
                r.started_at_ms,
                esc(&r.host_name),
                esc(&r.actor),
                esc(&r.risk_level),
                esc(r.review_decision.as_deref().unwrap_or("")),
                r.exit_code.map(|c| c.to_string()).unwrap_or_default(),
                r.duration_ms,
                esc(&r.command),
            ));
        }
        Ok(csv)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_queries_redacts_and_exports_audit_entries() {
        let dir = std::env::temp_dir().join(format!("mateone_audit_{}", Uuid::new_v4().simple()));
        let ledger = AuditLedger::open_at(dir.join("audit.db")).unwrap();

        let recorded = ledger
            .record(CommandAuditEntry {
                id: String::new(),
                session_id: "pty_1".into(),
                host_id: "host_prod".into(),
                host_name: "prod-1".into(),
                actor: "agent".into(),
                command: "curl --password=topsecret https://example.com".into(),
                risk_level: "high".into(),
                review_id: Some("rev_1".into()),
                review_decision: Some("approved".into()),
                exit_code: Some(0),
                duration_ms: 120,
                stdout_preview: "ok".into(),
                started_at_ms: 1000,
                finished_at_ms: Some(1120),
            })
            .unwrap();
        assert!(!recorded.command.contains("topsecret"));

        let hits = ledger
            .query(&AuditQueryFilter {
                risk_level: Some("HIGH".into()),
                search: Some("prod-1".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(hits.len(), 1);
        let csv = ledger.export_csv(&AuditQueryFilter::default()).unwrap();
        assert!(csv.contains("prod-1"));
        assert!(!csv.contains("topsecret"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
