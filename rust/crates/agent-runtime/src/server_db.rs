use std::path::Path;
use std::sync::Arc;

use axum::{
    extract::{Path as AxumPath, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use mateone_db_core::{
    discover_workspace_configs, parse_dsn_or_input, probe_local_services, DbConnectionManager,
    DbConnectionStore, UpsertDbConnectionRequest,
};
use mateone_db_guard::{
    analyze_sql, mask_query_result, DbApprovalStore, DbAuditLedger, SqlGuardPolicy, SqlRiskClass,
};
use mateone_ops_platform::{CompositeSecretStore, MemorySecretStore, SecretStore};
use mateone_ssh_core::SshConnectionPool;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::server::RuntimeAppState;

pub struct DbOpsRuntime {
    pub store: Arc<DbConnectionStore>,
    pub manager: Arc<DbConnectionManager>,
    pub audit: Option<Arc<DbAuditLedger>>,
    pub approvals: Arc<DbApprovalStore>,
}

impl DbOpsRuntime {
    pub fn open_beside(store_db_path: &Path, ssh_pool: Arc<SshConnectionPool>) -> Self {
        let base_dir = store_db_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("db");
        let _ = std::fs::create_dir_all(&base_dir);
        let secrets: Arc<dyn SecretStore> = match CompositeSecretStore::open_default(&base_dir) {
            Ok(s) => Arc::new(s),
            Err(_) => Arc::new(MemorySecretStore::new()),
        };
        let store = Arc::new(DbConnectionStore::open_at(
            base_dir.join("connections.json"),
            secrets,
        ));
        let manager = Arc::new(DbConnectionManager::new(Arc::clone(&store), ssh_pool));
        let audit = DbAuditLedger::open_at(base_dir.join("audit.db"))
            .ok()
            .map(Arc::new);
        let approvals = Arc::new(DbApprovalStore::new());
        Self {
            store,
            manager,
            audit,
            approvals,
        }
    }
}

pub fn db_routes() -> Router<RuntimeAppState> {
    Router::new()
        .route("/v1/db/connections", get(list_connections).post(upsert_connection))
        .route(
            "/v1/db/connections/{id}",
            get(get_connection)
                .put(update_connection)
                .delete(delete_connection),
        )
        .route("/v1/db/connections/{id}/test", post(test_connection))
        .route("/v1/db/parse-dsn", post(parse_dsn_endpoint))
        .route("/v1/db/discover", post(discover_endpoint))
        .route("/v1/db/connections/{id}/schemas", get(list_schemas))
        .route("/v1/db/connections/{id}/tables", get(list_tables))
        .route(
            "/v1/db/connections/{id}/tables/{table}",
            get(describe_table),
        )
        .route("/v1/db/connections/{id}/query", post(query_readonly))
        .route("/v1/db/connections/{id}/explain", post(explain_sql))
        .route(
            "/v1/db/connections/{id}/execute/propose",
            post(propose_execute),
        )
        .route(
            "/v1/db/connections/{id}/execute/approve",
            post(approve_execute),
        )
        .route("/v1/db/connections/{id}/execute", post(execute_guarded))
        .route("/v1/db/connections/{id}/inspect", post(inspect_basic))
        .route("/v1/db/audit", get(list_audit))
        .route("/v1/db/proposals", get(list_proposals))
}

fn json_err(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "error": msg.into() })))
}

fn ok_json<T: serde::Serialize>(status: StatusCode, v: T) -> (StatusCode, Json<Value>) {
    match serde_json::to_value(v) {
        Ok(val) => (status, Json(val)),
        Err(e) => json_err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParseDsnReq {
    dsn: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscoverReq {
    #[serde(default)]
    workspace_root: Option<String>,
    #[serde(default = "default_true")]
    probe_local: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TablesQuery {
    #[serde(default)]
    schema: Option<String>,
    #[serde(default)]
    search: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SchemaQuery {
    #[serde(default)]
    schema: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SqlQueryReq {
    sql: String,
    #[serde(default)]
    max_rows: Option<u32>,
    #[serde(default)]
    mask_sensitive: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProposeExecReq {
    sql: String,
    #[serde(default)]
    rationale: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApproveExecReq {
    proposal_id: String,
    #[serde(default = "default_true")]
    approved: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExecuteGuardedReq {
    sql: String,
    #[serde(default)]
    approval_token: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuditQuery {
    #[serde(default)]
    connection_id: Option<String>,
    #[serde(default)]
    limit: Option<usize>,
}

fn default_true() -> bool {
    true
}

async fn list_connections(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(state.db_ops.store.list())
}

async fn get_connection(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> impl IntoResponse {
    match state.db_ops.store.get(&id) {
        Some(c) => ok_json(StatusCode::OK, c),
        None => json_err(StatusCode::NOT_FOUND, format!("connection '{id}' not found")),
    }
}

async fn upsert_connection(
    State(state): State<RuntimeAppState>,
    Json(req): Json<UpsertDbConnectionRequest>,
) -> impl IntoResponse {
    match state.db_ops.store.upsert(req) {
        Ok(saved) => {
            state.db_ops.manager.invalidate(&saved.id).await;
            ok_json(StatusCode::CREATED, saved)
        }
        Err(e) => json_err(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

async fn update_connection(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(mut req): Json<UpsertDbConnectionRequest>,
) -> impl IntoResponse {
    req.id = Some(id.clone());
    match state.db_ops.store.upsert(req) {
        Ok(saved) => {
            state.db_ops.manager.invalidate(&saved.id).await;
            ok_json(StatusCode::OK, saved)
        }
        Err(e) => json_err(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

async fn delete_connection(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> impl IntoResponse {
    state.db_ops.manager.invalidate(&id).await;
    match state.db_ops.store.delete(&id) {
        Ok(true) => ok_json(StatusCode::OK, json!({ "deleted": true, "id": id })),
        Ok(false) => json_err(StatusCode::NOT_FOUND, format!("connection '{id}' not found")),
        Err(e) => json_err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn test_connection(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> impl IntoResponse {
    match state.db_ops.manager.test_connection(&id).await {
        Ok(asset) => ok_json(StatusCode::OK, asset),
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e.to_string()),
    }
}

async fn parse_dsn_endpoint(Json(req): Json<ParseDsnReq>) -> impl IntoResponse {
    match parse_dsn_or_input(&req.dsn) {
        Ok(mut parsed) => {
            // Never bounce plaintext password back through discovery API unnecessarily;
            // UI only needs to know whether a secret was present or keep it client-side.
            let has_pw = parsed.has_password;
            parsed.has_password = has_pw;
            ok_json(StatusCode::OK, parsed)
        }
        Err(e) => json_err(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

async fn discover_endpoint(Json(req): Json<DiscoverReq>) -> impl IntoResponse {
    let ws_owned = req
        .workspace_root
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(std::path::PathBuf::from);
    let ws_task = tokio::task::spawn_blocking(move || discover_workspace_configs(ws_owned.as_deref()));
    let (ws_res, local_items) = if req.probe_local {
        tokio::join!(ws_task, probe_local_services())
    } else {
        (ws_task.await, Vec::new())
    };
    let mut items = ws_res.unwrap_or_default();
    items.extend(local_items);
    ok_json(StatusCode::OK, json!({ "discovered": items, "count": items.len() }))
}

async fn list_schemas(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> impl IntoResponse {
    match state.db_ops.manager.get_or_connect(&id).await {
        Ok((_, drv)) => match drv.list_schemas().await {
            Ok(s) => ok_json(StatusCode::OK, s),
            Err(e) => json_err(StatusCode::BAD_GATEWAY, e.to_string()),
        },
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e.to_string()),
    }
}

async fn list_tables(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<TablesQuery>,
) -> impl IntoResponse {
    match state.db_ops.manager.get_or_connect(&id).await {
        Ok((_, drv)) => match drv
            .list_tables(q.schema.as_deref(), q.search.as_deref())
            .await
        {
            Ok(tables) => ok_json(StatusCode::OK, tables),
            Err(e) => json_err(StatusCode::BAD_GATEWAY, e.to_string()),
        },
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e.to_string()),
    }
}

async fn describe_table(
    State(state): State<RuntimeAppState>,
    AxumPath((id, table)): AxumPath<(String, String)>,
    Query(q): Query<SchemaQuery>,
) -> impl IntoResponse {
    match state.db_ops.manager.get_or_connect(&id).await {
        Ok((_, drv)) => match drv.describe_table(q.schema.as_deref(), &table).await {
            Ok(detail) => ok_json(StatusCode::OK, detail),
            Err(e) => json_err(StatusCode::BAD_GATEWAY, e.to_string()),
        },
        Err(e) => json_err(StatusCode::BAD_GATEWAY, e.to_string()),
    }
}

async fn query_readonly(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<SqlQueryReq>,
) -> impl IntoResponse {
    let Some(asset) = state.db_ops.store.get(&id) else {
        return json_err(StatusCode::NOT_FOUND, format!("connection '{id}' not found"));
    };
    let max_rows = req
        .max_rows
        .unwrap_or(asset.max_rows)
        .clamp(1, 5000) as usize;

    // Non-SQL wire families validate via engine-native command/pipeline guards instead of SQL AST.
    let (analysis, sql_to_run) = match asset.engine.wire_family() {
        mateone_db_core::DbWireFamily::RedisResp => {
            if let Err(err) = mateone_db_core::drivers::redis::validate_redis_read_command(&req.sql) {
                if let Some(ref audit) = state.db_ops.audit {
                    audit.record(&asset.id, &asset.name, asset.engine.as_str(), "query_readonly", &req.sql, SqlRiskClass::HighRisk, "blocked", None, 0, Some(&err.to_string()));
                }
                return json_err(StatusCode::FORBIDDEN, err.to_string());
            }
            (
                mateone_db_guard::SqlAnalysis {
                    original_sql: req.sql.clone(),
                    rewritten_sql: req.sql.clone(),
                    classification: SqlRiskClass::SafeRead,
                    statement_kind: "REDIS_READ".into(),
                    allowed_direct_read: true,
                    requires_approval: false,
                    limit_injected: false,
                    warnings: Vec::new(),
                    block_reason: None,
                },
                req.sql.clone(),
            )
        }
        mateone_db_core::DbWireFamily::MongoWire => {
            let parsed: Value = match serde_json::from_str(req.sql.trim()) {
                Ok(v) => v,
                Err(e) => return json_err(StatusCode::BAD_REQUEST, format!("MongoDB query must be JSON: {e}")),
            };
            if let Some(pipeline) = parsed.get("pipeline").and_then(Value::as_array) {
                if let Err(err) = mateone_db_core::drivers::mongodb::validate_mongo_pipeline(pipeline) {
                    if let Some(ref audit) = state.db_ops.audit {
                        audit.record(&asset.id, &asset.name, asset.engine.as_str(), "query_readonly", &req.sql, SqlRiskClass::HighRisk, "blocked", None, 0, Some(&err.to_string()));
                    }
                    return json_err(StatusCode::FORBIDDEN, err.to_string());
                }
            }
            (
                mateone_db_guard::SqlAnalysis {
                    original_sql: req.sql.clone(),
                    rewritten_sql: req.sql.clone(),
                    classification: SqlRiskClass::SafeRead,
                    statement_kind: "MONGO_READ".into(),
                    allowed_direct_read: true,
                    requires_approval: false,
                    limit_injected: false,
                    warnings: Vec::new(),
                    block_reason: None,
                },
                req.sql.clone(),
            )
        }
        _ => {
            let policy = SqlGuardPolicy {
                read_only_lock: true,
                environment: asset.environment,
                max_rows,
                allow_multi_statement: false,
            };
            let analysis = analyze_sql(&req.sql, asset.engine, &policy);
            if !analysis.allowed_direct_read {
                if let Some(ref audit) = state.db_ops.audit {
                    audit.record(
                        &asset.id,
                        &asset.name,
                        asset.engine.as_str(),
                        "query_readonly",
                        &req.sql,
                        analysis.classification,
                        "blocked",
                        None,
                        0,
                        analysis.block_reason.as_deref(),
                    );
                }
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({
                        "error": analysis.block_reason.clone().unwrap_or_else(|| "SQL rejected by read-only guard".into()),
                        "analysis": analysis,
                    })),
                );
            }
            let target_sql = if analysis.limit_injected {
                analysis.rewritten_sql.clone()
            } else {
                req.sql.clone()
            };
            (analysis, target_sql)
        }
    };

    let (_, drv) = match state.db_ops.manager.get_or_connect(&asset.id).await {
        Ok(pair) => pair,
        Err(e) => return json_err(StatusCode::BAD_GATEWAY, e.to_string()),
    };

    let sql_to_run = sql_to_run.as_str();

    match drv
        .execute_query(sql_to_run, max_rows, asset.timeout_secs, true)
        .await
    {
        Ok(mut result) => {
            result.limit_injected = analysis.limit_injected;
            let should_mask = req.mask_sensitive.unwrap_or(asset.mask_sensitive_columns);
            if should_mask {
                mask_query_result(&mut result);
            }
            let _ = mateone_db_core::enforce_payload_budget(
                &mut result,
                mateone_db_core::MAX_CELL_CHARS,
                mateone_db_core::MAX_PAYLOAD_BYTES,
            );
            if let Some(ref audit) = state.db_ops.audit {
                audit.record(
                    &asset.id,
                    &asset.name,
                    asset.engine.as_str(),
                    "query_readonly",
                    sql_to_run,
                    analysis.classification,
                    "executed",
                    Some(result.row_count as u64),
                    result.elapsed_ms,
                    None,
                );
            }
            ok_json(StatusCode::OK, result)
        }
        Err(e) => {
            if let Some(ref audit) = state.db_ops.audit {
                audit.record(
                    &asset.id,
                    &asset.name,
                    asset.engine.as_str(),
                    "query_readonly",
                    sql_to_run,
                    analysis.classification,
                    "error",
                    None,
                    0,
                    Some(&e.to_string()),
                );
            }
            json_err(StatusCode::BAD_REQUEST, e.to_string())
        }
    }
}

async fn explain_sql(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<SqlQueryReq>,
) -> impl IntoResponse {
    let Some(asset) = state.db_ops.store.get(&id) else {
        return json_err(StatusCode::NOT_FOUND, format!("connection '{id}' not found"));
    };
    let policy = SqlGuardPolicy {
        read_only_lock: true,
        environment: asset.environment,
        max_rows: 100,
        allow_multi_statement: false,
    };
    let analysis = analyze_sql(&req.sql, asset.engine, &policy);
    if matches!(analysis.statement_kind.as_str(), "PARSE_ERROR" | "MULTI_STATEMENT" | "EMPTY") {
        return json_err(
            StatusCode::BAD_REQUEST,
            analysis.block_reason.unwrap_or_else(|| "Invalid SQL".into()),
        );
    }
    let (_, drv) = match state.db_ops.manager.get_or_connect(&asset.id).await {
        Ok(pair) => pair,
        Err(e) => return json_err(StatusCode::BAD_GATEWAY, e.to_string()),
    };
    match drv.explain(&req.sql, asset.timeout_secs).await {
        Ok(exp) => ok_json(StatusCode::OK, exp),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

async fn propose_execute(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<ProposeExecReq>,
) -> impl IntoResponse {
    let Some(asset) = state.db_ops.store.get(&id) else {
        return json_err(StatusCode::NOT_FOUND, format!("connection '{id}' not found"));
    };
    let policy = SqlGuardPolicy {
        read_only_lock: asset.read_only_lock,
        environment: asset.environment,
        max_rows: asset.max_rows as usize,
        allow_multi_statement: false,
    };
    let analysis = analyze_sql(&req.sql, asset.engine, &policy);
    let explain_preview = if let Ok((_, drv)) = state.db_ops.manager.get_or_connect(&asset.id).await {
        drv.explain(&req.sql, asset.timeout_secs)
            .await
            .ok()
            .map(|e| e.plan_text)
    } else {
        None
    };
    let proposal = state.db_ops.approvals.propose(
        &asset.id,
        &req.sql,
        analysis,
        req.rationale,
        explain_preview,
    );
    ok_json(StatusCode::CREATED, proposal)
}

async fn approve_execute(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<ApproveExecReq>,
) -> impl IntoResponse {
    let Some(asset) = state.db_ops.store.get(&id) else {
        return json_err(StatusCode::NOT_FOUND, format!("connection '{id}' not found"));
    };
    match state.db_ops.approvals.decide(&req.proposal_id, req.approved) {
        Ok(prop) => {
            if let Some(ref audit) = state.db_ops.audit {
                audit.record(
                    &asset.id,
                    &asset.name,
                    asset.engine.as_str(),
                    "approval_decision",
                    &prop.sql,
                    prop.analysis.classification,
                    if req.approved { "approved" } else { "rejected" },
                    None,
                    0,
                    None,
                );
            }
            ok_json(StatusCode::OK, prop)
        }
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn execute_guarded(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<ExecuteGuardedReq>,
) -> impl IntoResponse {
    let Some(asset) = state.db_ops.store.get(&id) else {
        return json_err(StatusCode::NOT_FOUND, format!("connection '{id}' not found"));
    };
    let policy = SqlGuardPolicy {
        read_only_lock: asset.read_only_lock,
        environment: asset.environment,
        max_rows: asset.max_rows as usize,
        allow_multi_statement: false,
    };
    let analysis = analyze_sql(&req.sql, asset.engine, &policy);
    if analysis.classification == SqlRiskClass::SafeRead {
        return json_err(
            StatusCode::BAD_REQUEST,
            "Use /query endpoint for read-only SELECT queries",
        );
    }
    if let Some(token) = req
        .approval_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        // Always enforce TOCTOU token binding whenever a token is presented,
        // even on unlocked dev connections.
        if let Err(err) = state
            .db_ops
            .approvals
            .consume_token(token, &asset.id, &req.sql)
        {
            if let Some(ref audit) = state.db_ops.audit {
                audit.record(
                    &asset.id,
                    &asset.name,
                    asset.engine.as_str(),
                    "execute_guarded",
                    &req.sql,
                    analysis.classification,
                    "toctou_rejected",
                    None,
                    0,
                    Some(&err),
                );
            }
            return json_err(StatusCode::FORBIDDEN, err);
        }
    } else if analysis.requires_approval {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "error": analysis.block_reason.clone().unwrap_or_else(|| "Approval token required".into()),
                "requiresApproval": true,
                "analysis": analysis,
            })),
        );
    }

    let (_, drv) = match state.db_ops.manager.get_or_connect(&asset.id).await {
        Ok(pair) => pair,
        Err(e) => return json_err(StatusCode::BAD_GATEWAY, e.to_string()),
    };

    match drv.execute_statement(&req.sql, asset.timeout_secs).await {
        Ok(res) => {
            if let Some(ref audit) = state.db_ops.audit {
                audit.record(
                    &asset.id,
                    &asset.name,
                    asset.engine.as_str(),
                    "execute_guarded",
                    &req.sql,
                    analysis.classification,
                    "executed",
                    res.affected_rows,
                    res.elapsed_ms,
                    None,
                );
            }
            ok_json(StatusCode::OK, res)
        }
        Err(e) => {
            if let Some(ref audit) = state.db_ops.audit {
                audit.record(
                    &asset.id,
                    &asset.name,
                    asset.engine.as_str(),
                    "execute_guarded",
                    &req.sql,
                    analysis.classification,
                    "error",
                    None,
                    0,
                    Some(&e.to_string()),
                );
            }
            json_err(StatusCode::BAD_REQUEST, e.to_string())
        }
    }
}

async fn inspect_basic(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> impl IntoResponse {
    let Some(asset) = state.db_ops.store.get(&id) else {
        return json_err(StatusCode::NOT_FOUND, format!("connection '{id}' not found"));
    };
    let (_, drv) = match state.db_ops.manager.get_or_connect(&asset.id).await {
        Ok(pair) => pair,
        Err(e) => return json_err(StatusCode::BAD_GATEWAY, e.to_string()),
    };
    let report = mateone_db_inspector::inspect_connection(&asset, drv.as_ref()).await;
    if let Some(ref audit) = state.db_ops.audit {
        audit.record(
            &asset.id,
            &asset.name,
            asset.engine.as_str(),
            "health_inspect",
            "INSPECT_DATABASE",
            SqlRiskClass::SafeRead,
            &format!("score:{}", report.health_score),
            Some(report.findings.len() as u64),
            report.elapsed_ms,
            None,
        );
    }
    ok_json(StatusCode::OK, report)
}

async fn list_audit(
    State(state): State<RuntimeAppState>,
    Query(q): Query<AuditQuery>,
) -> impl IntoResponse {
    let entries = state
        .db_ops
        .audit
        .as_ref()
        .map(|a| a.list(q.connection_id.as_deref(), q.limit.unwrap_or(100)))
        .unwrap_or_default();
    Json(entries)
}

async fn list_proposals(State(state): State<RuntimeAppState>) -> impl IntoResponse {
    Json(state.db_ops.approvals.list())
}
