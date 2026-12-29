use async_trait::async_trait;
use serde_json::Value;

use crate::error::DbError;
use crate::model::{
    DbFingerprint, ExplainResult, QueryResult, SchemaOverview, TableDetail, TableSummary,
};

#[async_trait]
pub trait DbDriver: Send + Sync {
    /// Non-blocking liveness hint used by the connection manager to evict dead handles.
    fn is_alive(&self) -> bool {
        true
    }

    async fn ping(&self) -> Result<u64, DbError>;

    async fn fingerprint(&self) -> Result<DbFingerprint, DbError>;

    async fn list_schemas(&self) -> Result<SchemaOverview, DbError>;

    async fn list_tables(
        &self,
        schema: Option<&str>,
        search: Option<&str>,
    ) -> Result<Vec<TableSummary>, DbError>;

    async fn describe_table(
        &self,
        schema: Option<&str>,
        table: &str,
    ) -> Result<TableDetail, DbError>;

    async fn execute_query(
        &self,
        sql: &str,
        max_rows: usize,
        timeout_secs: u64,
        read_only: bool,
    ) -> Result<QueryResult, DbError>;

    async fn execute_statement(
        &self,
        sql: &str,
        timeout_secs: u64,
    ) -> Result<QueryResult, DbError>;

    async fn explain(
        &self,
        sql: &str,
        timeout_secs: u64,
    ) -> Result<ExplainResult, DbError>;

    /// Escape hatch for Batch 2 inspector / diagnostics to run bounded internal read-only probes.
    async fn probe_rows(
        &self,
        sql: &str,
        max_rows: usize,
        timeout_secs: u64,
    ) -> Result<(Vec<String>, Vec<Vec<Value>>), DbError> {
        let res = self.execute_query(sql, max_rows, timeout_secs, true).await?;
        Ok((res.columns, res.rows))
    }
}
