use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{delete, get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::server::RuntimeAppState;
use crate::workflow_engine::WorkflowDef;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListWorkflowsQuery {
    #[serde(default)]
    workspace_root: Option<String>,
    #[serde(default)]
    app_id: Option<String>,
    #[serde(default)]
    plugin_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveWorkflowRequest {
    workflow: WorkflowDef,
    #[serde(default)]
    save_to_workspace: bool,
    #[serde(default)]
    workspace_root: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartWorkflowRunRequest {
    #[serde(default)]
    workspace_root: String,
    #[serde(default)]
    inputs: Value,
    #[serde(default)]
    dry_run: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApproveWorkflowRunRequest {
    #[serde(default = "default_true")]
    approved: bool,
    #[serde(default)]
    note: Option<String>,
}

fn default_true() -> bool {
    true
}

fn json_err(status: StatusCode, msg: String) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "error": msg })))
}

fn to_json_response<T: serde::Serialize>(status: StatusCode, value: T) -> (StatusCode, Json<Value>) {
    match serde_json::to_value(value) {
        Ok(v) => (status, Json(v)),
        Err(e) => json_err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

pub fn workflow_routes() -> Router<RuntimeAppState> {
    Router::new()
        .route("/v1/workflows", get(list_workflows).post(save_workflow))
        .route("/v1/workflows/{id}", delete(delete_workflow))
        .route(
            "/v1/workflows/{id}/runs",
            get(list_workflow_runs).post(start_workflow_run),
        )
        .route("/v1/workflows/runs/{run_id}", get(get_workflow_run))
        .route(
            "/v1/workflows/runs/{run_id}/approve",
            post(approve_workflow_run),
        )
}

async fn list_workflows(
    State(state): State<RuntimeAppState>,
    Query(q): Query<ListWorkflowsQuery>,
) -> impl IntoResponse {
    let list = state.workflows.list_workflows(
        q.workspace_root.as_deref(),
        q.app_id.as_deref(),
        q.plugin_id.as_deref(),
    );
    to_json_response(StatusCode::OK, list)
}

async fn save_workflow(
    State(state): State<RuntimeAppState>,
    Json(req): Json<SaveWorkflowRequest>,
) -> impl IntoResponse {
    match state.workflows.save_workflow(
        req.workflow,
        req.save_to_workspace,
        req.workspace_root.as_deref(),
    ) {
        Ok(saved) => to_json_response(StatusCode::CREATED, saved),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn delete_workflow(
    State(state): State<RuntimeAppState>,
    Path(id): Path<String>,
    Query(q): Query<ListWorkflowsQuery>,
) -> impl IntoResponse {
    match state
        .workflows
        .delete_workflow(&id, q.workspace_root.as_deref())
    {
        Ok(deleted) => (StatusCode::OK, Json(json!({ "deleted": deleted }))),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn list_workflow_runs(
    State(state): State<RuntimeAppState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    to_json_response(StatusCode::OK, state.workflows.list_runs(&id))
}

async fn start_workflow_run(
    State(state): State<RuntimeAppState>,
    Path(id): Path<String>,
    Json(req): Json<StartWorkflowRunRequest>,
) -> impl IntoResponse {
    match state
        .workflows
        .start_run(
            &state.http,
            &id,
            &req.workspace_root,
            req.inputs,
            req.dry_run,
        )
        .await
    {
        Ok(run) => to_json_response(StatusCode::CREATED, state.workflows.redact_run(run)),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}

async fn get_workflow_run(
    State(state): State<RuntimeAppState>,
    Path(run_id): Path<String>,
) -> impl IntoResponse {
    match state.workflows.get_run(&run_id) {
        Some(run) => to_json_response(StatusCode::OK, state.workflows.redact_run(run)),
        None => json_err(StatusCode::NOT_FOUND, "Workflow run not found".to_string()),
    }
}

async fn approve_workflow_run(
    State(state): State<RuntimeAppState>,
    Path(run_id): Path<String>,
    Json(req): Json<ApproveWorkflowRunRequest>,
) -> impl IntoResponse {
    match state
        .workflows
        .resolve_approval(&state.http, &run_id, req.approved, req.note)
        .await
    {
        Ok(run) => to_json_response(StatusCode::OK, state.workflows.redact_run(run)),
        Err(e) => json_err(StatusCode::BAD_REQUEST, e),
    }
}
