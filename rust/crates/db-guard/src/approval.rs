use std::collections::HashMap;

use chrono::Utc;
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::ast::SqlAnalysis;

const TOKEN_TTL_MS: i64 = 5 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DbProposalStatus {
    Pending,
    Approved,
    Rejected,
    Executed,
    Expired,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbSqlProposal {
    pub id: String,
    pub connection_id: String,
    pub sql: String,
    pub sql_sha256: String,
    pub analysis: SqlAnalysis,
    pub rationale: String,
    pub explain_preview: Option<String>,
    pub status: DbProposalStatus,
    pub approval_token: Option<String>,
    pub created_at_ms: i64,
    pub expires_at_ms: i64,
}

#[derive(Default)]
pub struct DbApprovalStore {
    proposals: RwLock<HashMap<String, DbSqlProposal>>,
}

impl DbApprovalStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn propose(
        &self,
        connection_id: &str,
        sql: &str,
        analysis: SqlAnalysis,
        rationale: String,
        explain_preview: Option<String>,
    ) -> DbSqlProposal {
        let now = Utc::now().timestamp_millis();
        let id = format!("dbp-{}", &Uuid::new_v4().simple().to_string()[..12]);
        let sql_sha256 = bind_hash(connection_id, sql);
        let proposal = DbSqlProposal {
            id: id.clone(),
            connection_id: connection_id.to_string(),
            sql: sql.trim().to_string(),
            sql_sha256,
            analysis,
            rationale,
            explain_preview,
            status: DbProposalStatus::Pending,
            approval_token: None,
            created_at_ms: now,
            expires_at_ms: now + TOKEN_TTL_MS,
        };
        let mut guard = self.proposals.write();
        guard.retain(|_, v| v.expires_at_ms > now - TOKEN_TTL_MS);
        guard.insert(id, proposal.clone());
        proposal
    }

    pub fn decide(&self, proposal_id: &str, approved: bool) -> Result<DbSqlProposal, String> {
        let now = Utc::now().timestamp_millis();
        let mut guard = self.proposals.write();
        let prop = guard
            .get_mut(proposal_id)
            .ok_or_else(|| format!("proposal '{proposal_id}' not found"))?;
        if prop.expires_at_ms < now {
            prop.status = DbProposalStatus::Expired;
            return Err("proposal expired".into());
        }
        if prop.status != DbProposalStatus::Pending {
            return Err(format!("proposal is already {:?}", prop.status));
        }
        if approved {
            prop.status = DbProposalStatus::Approved;
            prop.approval_token = Some(format!("dbt-{}", Uuid::new_v4().simple()));
        } else {
            prop.status = DbProposalStatus::Rejected;
        }
        Ok(prop.clone())
    }

    /// Consumes a one-time TOCTOU-bound approval token matching exact `(connection_id, sql)`.
    pub fn consume_token(
        &self,
        approval_token: &str,
        connection_id: &str,
        sql: &str,
    ) -> Result<DbSqlProposal, String> {
        let now = Utc::now().timestamp_millis();
        let expected_hash = bind_hash(connection_id, sql);
        let mut guard = self.proposals.write();
        let prop = guard
            .values_mut()
            .find(|p| p.approval_token.as_deref() == Some(approval_token))
            .ok_or_else(|| "invalid or already-consumed approval token".to_string())?;
        if prop.expires_at_ms < now {
            prop.status = DbProposalStatus::Expired;
            return Err("approval token expired".into());
        }
        if prop.status != DbProposalStatus::Approved {
            return Err(format!("approval token status is {:?}", prop.status));
        }
        if prop.sql_sha256 != expected_hash {
            return Err("SQL or connection changed after approval (TOCTOU mismatch)".into());
        }
        prop.status = DbProposalStatus::Executed;
        prop.approval_token = None;
        Ok(prop.clone())
    }

    pub fn list(&self) -> Vec<DbSqlProposal> {
        let mut items: Vec<_> = self.proposals.read().values().cloned().collect();
        items.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
        items
    }
}

fn bind_hash(connection_id: &str, sql: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(connection_id.trim().as_bytes());
    hasher.update(b"\0");
    hasher.update(sql.trim().as_bytes());
    hex::encode(hasher.finalize())
}
