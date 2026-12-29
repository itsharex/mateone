use std::time::{Duration, Instant};

use async_trait::async_trait;
use reqwest::Client;
use serde_json::{json, Value};

use crate::driver::DbDriver;
use crate::error::DbError;
use crate::model::{
    ColumnInfo, DbCapabilities, DbFingerprint, DbSslMode, ExplainResult, QueryResult,
    SchemaOverview, TableDetail, TableSummary,
};

pub struct ClickHouseDriver {
    http: Client,
    base_url: String,
    database: String,
    username: String,
    password: Option<String>,
}

impl ClickHouseDriver {
    pub fn new(
        host: &str,
        port: u16,
        database: &str,
        username: &str,
        password: Option<&str>,
        ssl_mode: DbSslMode,
        timeout_secs: u64,
    ) -> Result<Self, DbError> {
        let scheme = match ssl_mode {
            DbSslMode::Require | DbSslMode::VerifyFull => "https",
            _ => {
                if port == 8443 || port == 443 {
                    "https"
                } else {
                    "http"
                }
            }
        };
        let clean_host = host.trim();
        let base_url = format!("{scheme}://{clean_host}:{port}");
        let http = Client::builder()
            .timeout(Duration::from_secs(timeout_secs.clamp(2, 120)))
            .build()
            .map_err(|e| DbError::ConnectionFailed(e.to_string()))?;
        Ok(Self {
            http,
            base_url,
            database: if database.trim().is_empty() {
                "default".into()
            } else {
                database.trim().to_string()
            },
            username: username.trim().to_string(),
            password: password.map(ToString::to_string),
        })
    }

    async fn query_json_compact(
        &self,
        sql: &str,
        max_rows: usize,
        timeout_secs: u64,
        read_only: bool,
    ) -> Result<(Vec<String>, Vec<String>, Vec<Vec<Value>>, u64), DbError> {
        let start = Instant::now();
        let trimmed = sql.trim().trim_end_matches(';');
        let body = if trimmed.to_ascii_uppercase().contains(" FORMAT ") {
            trimmed.to_string()
        } else {
            format!("{trimmed} FORMAT JSONCompact")
        };

        let ro_param = if read_only { "&readonly=1" } else { "" };
        let url = format!(
            "{}/?database={}&max_result_rows={}&result_overflow_mode=break&max_execution_time={}{}",
            self.base_url,
            url_encode(&self.database),
            max_rows.clamp(1, 5000),
            timeout_secs.clamp(1, 120),
            ro_param
        );
        let mut req = self.http.post(&url).body(body);
        if !self.username.is_empty() {
            req = req.header("X-ClickHouse-User", &self.username);
        }
        if let Some(ref pw) = self.password {
            req = req.header("X-ClickHouse-Key", pw);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| DbError::ConnectionFailed(format!("clickhouse request failed: {e}")))?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(DbError::QueryFailed(format!(
                "ClickHouse HTTP {}: {}",
                status.as_u16(),
                text.chars().take(400).collect::<String>()
            )));
        }

        let parsed: Value = serde_json::from_str(&text)
            .map_err(|e| DbError::QueryFailed(format!("invalid ClickHouse JSON response: {e}")))?;
        let meta = parsed
            .get("meta")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let columns: Vec<String> = meta
            .iter()
            .map(|m| m.get("name").and_then(Value::as_str).unwrap_or("").to_string())
            .collect();
        let column_types: Vec<String> = meta
            .iter()
            .map(|m| m.get("type").and_then(Value::as_str).unwrap_or("String").to_string())
            .collect();
        let data = parsed
            .get("data")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let rows: Vec<Vec<Value>> = data
            .into_iter()
            .take(max_rows.clamp(1, 5000))
            .map(|r| r.as_array().cloned().unwrap_or_else(|| vec![r]))
            .collect();

        Ok((columns, column_types, rows, start.elapsed().as_millis() as u64))
    }
}

#[async_trait]
impl DbDriver for ClickHouseDriver {
    async fn ping(&self) -> Result<u64, DbError> {
        let start = Instant::now();
        let resp = self
            .http
            .get(format!("{}/ping", self.base_url))
            .send()
            .await
            .map_err(|e| DbError::ConnectionFailed(e.to_string()))?;
        if !resp.status().is_success() {
            return Err(DbError::ConnectionFailed(format!("ping HTTP {}", resp.status())));
        }
        Ok(start.elapsed().as_millis() as u64)
    }

    async fn fingerprint(&self) -> Result<DbFingerprint, DbError> {
        let (_, _, rows, _) = self
            .query_json_compact("SELECT version(), timezone()", 1, 5, true)
            .await?;
        let ver = rows
            .first()
            .and_then(|r| r.first())
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        let tz = rows
            .first()
            .and_then(|r| r.get(1))
            .and_then(Value::as_str)
            .map(ToString::to_string);
        Ok(DbFingerprint {
            server_version: ver,
            variant: "ClickHouse".into(),
            charset: Some("UTF-8".into()),
            timezone: tz,
            is_read_only_replica: false,
            capabilities: DbCapabilities {
                has_pg_stat_statements: false,
                has_performance_schema: false,
                has_sys_schema: true,
                can_explain: true,
                is_superuser_or_admin: false,
            },
        })
    }

    async fn list_schemas(&self) -> Result<SchemaOverview, DbError> {
        let (_, _, rows, _) = self
            .query_json_compact("SELECT name FROM system.databases ORDER BY name", 200, 8, true)
            .await?;
        let schemas: Vec<String> = rows
            .into_iter()
            .filter_map(|r| r.first().and_then(Value::as_str).map(ToString::to_string))
            .collect();
        Ok(SchemaOverview {
            default_schema: Some(self.database.clone()),
            schemas,
        })
    }

    async fn list_tables(
        &self,
        schema: Option<&str>,
        search: Option<&str>,
    ) -> Result<Vec<TableSummary>, DbError> {
        let db = schema
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&self.database)
            .replace('\'', "''");
        let filter = search
            .map(|s| s.trim().to_ascii_lowercase().replace('\'', "''"))
            .filter(|s| !s.is_empty())
            .map(|s| format!(" AND lower(name) LIKE '%{s}%'"))
            .unwrap_or_default();
        let sql = format!(
            "SELECT database, name, engine, total_rows, total_bytes, comment \
             FROM system.tables WHERE database = '{db}'{filter} ORDER BY name LIMIT 500"
        );
        let (_, _, rows, _) = self.query_json_compact(&sql, 500, 10, true).await?;
        Ok(rows
            .into_iter()
            .map(|r| TableSummary {
                schema: r.first().and_then(Value::as_str).unwrap_or("").to_string(),
                name: r.get(1).and_then(Value::as_str).unwrap_or("").to_string(),
                table_type: r.get(2).and_then(Value::as_str).unwrap_or("TABLE").to_string(),
                estimated_rows: r.get(3).and_then(Value::as_i64).or_else(|| r.get(3).and_then(Value::as_str).and_then(|s| s.parse().ok())),
                size_bytes: r.get(4).and_then(Value::as_i64).or_else(|| r.get(4).and_then(Value::as_str).and_then(|s| s.parse().ok())),
                comment: r.get(5).and_then(Value::as_str).filter(|s| !s.is_empty()).map(ToString::to_string),
            })
            .collect())
    }

    async fn describe_table(
        &self,
        schema: Option<&str>,
        table: &str,
    ) -> Result<TableDetail, DbError> {
        let db = schema
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&self.database)
            .replace('\'', "''");
        let tbl = table.trim().replace('\'', "''");
        let sql = format!(
            "SELECT name, type, default_expression, is_in_primary_key, comment \
             FROM system.columns WHERE database = '{db}' AND table = '{tbl}' ORDER BY position"
        );
        let (_, _, rows, _) = self.query_json_compact(&sql, 500, 10, true).await?;
        if rows.is_empty() {
            return Err(DbError::NotFound(format!("ClickHouse table '{db}.{tbl}' not found")));
        }
        let mut columns = Vec::with_capacity(rows.len());
        let mut primary_key = Vec::new();
        for r in rows {
            let name = r.first().and_then(Value::as_str).unwrap_or("").to_string();
            let dtype = r.get(1).and_then(Value::as_str).unwrap_or("").to_string();
            let is_pk = r.get(3).and_then(Value::as_u64).unwrap_or(0) != 0;
            if is_pk {
                primary_key.push(name.clone());
            }
            columns.push(ColumnInfo {
                name,
                nullable: dtype.starts_with("Nullable("),
                data_type: dtype,
                default_value: r.get(2).and_then(Value::as_str).filter(|s| !s.is_empty()).map(ToString::to_string),
                is_primary_key: is_pk,
                comment: r.get(4).and_then(Value::as_str).filter(|s| !s.is_empty()).map(ToString::to_string),
            });
        }
        let ddl = self
            .query_json_compact(
                &format!("SELECT create_table_query FROM system.tables WHERE database = '{db}' AND name = '{tbl}'"),
                1,
                5,
                true,
            )
            .await
            .ok()
            .and_then(|(_, _, rr, _)| rr.first().and_then(|r| r.first()).and_then(Value::as_str).map(ToString::to_string));

        Ok(TableDetail {
            schema: db,
            name: tbl,
            columns,
            primary_key,
            indexes: Vec::new(),
            foreign_keys: Vec::new(),
            ddl,
            estimated_rows: None,
            size_bytes: None,
        })
    }

    async fn execute_query(
        &self,
        sql: &str,
        max_rows: usize,
        timeout_secs: u64,
        read_only: bool,
    ) -> Result<QueryResult, DbError> {
        let (columns, column_types, rows, elapsed_ms) = self
            .query_json_compact(sql, max_rows, timeout_secs, read_only)
            .await?;
        let row_count = rows.len();
        Ok(QueryResult {
            columns,
            column_types,
            rows,
            row_count,
            affected_rows: None,
            elapsed_ms,
            truncated: row_count >= max_rows.clamp(1, 5000),
            limit_injected: false,
            masked_columns: Vec::new(),
            executed_sql: sql.to_string(),
        })
    }

    async fn execute_statement(
        &self,
        sql: &str,
        timeout_secs: u64,
    ) -> Result<QueryResult, DbError> {
        let start = Instant::now();
        let url = format!(
            "{}/?database={}&max_execution_time={}",
            self.base_url,
            url_encode(&self.database),
            timeout_secs.clamp(1, 120)
        );
        let mut req = self.http.post(&url).body(sql.to_string());
        if !self.username.is_empty() {
            req = req.header("X-ClickHouse-User", &self.username);
        }
        if let Some(ref pw) = self.password {
            req = req.header("X-ClickHouse-Key", pw);
        }
        let resp = req.send().await.map_err(|e| DbError::QueryFailed(e.to_string()))?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(DbError::QueryFailed(format!("ClickHouse HTTP {}: {text}", status.as_u16())));
        }
        Ok(QueryResult {
            columns: vec!["status".into()],
            column_types: vec!["String".into()],
            rows: vec![vec![json!("ok")]],
            row_count: 1,
            affected_rows: None,
            elapsed_ms: start.elapsed().as_millis() as u64,
            truncated: false,
            limit_injected: false,
            masked_columns: Vec::new(),
            executed_sql: sql.to_string(),
        })
    }

    async fn explain(&self, sql: &str, timeout_secs: u64) -> Result<ExplainResult, DbError> {
        let trimmed = sql.trim().trim_end_matches(';');
        let explain_sql = format!("EXPLAIN {trimmed}");
        let (_, _, rows, elapsed_ms) = self
            .query_json_compact(&explain_sql, 200, timeout_secs, true)
            .await?;
        let lines: Vec<String> = rows
            .into_iter()
            .filter_map(|r| r.first().and_then(Value::as_str).map(ToString::to_string))
            .collect();
        Ok(ExplainResult {
            sql: explain_sql,
            plan_text: lines.join("\n"),
            plan_json: None,
            elapsed_ms,
        })
    }
}

fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}
