use std::sync::Arc;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use chrono::{DateTime, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use rusqlite::{params, types::ValueRef, Connection, OpenFlags};
use serde_json::{json, Value};
use tokio::task::spawn_blocking;

use crate::driver::DbDriver;
use crate::error::DbError;
use crate::model::{
    ColumnInfo, DbCapabilities, DbFingerprint, ExplainResult, ForeignKeyInfo, IndexInfo,
    QueryResult, SchemaOverview, TableDetail, TableSummary,
};

pub struct SqliteDriver {
    path: String,
    read_only: bool,
}

pub fn validate_sqlite_path(raw: &str) -> Result<(), DbError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(DbError::InvalidDsn("sqlite file_path is required".into()));
    }
    if trimmed.contains('\0') {
        return Err(DbError::InvalidDsn("sqlite file_path contains null byte".into()));
    }
    let normalized = trimmed.replace('\\', "/").to_ascii_lowercase();
    let blocked_fragments = [
        "/.mateone/db/audit.db",
        "/.mateone/db/connections.json",
        "/.mateone/ssh/audit.db",
        "/.mateone/ssh/hosts.json",
        "/.mateone/ssh/reviews.json",
        "/library/keychains/",
        "/login data",
        "/cookies",
        "/web data",
        "/key4.db",
        "/logins.json",
        "/cert9.db",
        "/etc/shadow",
        "/etc/passwd",
        "/system32/config/sam",
        "/ntds.dit",
    ];
    for frag in blocked_fragments {
        if normalized.contains(frag) {
            return Err(DbError::ReadOnlyRejected(format!(
                "blocked sensitive system/vault SQLite path matching '{frag}'"
            )));
        }
    }
    Ok(())
}

impl SqliteDriver {
    pub fn new(path: String, read_only: bool) -> Result<Self, DbError> {
        validate_sqlite_path(&path)?;
        Ok(Self { path, read_only })
    }

    fn open_conn(&self, force_ro: bool) -> Result<Connection, DbError> {
        let flags = if force_ro || self.read_only {
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX
        } else {
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX
        };
        let conn = Connection::open_with_flags(&self.path, flags)
            .map_err(|e| DbError::ConnectionFailed(format!("sqlite open failed: {e}")))?;
        let _ = conn.busy_timeout(Duration::from_secs(5));
        if force_ro || self.read_only {
            let _ = conn.pragma_update(None, "query_only", true);
        }
        Ok(conn)
    }

    pub fn path(&self) -> &str {
        &self.path
    }
}

fn sqlite_val_to_json(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        ValueRef::Text(bytes) => Value::String(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(bytes) => Value::String(format!("<BLOB {} bytes>", bytes.len())),
    }
}

#[async_trait]
impl DbDriver for SqliteDriver {
    async fn ping(&self) -> Result<u64, DbError> {
        let path = self.path.clone();
        let ro = self.read_only;
        let driver = Arc::new(Self { path, read_only: ro });
        spawn_blocking(move || {
            let start = Instant::now();
            let conn = driver.open_conn(true)?;
            let _: i64 = conn
                .query_row("SELECT 1", [], |r| r.get(0))
                .map_err(|e| DbError::ConnectionFailed(e.to_string()))?;
            Ok(start.elapsed().as_millis() as u64)
        })
        .await
        .map_err(|e| DbError::QueryFailed(e.to_string()))?
    }

    async fn fingerprint(&self) -> Result<DbFingerprint, DbError> {
        let path = self.path.clone();
        let ro = self.read_only;
        let driver = Arc::new(Self { path, read_only: ro });
        spawn_blocking(move || {
            let conn = driver.open_conn(true)?;
            let ver: String = conn
                .query_row("SELECT sqlite_version()", [], |r| r.get(0))
                .unwrap_or_else(|_| "unknown".into());
            let encoding: Option<String> = conn
                .query_row("PRAGMA encoding", [], |r| r.get(0))
                .ok();
            let journal: Option<String> = conn
                .query_row("PRAGMA journal_mode", [], |r| r.get(0))
                .ok();
            Ok(DbFingerprint {
                server_version: ver,
                variant: match journal {
                    Some(j) => format!("SQLite ({j})"),
                    None => "SQLite".into(),
                },
                charset: encoding,
                timezone: Some("UTC".into()),
                is_read_only_replica: driver.read_only,
                capabilities: DbCapabilities {
                    has_pg_stat_statements: false,
                    has_performance_schema: false,
                    has_sys_schema: false,
                    can_explain: true,
                    is_superuser_or_admin: true,
                },
            })
        })
        .await
        .map_err(|e| DbError::QueryFailed(e.to_string()))?
    }

    async fn list_schemas(&self) -> Result<SchemaOverview, DbError> {
        Ok(SchemaOverview {
            schemas: vec!["main".into()],
            default_schema: Some("main".into()),
        })
    }

    async fn list_tables(
        &self,
        _schema: Option<&str>,
        search: Option<&str>,
    ) -> Result<Vec<TableSummary>, DbError> {
        let path = self.path.clone();
        let ro = self.read_only;
        let pattern = search.map(|s| format!("%{}%", s.trim().to_ascii_lowercase()));
        let driver = Arc::new(Self { path, read_only: ro });
        spawn_blocking(move || {
            let conn = driver.open_conn(true)?;
            let mut stmt = conn
                .prepare(
                    "SELECT name, type FROM sqlite_master \
                     WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' \
                     ORDER BY name",
                )
                .map_err(|e| DbError::QueryFailed(e.to_string()))?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(|e| DbError::QueryFailed(e.to_string()))?;
            let mut out = Vec::new();
            for row in rows.flatten() {
                if let Some(ref pat) = pattern {
                    let needle = pat.trim_matches('%');
                    if !row.0.to_ascii_lowercase().contains(needle) {
                        continue;
                    }
                }
                out.push(TableSummary {
                    schema: "main".into(),
                    name: row.0,
                    table_type: row.1.to_ascii_uppercase(),
                    estimated_rows: None,
                    size_bytes: None,
                    comment: None,
                });
            }
            Ok(out)
        })
        .await
        .map_err(|e| DbError::QueryFailed(e.to_string()))?
    }

    async fn describe_table(
        &self,
        _schema: Option<&str>,
        table: &str,
    ) -> Result<TableDetail, DbError> {
        let path = self.path.clone();
        let ro = self.read_only;
        let table_name = table.trim().to_string();
        let quoted = quote_sqlite_ident(&table_name);
        let driver = Arc::new(Self { path, read_only: ro });
        spawn_blocking(move || {
            let conn = driver.open_conn(true)?;
            let ddl: Option<String> = conn
                .query_row(
                    "SELECT sql FROM sqlite_master WHERE name = ?1 AND type IN ('table','view')",
                    params![table_name],
                    |r| r.get(0),
                )
                .ok();
            if ddl.is_none() {
                return Err(DbError::NotFound(format!("table '{table_name}' not found")));
            }

            let mut columns = Vec::new();
            let mut pk_cols = Vec::new();
            {
                let mut stmt = conn
                    .prepare(&format!("PRAGMA table_info({quoted})"))
                    .map_err(|e| DbError::QueryFailed(e.to_string()))?;
                let rows = stmt
                    .query_map([], |r| {
                        let name: String = r.get(1)?;
                        let data_type: String = r.get(2)?;
                        let notnull: i64 = r.get(3)?;
                        let dflt: Option<String> = r.get(4)?;
                        let pk: i64 = r.get(5)?;
                        Ok((name, data_type, notnull, dflt, pk))
                    })
                    .map_err(|e| DbError::QueryFailed(e.to_string()))?;
                for row in rows.flatten() {
                    let is_pk = row.4 > 0;
                    if is_pk {
                        pk_cols.push((row.4, row.0.clone()));
                    }
                    columns.push(ColumnInfo {
                        name: row.0,
                        data_type: row.1,
                        nullable: row.2 == 0,
                        default_value: row.3,
                        is_primary_key: is_pk,
                        comment: None,
                    });
                }
            }
            pk_cols.sort_by_key(|(ord, _)| *ord);
            let primary_key: Vec<String> = pk_cols.into_iter().map(|(_, n)| n).collect();

            let mut indexes = Vec::new();
            {
                let mut idx_stmt = conn
                    .prepare(&format!("PRAGMA index_list({quoted})"))
                    .map_err(|e| DbError::QueryFailed(e.to_string()))?;
                let raw_idxs: Vec<(String, i64, String)> = idx_stmt
                    .query_map([], |r| Ok((r.get(1)?, r.get(2)?, r.get(3)?)))
                    .map_err(|e| DbError::QueryFailed(e.to_string()))?
                    .flatten()
                    .collect();
                for (idx_name, unique, origin) in raw_idxs {
                    let q_idx = quote_sqlite_ident(&idx_name);
                    let mut col_stmt = match conn.prepare(&format!("PRAGMA index_info({q_idx})")) {
                        Ok(s) => s,
                        Err(_) => continue,
                    };
                    let idx_cols: Vec<String> = col_stmt
                        .query_map([], |r| r.get::<_, String>(2))
                        .ok()
                        .into_iter()
                        .flatten()
                        .flatten()
                        .collect();
                    indexes.push(IndexInfo {
                        name: idx_name,
                        columns: idx_cols,
                        unique: unique != 0,
                        primary: origin == "pk",
                        index_type: Some("BTREE".into()),
                    });
                }
            }

            let mut foreign_keys = Vec::new();
            if let Ok(mut fk_stmt) = conn.prepare(&format!("PRAGMA foreign_key_list({quoted})")) {
                if let Ok(rows) = fk_stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                    ))
                }) {
                    for row in rows.flatten() {
                        foreign_keys.push(ForeignKeyInfo {
                            name: format!("fk_{}", row.0),
                            ref_table: row.1,
                            column: row.2,
                            ref_column: row.3,
                        });
                    }
                }
            }

            Ok(TableDetail {
                schema: "main".into(),
                name: table_name,
                columns,
                primary_key,
                indexes,
                foreign_keys,
                ddl,
                estimated_rows: None,
                size_bytes: None,
            })
        })
        .await
        .map_err(|e| DbError::QueryFailed(e.to_string()))?
    }

    async fn execute_query(
        &self,
        sql: &str,
        max_rows: usize,
        timeout_secs: u64,
        read_only: bool,
    ) -> Result<QueryResult, DbError> {
        let path = self.path.clone();
        let force_ro = read_only || self.read_only;
        let sql_owned = sql.to_string();
        let limit = max_rows.clamp(1, 5000);
        let driver = Arc::new(Self { path, read_only: self.read_only });
        let (ih_tx, ih_rx) = tokio::sync::oneshot::channel::<rusqlite::InterruptHandle>();
        let timeout_dur = Duration::from_secs(timeout_secs.clamp(1, 120));
        let fut = spawn_blocking(move || {
            let start = Instant::now();
            let conn = driver.open_conn(force_ro)?;
            let _ = ih_tx.send(conn.get_interrupt_handle());
            let _ = conn.busy_timeout(Duration::from_secs(timeout_secs.clamp(1, 120)));
            let mut stmt = conn
                .prepare(&sql_owned)
                .map_err(|e| DbError::QueryFailed(e.to_string()))?;
            let col_count = stmt.column_count();
            let columns: Vec<String> = stmt.column_names().into_iter().map(ToString::to_string).collect();
            let mut column_types = vec!["ANY".to_string(); col_count];
            let mut rows_out = Vec::new();
            let mut truncated = false;
            let mut used_bytes = sql_owned.len() + 128;
            let mut rows = stmt
                .query([])
                .map_err(|e| DbError::QueryFailed(e.to_string()))?;
            while let Some(row) = rows.next().map_err(|e| DbError::QueryFailed(e.to_string()))? {
                if rows_out.len() >= limit {
                    truncated = true;
                    break;
                }
                let mut vals = Vec::with_capacity(col_count);
                let mut row_bytes = 2usize;
                for i in 0..col_count {
                    let vref = row.get_ref(i).unwrap_or(ValueRef::Null);
                    if column_types[i] == "ANY" && !matches!(vref, ValueRef::Null) {
                        column_types[i] = match vref {
                            ValueRef::Integer(_) => "INTEGER",
                            ValueRef::Real(_) => "REAL",
                            ValueRef::Text(_) => "TEXT",
                            ValueRef::Blob(_) => "BLOB",
                            ValueRef::Null => "ANY",
                        }
                        .to_string();
                    }
                    let (clean, was_trunc) = crate::payload_guard::truncate_cell_value(
                        sqlite_val_to_json(vref),
                        crate::payload_guard::MAX_CELL_CHARS,
                    );
                    if was_trunc {
                        truncated = true;
                    }
                    row_bytes += crate::payload_guard::estimate_value_bytes(&clean) + 1;
                    vals.push(clean);
                }
                if !rows_out.is_empty()
                    && used_bytes.saturating_add(row_bytes) > crate::payload_guard::MAX_PAYLOAD_BYTES
                {
                    truncated = true;
                    break;
                }
                used_bytes = used_bytes.saturating_add(row_bytes);
                rows_out.push(vals);
            }
            let row_count = rows_out.len();
            Ok(QueryResult {
                columns,
                column_types,
                rows: rows_out,
                row_count,
                affected_rows: None,
                elapsed_ms: start.elapsed().as_millis() as u64,
                truncated,
                limit_injected: false,
                masked_columns: Vec::new(),
                executed_sql: sql_owned,
            })
        });

        match tokio::time::timeout(timeout_dur, fut).await {
            Ok(joined) => joined.map_err(|e| DbError::QueryFailed(e.to_string()))?,
            Err(_) => {
                // Immediately interrupt SQLite C engine so runaway CTEs/joins release the worker thread.
                if let Ok(ih) = ih_rx.await {
                    ih.interrupt();
                }
                Err(DbError::Timeout(timeout_secs))
            }
        }
    }

    async fn execute_statement(
        &self,
        sql: &str,
        timeout_secs: u64,
    ) -> Result<QueryResult, DbError> {
        if self.read_only {
            return Err(DbError::ReadOnlyRejected("connection is opened read-only".into()));
        }
        let path = self.path.clone();
        let sql_owned = sql.to_string();
        let driver = Arc::new(Self { path, read_only: false });
        spawn_blocking(move || {
            let start = Instant::now();
            let conn = driver.open_conn(false)?;
            let _ = conn.busy_timeout(Duration::from_secs(timeout_secs.clamp(1, 120)));
            let affected = conn
                .execute(&sql_owned, [])
                .map_err(|e| DbError::QueryFailed(e.to_string()))?;
            Ok(QueryResult {
                columns: vec!["affected_rows".into()],
                column_types: vec!["INTEGER".into()],
                rows: vec![vec![json!(affected)]],
                row_count: 1,
                affected_rows: Some(affected as u64),
                elapsed_ms: start.elapsed().as_millis() as u64,
                truncated: false,
                limit_injected: false,
                masked_columns: Vec::new(),
                executed_sql: sql_owned,
            })
        })
        .await
        .map_err(|e| DbError::QueryFailed(e.to_string()))?
    }

    async fn explain(&self, sql: &str, timeout_secs: u64) -> Result<ExplainResult, DbError> {
        let trimmed = sql.trim().trim_end_matches(';');
        let explain_sql = format!("EXPLAIN QUERY PLAN {trimmed}");
        let res = self.execute_query(&explain_sql, 200, timeout_secs, true).await?;
        let mut lines = Vec::new();
        for row in &res.rows {
            let joined = row
                .iter()
                .map(|v| match v {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                })
                .collect::<Vec<_>>()
                .join(" | ");
            lines.push(joined);
        }
        Ok(ExplainResult {
            sql: explain_sql,
            plan_text: lines.join("\n"),
            plan_json: Some(json!({ "columns": res.columns, "rows": res.rows })),
            elapsed_ms: res.elapsed_ms,
        })
    }
}

pub fn quote_sqlite_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

#[allow(dead_code)]
fn _keep_chrono_used(_: Option<NaiveDate>, _: Option<NaiveTime>, _: Option<NaiveDateTime>, _: Option<DateTime<Utc>>) {}
