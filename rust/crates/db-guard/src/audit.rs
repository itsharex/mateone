use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;

use chrono::Utc;
use mateone_ops_platform::enforce_private_file_permissions;
use parking_lot::Mutex;
use regex::Regex;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ast::SqlRiskClass;

const GENESIS_HASH: &str = "GENESIS";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbAuditEntry {
    pub id: i64,
    pub ts_ms: i64,
    pub actor: String,
    pub connection_id: String,
    pub connection_name: String,
    pub engine: String,
    pub environment: String,
    pub action: String,
    pub sql_hash: String,
    pub sql_preview: String,
    pub classification: SqlRiskClass,
    pub decision: String,
    pub row_count: Option<u64>,
    pub masked_count: u64,
    pub elapsed_ms: u64,
    pub error: Option<String>,
    pub prev_hash: String,
    pub entry_hash: String,
}

#[derive(Debug, Clone, Default)]
pub struct AuditFilter<'a> {
    pub connection_id: Option<&'a str>,
    pub actor: Option<&'a str>,
    pub classification: Option<&'a str>,
    pub decision: Option<&'a str>,
    pub limit: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditChainVerification {
    pub valid: bool,
    pub total_entries: usize,
    pub legacy_entries: usize,
    pub verified_entries: usize,
    pub first_broken_id: Option<i64>,
    pub reason: Option<String>,
    pub tip_hash: Option<String>,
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
               error TEXT,
               actor TEXT NOT NULL DEFAULT 'unknown',
               environment TEXT NOT NULL DEFAULT 'dev',
               masked_count INTEGER NOT NULL DEFAULT 0,
               prev_hash TEXT NOT NULL DEFAULT '',
               entry_hash TEXT NOT NULL DEFAULT ''
             );
             CREATE INDEX IF NOT EXISTS idx_db_audit_ts ON db_audit(ts_ms DESC);",
        );
        // Idempotent migration for pre-existing audit.db files.
        for ddl in [
            "ALTER TABLE db_audit ADD COLUMN actor TEXT NOT NULL DEFAULT 'unknown'",
            "ALTER TABLE db_audit ADD COLUMN environment TEXT NOT NULL DEFAULT 'dev'",
            "ALTER TABLE db_audit ADD COLUMN masked_count INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE db_audit ADD COLUMN prev_hash TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE db_audit ADD COLUMN entry_hash TEXT NOT NULL DEFAULT ''",
        ] {
            let _ = conn.execute(ddl, []);
        }
        let _ = enforce_private_file_permissions(&path);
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
        self.record_full(
            "unknown",
            connection_id,
            connection_name,
            engine,
            "dev",
            action,
            sql,
            classification,
            decision,
            row_count,
            0,
            elapsed_ms,
            error,
        );
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_full(
        &self,
        actor: &str,
        connection_id: &str,
        connection_name: &str,
        engine: &str,
        environment: &str,
        action: &str,
        sql: &str,
        classification: SqlRiskClass,
        decision: &str,
        row_count: Option<u64>,
        masked_count: u64,
        elapsed_ms: u64,
        error: Option<&str>,
    ) {
        let safe_actor = sanitize_actor(actor);
        let sql_hash = hash_sql(sql);
        let preview = truncate_chars(&redact_sql_literals(sql), 400);
        let cls_str = class_to_str(classification);
        let ts_ms = Utc::now().timestamp_millis();
        let row_i64 = row_count.map(|v| v as i64);

        let guard = self.conn.lock();
        let prev_hash: String = guard
            .query_row(
                "SELECT entry_hash FROM db_audit WHERE entry_hash <> '' ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap_or_else(|_| GENESIS_HASH.to_string());

        let entry_hash = compute_entry_hash(
            &prev_hash,
            ts_ms,
            &safe_actor,
            connection_id,
            action,
            &sql_hash,
            cls_str,
            decision,
            row_i64,
            masked_count,
        );

        let _ = guard.execute(
            "INSERT INTO db_audit \
             (ts_ms, actor, connection_id, connection_name, engine, environment, action, sql_hash, sql_preview, classification, decision, row_count, masked_count, elapsed_ms, error, prev_hash, entry_hash) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
            params![
                ts_ms,
                safe_actor,
                connection_id,
                connection_name,
                engine,
                environment,
                action,
                sql_hash,
                preview,
                cls_str,
                decision,
                row_i64,
                masked_count as i64,
                elapsed_ms as i64,
                error,
                prev_hash,
                entry_hash,
            ],
        );
    }

    pub fn list(&self, connection_id: Option<&str>, limit: usize) -> Vec<DbAuditEntry> {
        self.list_filtered(&AuditFilter {
            connection_id,
            limit,
            ..Default::default()
        })
    }

    pub fn list_filtered(&self, filter: &AuditFilter<'_>) -> Vec<DbAuditEntry> {
        let cap = filter.limit.clamp(1, 1000) as i64;
        let guard = self.conn.lock();
        let mut clauses: Vec<&str> = Vec::new();
        let mut bind_vals: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

        if let Some(cid) = filter.connection_id.filter(|s| !s.trim().is_empty()) {
            clauses.push("connection_id = ?");
            bind_vals.push(Box::new(cid.trim().to_string()));
        }
        if let Some(actor) = filter.actor.filter(|s| !s.trim().is_empty()) {
            clauses.push("actor = ?");
            bind_vals.push(Box::new(actor.trim().to_string()));
        }
        if let Some(cls) = filter.classification.filter(|s| !s.trim().is_empty()) {
            clauses.push("classification = ?");
            bind_vals.push(Box::new(cls.trim().to_string()));
        }
        if let Some(dec) = filter.decision.filter(|s| !s.trim().is_empty()) {
            clauses.push("decision = ?");
            bind_vals.push(Box::new(dec.trim().to_string()));
        }

        let where_sql = if clauses.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", clauses.join(" AND "))
        };
        let sql = format!(
            "SELECT id, ts_ms, actor, connection_id, connection_name, engine, environment, action, \
             sql_hash, sql_preview, classification, decision, row_count, masked_count, elapsed_ms, \
             error, prev_hash, entry_hash \
             FROM db_audit {where_sql} ORDER BY id DESC LIMIT ?"
        );
        bind_vals.push(Box::new(cap));

        let Ok(mut stmt) = guard.prepare(&sql) else {
            return Vec::new();
        };
        let refs: Vec<&dyn rusqlite::ToSql> = bind_vals.iter().map(|b| b.as_ref()).collect();
        let Ok(rows) = stmt.query_map(refs.as_slice(), parse_audit_row) else {
            return Vec::new();
        };
        rows.flatten().collect()
    }

    /// Recomputes every SHA-256 hash link across the audit ledger to detect tampering or deletion.
    pub fn verify_chain(&self) -> AuditChainVerification {
        let guard = self.conn.lock();
        let Ok(mut stmt) = guard.prepare(
            "SELECT id, ts_ms, actor, connection_id, connection_name, engine, environment, action, \
             sql_hash, sql_preview, classification, decision, row_count, masked_count, elapsed_ms, \
             error, prev_hash, entry_hash \
             FROM db_audit ORDER BY id ASC",
        ) else {
            return AuditChainVerification {
                valid: false,
                total_entries: 0,
                legacy_entries: 0,
                verified_entries: 0,
                first_broken_id: None,
                reason: Some("failed to prepare audit verification query".into()),
                tip_hash: None,
            };
        };
        let Ok(rows) = stmt.query_map([], parse_audit_row) else {
            return AuditChainVerification {
                valid: false,
                total_entries: 0,
                legacy_entries: 0,
                verified_entries: 0,
                first_broken_id: None,
                reason: Some("failed to read audit ledger".into()),
                tip_hash: None,
            };
        };

        let mut total = 0usize;
        let mut legacy = 0usize;
        let mut verified = 0usize;
        let mut expected_prev = GENESIS_HASH.to_string();
        let mut tip_hash: Option<String> = None;

        for row in rows.flatten() {
            total += 1;
            if row.entry_hash.is_empty() {
                legacy += 1;
                continue;
            }
            if row.prev_hash != expected_prev {
                return AuditChainVerification {
                    valid: false,
                    total_entries: total,
                    legacy_entries: legacy,
                    verified_entries: verified,
                    first_broken_id: Some(row.id),
                    reason: Some(format!(
                        "prev_hash mismatch at id={} (possible deletion or reorder)",
                        row.id
                    )),
                    tip_hash,
                };
            }
            let recomputed = compute_entry_hash(
                &row.prev_hash,
                row.ts_ms,
                &row.actor,
                &row.connection_id,
                &row.action,
                &row.sql_hash,
                class_to_str(row.classification),
                &row.decision,
                row.row_count.map(|v| v as i64),
                row.masked_count,
            );
            if row.entry_hash != recomputed {
                return AuditChainVerification {
                    valid: false,
                    total_entries: total,
                    legacy_entries: legacy,
                    verified_entries: verified,
                    first_broken_id: Some(row.id),
                    reason: Some(format!(
                        "entry_hash mismatch at id={} (possible row modification)",
                        row.id
                    )),
                    tip_hash,
                };
            }
            verified += 1;
            expected_prev = row.entry_hash.clone();
            tip_hash = Some(row.entry_hash);
        }

        AuditChainVerification {
            valid: true,
            total_entries: total,
            legacy_entries: legacy,
            verified_entries: verified,
            first_broken_id: None,
            reason: None,
            tip_hash,
        }
    }

    pub fn export_ndjson(&self, connection_id: Option<&str>, limit: usize) -> String {
        self.list(connection_id, limit)
            .into_iter()
            .filter_map(|e| serde_json::to_string(&e).ok())
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn export_csv(&self, connection_id: Option<&str>, limit: usize) -> String {
        let mut lines = Vec::new();
        lines.push(
            "id,tsMs,actor,connectionId,connectionName,engine,environment,action,classification,decision,rowCount,maskedCount,elapsedMs,sqlHash,prevHash,entryHash,sqlPreview,error"
                .to_string(),
        );
        for e in self.list(connection_id, limit) {
            lines.push(
                [
                    e.id.to_string(),
                    e.ts_ms.to_string(),
                    csv_esc(&e.actor),
                    csv_esc(&e.connection_id),
                    csv_esc(&e.connection_name),
                    csv_esc(&e.engine),
                    csv_esc(&e.environment),
                    csv_esc(&e.action),
                    csv_esc(class_to_str(e.classification)),
                    csv_esc(&e.decision),
                    e.row_count.map(|v| v.to_string()).unwrap_or_default(),
                    e.masked_count.to_string(),
                    e.elapsed_ms.to_string(),
                    csv_esc(&e.sql_hash),
                    csv_esc(&e.prev_hash),
                    csv_esc(&e.entry_hash),
                    csv_esc(&e.sql_preview),
                    csv_esc(e.error.as_deref().unwrap_or("")),
                ]
                .join(","),
            );
        }
        lines.join("\n")
    }
}

fn parse_audit_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<DbAuditEntry> {
    let cls_str: String = r.get(10)?;
    let classification = match cls_str.as_str() {
        "safe_read" => SqlRiskClass::SafeRead,
        "guarded_write" => SqlRiskClass::GuardedWrite,
        _ => SqlRiskClass::HighRisk,
    };
    Ok(DbAuditEntry {
        id: r.get(0)?,
        ts_ms: r.get(1)?,
        actor: r.get(2)?,
        connection_id: r.get(3)?,
        connection_name: r.get(4)?,
        engine: r.get(5)?,
        environment: r.get(6)?,
        action: r.get(7)?,
        sql_hash: r.get(8)?,
        sql_preview: r.get(9)?,
        classification,
        decision: r.get(11)?,
        row_count: r.get::<_, Option<i64>>(12)?.map(|v| v.max(0) as u64),
        masked_count: r.get::<_, i64>(13)?.max(0) as u64,
        elapsed_ms: r.get::<_, i64>(14)?.max(0) as u64,
        error: r.get(15)?,
        prev_hash: r.get(16)?,
        entry_hash: r.get(17)?,
    })
}

fn class_to_str(cls: SqlRiskClass) -> &'static str {
    match cls {
        SqlRiskClass::SafeRead => "safe_read",
        SqlRiskClass::GuardedWrite => "guarded_write",
        SqlRiskClass::HighRisk => "high_risk",
    }
}

fn sanitize_actor(raw: &str) -> String {
    let clean = raw.trim().to_ascii_lowercase();
    match clean.as_str() {
        "agent_mcp" | "human_ui" | "workflow" | "system" => clean,
        _ => "unknown".into(),
    }
}

#[allow(clippy::too_many_arguments)]
fn compute_entry_hash(
    prev_hash: &str,
    ts_ms: i64,
    actor: &str,
    connection_id: &str,
    action: &str,
    sql_hash: &str,
    classification: &str,
    decision: &str,
    row_count: Option<i64>,
    masked_count: u64,
) -> String {
    let mut hasher = Sha256::new();
    let payload = format!(
        "{prev_hash}|{ts_ms}|{actor}|{connection_id}|{action}|{sql_hash}|{classification}|{decision}|{}|{masked_count}",
        row_count.map(|v| v.to_string()).unwrap_or_default()
    );
    hasher.update(payload.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn redact_sql_literals(sql: &str) -> String {
    static PW_RE: OnceLock<Option<Regex>> = OnceLock::new();
    static SECRET_RE: OnceLock<Option<Regex>> = OnceLock::new();

    let mut out = sql.to_string();
    if let Some(re) = PW_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(password|passwd|pwd|secret|api_key|token)\s*=\s*'[^']*'").ok()
    }) {
        out = re.replace_all(&out, "$1 = '***'").into_owned();
    }
    if let Some(re) = SECRET_RE.get_or_init(|| {
        Regex::new(r"\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b").ok()
    }) {
        out = re.replace_all(&out, "***REDACTED***").into_owned();
    }
    out
}

pub fn hash_sql(sql: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(sql.trim().as_bytes());
    hex::encode(&hasher.finalize()[..12])
}

fn csv_esc(s: &str) -> String {
    if s.contains(',') || s.contains('"') || s.contains('\n') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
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
