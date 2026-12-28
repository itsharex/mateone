use std::collections::BTreeMap;
use std::convert::Infallible;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path as AxumPath, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Redirect, Response,
    },
    routing::{delete, get, patch, post},
    Json, Router,
};
use futures::stream;
use mateone_artifact_engine::blender::{
    compile_blender_scene, probe_blender_status, BlenderCompileRequest,
};
use mateone_artifact_engine::runtime_bridge::{inject_runtime_bridge, RuntimeInjectConfig};
use mateone_artifact_engine::scene3d::list_scene3d_presets;
use mateone_artifact_engine::security::{
    constant_time_eq, is_valid_id, is_valid_token, sanitize_display_text,
};
use mateone_artifact_engine::templates::{artifact_templates, render_template_files};
use mateone_artifact_engine::{
    ArtifactEngineError, ArtifactKind, ArtifactListFilter, ArtifactMetaPatch, ArtifactStore,
    AssetUploadInput, CreateCommentRequest, DbQueryRequest, FileInput, PublishRequest,
    ReplyCommentRequest, ShareBundle, ShareConfig,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::broadcast;

use crate::server::RuntimeAppState;

/// Strict opaque-origin sandbox CSP (intentionally omits `allow-same-origin`).
pub const ARTIFACT_SANDBOX_CSP: &str =
    "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads";

#[derive(Clone)]
pub struct ArtifactsRuntime {
    pub store: Arc<ArtifactStore>,
    events_tx: broadcast::Sender<ArtifactEvent>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactEvent {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<u32>,
    pub ts_ms: i64,
}

impl ArtifactsRuntime {
    pub fn open_beside(db_path: &Path) -> Self {
        let dir = db_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("artifacts");
        let store = match ArtifactStore::open(&dir) {
            Ok(s) => s,
            Err(err) => {
                tracing::error!(error = %err, path = %dir.display(), "failed to open artifacts dir, falling back to temp");
                let fallback = std::env::temp_dir().join("mateone-artifacts-fallback");
                ArtifactStore::open(&fallback).unwrap_or_else(|e2| {
                    tracing::error!(error = %e2, "temp fallback failed");
                    ArtifactStore::open(std::env::temp_dir().join(format!(
                        "mateone-artifacts-{}",
                        uuid::Uuid::new_v4().simple()
                    )))
                    .unwrap_or_else(|e3| panic!("cannot initialize artifacts store: {e3}"))
                })
            }
        };
        let (events_tx, _) = broadcast::channel(128);
        Self {
            store: Arc::new(store),
            events_tx,
        }
    }

    pub fn emit(&self, kind: &str, artifact_id: Option<String>, version: Option<u32>) {
        let _ = self.events_tx.send(ArtifactEvent {
            kind: kind.to_string(),
            artifact_id,
            version,
            ts_ms: chrono::Utc::now().timestamp_millis(),
        });
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ArtifactEvent> {
        self.events_tx.subscribe()
    }
}

fn runtime_base_url(headers: &HeaderMap) -> String {
    if let Ok(explicit) = std::env::var("MATEONE_PUBLIC_URL") {
        let t = explicit.trim().trim_end_matches('/');
        if !t.is_empty() {
            return t.to_string();
        }
    }
    if let Some(host) = headers.get(header::HOST).and_then(|v| v.to_str().ok()) {
        let h = host.trim();
        if !h.is_empty() {
            return format!("http://{h}");
        }
    }
    let port = std::env::var("MATEONE_RUNTIME_PORT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "8082".to_string());
    format!("http://127.0.0.1:{port}")
}

fn err_response(err: ArtifactEngineError) -> Response {
    let status = match &err {
        ArtifactEngineError::NotFound(_)
        | ArtifactEngineError::VersionNotFound { .. }
        | ArtifactEngineError::AssetNotFound(_)
        | ArtifactEngineError::ThreadNotFound(_) => StatusCode::NOT_FOUND,
        ArtifactEngineError::Invalid(_) => StatusCode::BAD_REQUEST,
        ArtifactEngineError::Conflict { .. } | ArtifactEngineError::FileConflict { .. } => {
            StatusCode::CONFLICT
        }
        ArtifactEngineError::Forbidden(_) => StatusCode::FORBIDDEN,
        ArtifactEngineError::TooLarge(_) => StatusCode::PAYLOAD_TOO_LARGE,
        ArtifactEngineError::UnsupportedMediaType(_) => StatusCode::UNSUPPORTED_MEDIA_TYPE,
        ArtifactEngineError::QuotaExceeded(_) => StatusCode::CONFLICT,
        ArtifactEngineError::Io(_)
        | ArtifactEngineError::Json(_)
        | ArtifactEngineError::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (status, Json(json!({ "error": err.to_string() }))).into_response()
}

pub fn is_artifact_public_read_path(method: &str, path: &str) -> bool {
    let is_read = method == "GET" || method == "HEAD";
    if is_read
        && (path.starts_with("/a/")
            || path == "/a"
            || path.starts_with("/_blob/")
            || path.starts_with("/s/"))
    {
        return true;
    }
    // Opaque-origin sandbox iframe calls POST /a/<ref>/_api/db using text/plain + pageToken.
    method == "POST" && path.starts_with("/a/") && path.ends_with("/_api/db")
}

pub fn artifacts_routes() -> Router<RuntimeAppState> {
    Router::new()
        // Management API
        .route("/v1/artifacts", get(list_artifacts).post(publish_artifact))
        .route("/v1/artifacts/templates", get(get_templates))
        .route("/v1/artifacts/events", get(artifacts_events_sse))
        .route("/v1/artifacts/from-template", post(create_from_template))
        .route("/v1/artifacts/import", post(import_artifact_bundle))
        .route(
            "/v1/artifacts/share-config",
            get(get_share_config).put(put_share_config),
        )
        .route("/v1/artifacts/blender/status", get(blender_status))
        .route("/v1/artifacts/blender/compile", post(blender_compile))
        .route(
            "/v1/artifacts/{id}",
            get(get_artifact)
                .patch(patch_artifact)
                .delete(delete_artifact),
        )
        .route("/v1/artifacts/{id}/duplicate", post(duplicate_artifact))
        .route("/v1/artifacts/{id}/rollback", post(rollback_artifact))
        .route("/v1/artifacts/{id}/diff", get(diff_artifact_versions))
        .route("/v1/artifacts/{id}/source", get(get_artifact_source))
        .route("/v1/artifacts/{id}/files/{*path}", get(get_artifact_file))
        .route("/v1/artifacts/{id}/audit", post(audit_artifact))
        .route("/v1/artifacts/{id}/export/html", get(export_html))
        .route("/v1/artifacts/{id}/export/zip", get(export_zip))
        .route("/v1/artifacts/{id}/clear", post(clear_artifact_storage))
        .route("/v1/artifacts/{id}/db", post(artifact_db_admin))
        .route(
            "/v1/artifacts/{id}/assets",
            get(list_assets).post(upload_asset_multipart_or_json),
        )
        .route(
            "/v1/artifacts/{id}/assets/{asset_id}",
            delete(delete_asset),
        )
        .route(
            "/v1/artifacts/{id}/comments",
            get(list_comments).post(create_comment),
        )
        .route(
            "/v1/artifacts/{id}/comments/{thread_id}/reply",
            post(reply_comment),
        )
        .route(
            "/v1/artifacts/{id}/comments/{thread_id}",
            patch(patch_comment_thread).delete(delete_comment_thread),
        )
        .route(
            "/v1/artifacts/{id}/share",
            get(get_share).post(create_share).delete(delete_share),
        )
        // Sandboxed preview serving (opaque origin, strict CSP)
        .route("/a/{ref}", get(redirect_artifact_slash))
        .route("/a/{ref}/", get(serve_artifact_root))
        .route("/a/{ref}/_api/db", post(serve_artifact_db_rpc))
        .route("/a/{ref}/{*path}", get(serve_artifact_subpath))
        // Global blob asset serving (GLB / BLEND / PNG / sanitized SVG)
        .route("/_blob/{asset_id}", get(serve_blob_asset))
        // Read-only shared links & bundle export (safe for LAN/Remote Gateway proxying)
        .route("/s/{token}", get(redirect_share_slash))
        .route("/s/{token}/", get(serve_share_root))
        .route("/s/{token}/bundle.json", get(serve_share_bundle))
        .route("/s/{token}/{*path}", get(serve_share_subpath))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListQuery {
    #[serde(default)]
    q: Option<String>,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    folder: Option<String>,
    #[serde(default)]
    pinned: Option<bool>,
    #[serde(default)]
    shared: Option<bool>,
    #[serde(default)]
    include_archived: Option<bool>,
    #[serde(default)]
    archived_only: Option<bool>,
    #[serde(default)]
    limit: Option<usize>,
}

async fn list_artifacts(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    Query(q): Query<ListQuery>,
) -> Response {
    let base = runtime_base_url(&headers);
    let filter = ArtifactListFilter {
        query: q.q,
        kind: q.kind,
        folder: q.folder,
        pinned_only: q.pinned.unwrap_or(false),
        shared_only: q.shared.unwrap_or(false),
        include_archived: q.include_archived.unwrap_or(false),
        archived_only: q.archived_only.unwrap_or(false),
        limit: q.limit,
    };
    let blender = probe_blender_status().await;
    match state.artifacts.store.list(&filter, &base) {
        Ok(items) => Json(json!({
            "items": items,
            "blender": blender,
            "mcpReady": true,
            "shareConfig": state.artifacts.store.get_share_config(),
        }))
        .into_response(),
        Err(e) => err_response(e),
    }
}

async fn get_templates() -> Response {
    Json(json!({
        "templates": artifact_templates(),
        "presets3d": list_scene3d_presets(),
    }))
    .into_response()
}

async fn blender_status() -> Response {
    Json(probe_blender_status().await).into_response()
}

async fn blender_compile(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    Json(req): Json<BlenderCompileRequest>,
) -> Response {
    let base = runtime_base_url(&headers);
    match compile_blender_scene(&state.artifacts.store, req, &base).await {
        Ok(res) => {
            state.artifacts.emit(
                "blender_compiled",
                Some(res.publish.meta.id.clone()),
                Some(res.publish.version.version),
            );
            Json(res).into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn publish_artifact(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    Json(req): Json<PublishRequest>,
) -> Response {
    let base = runtime_base_url(&headers);
    match state.artifacts.store.publish(req, &base) {
        Ok(res) => {
            state.artifacts.emit(
                "published",
                Some(res.meta.id.clone()),
                Some(res.version.version),
            );
            Json(res).into_response()
        }
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FromTemplateRequest {
    template_id: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    folder: Option<String>,
}

async fn create_from_template(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    Json(req): Json<FromTemplateRequest>,
) -> Response {
    let base = runtime_base_url(&headers);
    let title = req.title.unwrap_or_default();
    let Some((tpl, html, files)) = render_template_files(&req.template_id, &title) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("template not found: {}", req.template_id) })),
        )
            .into_response();
    };
    let final_title = if title.trim().is_empty() {
        tpl.name.clone()
    } else {
        title.trim().to_string()
    };
    match state.artifacts.store.publish(
        PublishRequest {
            html: Some(html),
            files,
            title: Some(final_title),
            description: Some(tpl.description),
            kind: Some(tpl.kind),
            icon: Some(tpl.icon),
            label: Some(format!("Created from {} template", tpl.id)),
            agent: Some("template".into()),
            folder: req.folder,
            capabilities: Some(tpl.capabilities),
            ..Default::default()
        },
        &base,
    ) {
        Ok(res) => {
            state.artifacts.emit(
                "created",
                Some(res.meta.id.clone()),
                Some(res.version.version),
            );
            Json(res).into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn get_artifact(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let base = runtime_base_url(&headers);
    match state.artifacts.store.get_summary(&id, &base) {
        Ok(summary) => {
            let assets = state.artifacts.store.assets.list(&id).unwrap_or_default();
            let audit = state.artifacts.store.audit(&id, None).ok();
            let comments = state
                .artifacts
                .store
                .comments
                .list(&id, summary.meta.latest_version_num())
                .unwrap_or_default();
            Json(json!({
                "summary": summary,
                "assets": assets,
                "audit": audit,
                "comments": comments,
            }))
            .into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn patch_artifact(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(patch): Json<ArtifactMetaPatch>,
) -> Response {
    match state.artifacts.store.update_meta(&id, patch) {
        Ok(meta) => {
            state.artifacts.emit("updated", Some(meta.id.clone()), None);
            Json(meta).into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn delete_artifact(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.artifacts.store.delete(&id) {
        Ok(deleted) => {
            if deleted {
                state.artifacts.emit("deleted", Some(id), None);
            }
            Json(json!({ "deleted": deleted })).into_response()
        }
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DuplicateRequest {
    #[serde(default)]
    title: Option<String>,
}

async fn duplicate_artifact(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    body: Option<Json<DuplicateRequest>>,
) -> Response {
    let base = runtime_base_url(&headers);
    let title = body.and_then(|b| b.0.title);
    match state.artifacts.store.duplicate(&id, title, &base) {
        Ok(res) => {
            state.artifacts.emit(
                "created",
                Some(res.meta.id.clone()),
                Some(res.version.version),
            );
            Json(res).into_response()
        }
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RollbackRequest {
    version: u32,
}

async fn rollback_artifact(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<RollbackRequest>,
) -> Response {
    let base = runtime_base_url(&headers);
    match state.artifacts.store.rollback(&id, req.version, &base) {
        Ok(res) => {
            state.artifacts.emit(
                "published",
                Some(res.meta.id.clone()),
                Some(res.version.version),
            );
            Json(res).into_response()
        }
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct DiffQuery {
    from: u32,
    to: u32,
}

async fn diff_artifact_versions(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<DiffQuery>,
) -> Response {
    match state.artifacts.store.diff_versions(&id, q.from, q.to) {
        Ok(rep) => Json(rep).into_response(),
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct VersionQuery {
    #[serde(default)]
    version: Option<u32>,
}

async fn get_artifact_source(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<VersionQuery>,
) -> Response {
    match state.artifacts.store.read_all_text_files(&id, q.version) {
        Ok(files) => Json(json!({ "files": files })).into_response(),
        Err(e) => err_response(e),
    }
}

async fn get_artifact_file(
    State(state): State<RuntimeAppState>,
    AxumPath((id, path)): AxumPath<(String, String)>,
    Query(q): Query<VersionQuery>,
) -> Response {
    match state.artifacts.store.read_file(&id, q.version, &path) {
        Ok((bytes, ct)) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, ct),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
            ],
            bytes,
        )
            .into_response(),
        Err(e) => err_response(e),
    }
}

async fn audit_artifact(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<VersionQuery>,
) -> Response {
    match state.artifacts.store.audit(&id, q.version) {
        Ok(rep) => Json(rep).into_response(),
        Err(e) => err_response(e),
    }
}

async fn export_html(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<VersionQuery>,
) -> Response {
    match state.artifacts.store.export_standalone_html(&id, q.version) {
        Ok((title, html)) => {
            let fname = safe_download_filename(&title, "html");
            (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, "text/html; charset=utf-8".to_string()),
                    (
                        header::CONTENT_DISPOSITION,
                        format!("attachment; filename=\"{fname}\""),
                    ),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
                ],
                html,
            )
                .into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn export_zip(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<VersionQuery>,
) -> Response {
    match state.artifacts.store.export_zip(&id, q.version) {
        Ok((title, zip_bytes)) => {
            let fname = safe_download_filename(&title, "zip");
            (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, "application/zip".to_string()),
                    (
                        header::CONTENT_DISPOSITION,
                        format!("attachment; filename=\"{fname}\""),
                    ),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
                ],
                zip_bytes,
            )
                .into_response()
        }
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct ClearRequest {
    what: String,
}

async fn clear_artifact_storage(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<ClearRequest>,
) -> Response {
    let res = match req.what.as_str() {
        "db" => state.artifacts.store.db.clear(&id),
        "assets" => state.artifacts.store.assets.clear(&id),
        other => Err(ArtifactEngineError::Invalid(format!(
            "unknown clear target: {other}"
        ))),
    };
    match res {
        Ok(()) => {
            let stats = state
                .artifacts
                .store
                .get(&id)
                .map(|m| state.artifacts.store.compute_stats(&m))
                .ok();
            Json(json!({ "cleared": req.what, "stats": stats })).into_response()
        }
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DbAdminRequest {
    op: String,
    #[serde(default)]
    key: Option<String>,
    #[serde(default)]
    prefix: Option<String>,
    #[serde(default)]
    value: Option<Value>,
    #[serde(default)]
    patch: Option<Value>,
    #[serde(default)]
    if_version: Option<u64>,
    #[serde(default)]
    limit: Option<usize>,
    #[serde(default)]
    cursor: Option<String>,
}

async fn artifact_db_admin(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<DbAdminRequest>,
) -> Response {
    dispatch_db_op(&state.artifacts.store, &id, req)
}

fn dispatch_db_op(store: &ArtifactStore, id: &str, req: DbAdminRequest) -> Response {
    match req.op.as_str() {
        "get" => {
            let key = req.key.unwrap_or_default();
            match store.db.get(id, &key) {
                Ok(doc) => Json(json!({ "doc": doc })).into_response(),
                Err(e) => err_response(e),
            }
        }
        "list" => match store.db.list(id, req.prefix.as_deref()) {
            Ok(keys) => Json(json!({ "keys": keys })).into_response(),
            Err(e) => err_response(e),
        },
        "query" => {
            let qr = DbQueryRequest {
                prefix: req.prefix,
                limit: req.limit,
                cursor: req.cursor,
            };
            match store.db.query(id, &qr) {
                Ok(res) => Json(res).into_response(),
                Err(e) => err_response(e),
            }
        }
        "set" => {
            let key = req.key.unwrap_or_default();
            let val = req.value.unwrap_or(Value::Null);
            match store.db.set(id, &key, val, req.if_version) {
                Ok(res) => Json(res).into_response(),
                Err(e) => err_response(e),
            }
        }
        "update" => {
            let key = req.key.unwrap_or_default();
            let patch = req.patch.unwrap_or_else(|| json!({}));
            match store.db.update(id, &key, patch, req.if_version) {
                Ok(res) => Json(res).into_response(),
                Err(e) => err_response(e),
            }
        }
        "delete" => {
            let key = req.key.unwrap_or_default();
            match store.db.delete(id, &key, req.if_version) {
                Ok(res) => Json(res).into_response(),
                Err(e) => err_response(e),
            }
        }
        "dump" => match store.db.dump_all(id) {
            Ok(val) => Json(val).into_response(),
            Err(e) => err_response(e),
        },
        other => err_response(ArtifactEngineError::Invalid(format!(
            "unsupported db op: {other}"
        ))),
    }
}

async fn list_assets(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.artifacts.store.assets.list(&id) {
        Ok(items) => Json(json!({ "assets": items })).into_response(),
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssetUploadJson {
    filename: String,
    #[serde(default)]
    content_type: Option<String>,
    data_base64: String,
}

async fn upload_asset_multipart_or_json(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<AssetUploadJson>,
) -> Response {
    use base64::Engine;
    let bytes = match base64::engine::general_purpose::STANDARD.decode(req.data_base64.trim()) {
        Ok(b) => b,
        Err(e) => {
            return err_response(ArtifactEngineError::Invalid(format!(
                "invalid base64 asset data: {e}"
            )))
        }
    };
    match state.artifacts.store.assets.upload(
        &id,
        AssetUploadInput {
            filename: req.filename,
            content_type: req.content_type,
            bytes,
        },
    ) {
        Ok(rec) => {
            state.artifacts.emit("asset_uploaded", Some(id), None);
            Json(rec).into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn delete_asset(
    State(state): State<RuntimeAppState>,
    AxumPath((id, asset_id)): AxumPath<(String, String)>,
) -> Response {
    match state.artifacts.store.assets.delete(&id, &asset_id) {
        Ok(deleted) => Json(json!({ "deleted": deleted })).into_response(),
        Err(e) => err_response(e),
    }
}

async fn list_comments(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Query(q): Query<VersionQuery>,
) -> Response {
    let ver = q
        .version
        .unwrap_or_else(|| {
            state
                .artifacts
                .store
                .get(&id)
                .map(|m| m.latest_version_num())
                .unwrap_or(0)
        });
    match state.artifacts.store.comments.list(&id, ver) {
        Ok(threads) => Json(json!({ "threads": threads, "viewedVersion": ver })).into_response(),
        Err(e) => err_response(e),
    }
}

async fn create_comment(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<CreateCommentRequest>,
) -> Response {
    match state.artifacts.store.comments.create(&id, req) {
        Ok(thread) => {
            state.artifacts.emit("comment_created", Some(id), Some(thread.version));
            Json(thread).into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn reply_comment(
    State(state): State<RuntimeAppState>,
    AxumPath((id, thread_id)): AxumPath<(String, String)>,
    Json(req): Json<ReplyCommentRequest>,
) -> Response {
    match state.artifacts.store.comments.reply(&id, &thread_id, req) {
        Ok(thread) => {
            state.artifacts.emit("comment_replied", Some(id), thread.resolved_in_version);
            Json(thread).into_response()
        }
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
struct PatchThreadReq {
    resolved: bool,
}

async fn patch_comment_thread(
    State(state): State<RuntimeAppState>,
    AxumPath((id, thread_id)): AxumPath<(String, String)>,
    Json(req): Json<PatchThreadReq>,
) -> Response {
    match state
        .artifacts
        .store
        .comments
        .set_resolved(&id, &thread_id, req.resolved)
    {
        Ok(thread) => {
            state.artifacts.emit("comment_updated", Some(id), None);
            Json(thread).into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn delete_comment_thread(
    State(state): State<RuntimeAppState>,
    AxumPath((id, thread_id)): AxumPath<(String, String)>,
) -> Response {
    match state
        .artifacts
        .store
        .comments
        .delete_thread(&id, &thread_id)
    {
        Ok(deleted) => {
            if deleted {
                state.artifacts.emit("comment_deleted", Some(id), None);
            }
            Json(json!({ "deleted": deleted })).into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn get_share(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.artifacts.store.get_share(&id) {
        Ok(Some(rec)) => {
            let base = share_base_url(&state, &headers);
            let share_url = format!("{base}/s/{}/", rec.token);
            let bundle_url = format!("{base}/s/{}/bundle.json", rec.token);
            Json(json!({
                "share": rec,
                "shareUrl": share_url,
                "bundleUrl": bundle_url,
            }))
            .into_response()
        }
        Ok(None) => Json(json!({ "share": null })).into_response(),
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateShareReq {
    #[serde(default)]
    allow_comments: bool,
}

async fn create_share(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<String>,
    body: Option<Json<CreateShareReq>>,
) -> Response {
    let allow_comments = body.map(|b| b.0.allow_comments).unwrap_or(false);
    match state
        .artifacts
        .store
        .create_or_update_share(&id, allow_comments, None)
    {
        Ok(rec) => {
            let base = share_base_url(&state, &headers);
            let share_url = format!("{base}/s/{}/", rec.token);
            let bundle_url = format!("{base}/s/{}/bundle.json", rec.token);
            state
                .artifacts
                .emit("shared", Some(id), Some(rec.version));
            Json(json!({
                "share": rec,
                "shareUrl": share_url,
                "bundleUrl": bundle_url,
            }))
            .into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn delete_share(
    State(state): State<RuntimeAppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    match state.artifacts.store.remove_share(&id) {
        Ok(removed) => {
            if removed {
                state.artifacts.emit("unshared", Some(id), None);
            }
            Json(json!({ "unshared": removed })).into_response()
        }
        Err(e) => err_response(e),
    }
}

fn share_base_url(state: &RuntimeAppState, headers: &HeaderMap) -> String {
    let cfg = state.artifacts.store.get_share_config();
    if let Some(pub_url) = cfg.public_base_url {
        return pub_url;
    }
    runtime_base_url(headers)
}

async fn get_share_config(State(state): State<RuntimeAppState>) -> Response {
    Json(state.artifacts.store.get_share_config()).into_response()
}

async fn put_share_config(
    State(state): State<RuntimeAppState>,
    Json(cfg): Json<ShareConfig>,
) -> Response {
    match state.artifacts.store.set_share_config(cfg) {
        Ok(saved) => Json(saved).into_response(),
        Err(e) => err_response(e),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportArtifactRequest {
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    bundle: Option<ShareBundle>,
}

async fn import_artifact_bundle(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    Json(req): Json<ImportArtifactRequest>,
) -> Response {
    let base = runtime_base_url(&headers);
    let bundle = if let Some(b) = req.bundle {
        b
    } else if let Some(raw_url) = req.url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        // Resolve share URL to bundle.json
        let trimmed = raw_url.split('#').next().unwrap_or(raw_url).trim_end_matches('/');
        if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
            return err_response(ArtifactEngineError::Invalid(
                "share URL must start with http:// or https://".into(),
            ));
        }
        let bundle_url = if trimmed.ends_with("/bundle.json") {
            trimmed.to_string()
        } else {
            format!("{trimmed}/bundle.json")
        };
        let resp = match state.http.get(&bundle_url).send().await {
            Ok(r) => r,
            Err(e) => {
                return err_response(ArtifactEngineError::Internal(format!(
                    "failed to fetch share bundle: {e}"
                )))
            }
        };
        if !resp.status().is_success() {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": format!("share server returned HTTP {}", resp.status()) })),
            )
                .into_response();
        }
        match resp.json::<ShareBundle>().await {
            Ok(b) => b,
            Err(e) => {
                return err_response(ArtifactEngineError::Invalid(format!(
                    "invalid share bundle JSON: {e}"
                )))
            }
        }
    } else {
        return err_response(ArtifactEngineError::Invalid(
            "provide either url or bundle".into(),
        ));
    };

    match state.artifacts.store.import_share_bundle(bundle, &base) {
        Ok(res) => {
            state.artifacts.emit(
                "imported",
                Some(res.meta.id.clone()),
                Some(res.version.version),
            );
            Json(res).into_response()
        }
        Err(e) => err_response(e),
    }
}

async fn artifacts_events_sse(
    State(state): State<RuntimeAppState>,
) -> Sse<impl futures::Stream<Item = Result<Event, Infallible>>> {
    let rx = state.artifacts.subscribe();
    let s = stream::unfold(rx, |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(ev) => {
                    let data = serde_json::to_string(&ev).unwrap_or_else(|_| "{}".into());
                    return Some((Ok(Event::default().event("artifact").data(data)), rx));
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });
    Sse::new(s).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(20))
            .text("ping"),
    )
}

// --- Sandboxed Page Serving (`/a/{ref}/...`) ---

fn parse_artifact_ref(ref_str: &str) -> Option<(String, Option<u32>)> {
    if let Some((id, ver)) = ref_str.split_once('@') {
        if !is_valid_id(id) {
            return None;
        }
        let n = ver.parse::<u32>().ok()?;
        if n == 0 {
            return None;
        }
        Some((id.to_string(), Some(n)))
    } else if is_valid_id(ref_str) {
        Some((ref_str.to_string(), None))
    } else {
        None
    }
}

fn sandbox_headers(ct: &str, immutable: bool) -> HeaderMap {
    let mut h = HeaderMap::new();
    if let Ok(v) = HeaderValue::from_str(ct) {
        h.insert(header::CONTENT_TYPE, v);
    }
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(ARTIFACT_SANDBOX_CSP),
    );
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(if immutable {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        }),
    );
    h
}

async fn redirect_artifact_slash(AxumPath(ref_str): AxumPath<String>) -> Response {
    if parse_artifact_ref(&ref_str).is_none() {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    }
    Redirect::temporary(&format!("/a/{ref_str}/")).into_response()
}

async fn serve_artifact_root(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath(ref_str): AxumPath<String>,
) -> Response {
    serve_artifact_internal(&state, &headers, &ref_str, "index.html", false).await
}

async fn serve_artifact_subpath(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath((ref_str, path)): AxumPath<(String, String)>,
) -> Response {
    serve_artifact_internal(&state, &headers, &ref_str, &path, false).await
}

async fn serve_artifact_internal(
    state: &RuntimeAppState,
    headers: &HeaderMap,
    ref_str: &str,
    rel_path: &str,
    read_only: bool,
) -> Response {
    let Some((id, pinned_ver)) = parse_artifact_ref(ref_str) else {
        return (StatusCode::NOT_FOUND, "invalid artifact ref").into_response();
    };
    let Ok(meta) = state.artifacts.store.get(&id) else {
        return (StatusCode::NOT_FOUND, "artifact not found").into_response();
    };
    let ver_num = pinned_ver.unwrap_or_else(|| meta.latest_version_num());
    let Some(ver) = meta.version(ver_num) else {
        return (StatusCode::NOT_FOUND, "version not found").into_response();
    };
    let Ok((bytes, ct)) = state.artifacts.store.read_file(&id, Some(ver_num), rel_path) else {
        return (StatusCode::NOT_FOUND, "file not found").into_response();
    };

    let immutable = pinned_ver.is_some();
    let is_html = ct.to_ascii_lowercase().starts_with("text/html");
    let fetch_mode = headers
        .get("sec-fetch-mode")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let is_nav = fetch_mode.is_empty() || fetch_mode == "navigate" || fetch_mode == "nested-navigate";

    if is_html && rel_path == "index.html" && is_nav {
        let raw_html = String::from_utf8_lossy(&bytes);
        let cfg = RuntimeInjectConfig {
            artifact_id: id.clone(),
            version: ver_num,
            api_base: format!("/a/{ref_str}"),
            page_token: if read_only {
                None
            } else {
                Some(state.artifacts.store.page_token(&id))
            },
            capabilities: ver.capabilities.keys(),
            read_only,
        };
        let injected = inject_runtime_bridge(&raw_html, &cfg);
        let mut h = sandbox_headers("text/html; charset=utf-8", immutable);
        h.insert(header::VARY, HeaderValue::from_static("Sec-Fetch-Mode"));
        return (StatusCode::OK, h, injected).into_response();
    }

    (StatusCode::OK, sandbox_headers(&ct, immutable), bytes).into_response()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageDbRpc {
    op: String,
    #[serde(default)]
    token: String,
    #[serde(default)]
    key: Option<String>,
    #[serde(default)]
    prefix: Option<String>,
    #[serde(default)]
    value: Option<Value>,
    #[serde(default)]
    patch: Option<Value>,
    #[serde(default)]
    if_version: Option<u64>,
    #[serde(default)]
    limit: Option<usize>,
    #[serde(default)]
    cursor: Option<String>,
}

async fn serve_artifact_db_rpc(
    State(state): State<RuntimeAppState>,
    AxumPath(ref_str): AxumPath<String>,
    body: Bytes,
) -> Response {
    let Some((id, pinned_ver)) = parse_artifact_ref(&ref_str) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "invalid artifact" }))).into_response();
    };
    let req: PageDbRpc = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("invalid json: {e}") })),
            )
                .into_response()
        }
    };
    let expected = state.artifacts.store.page_token(&id);
    if !constant_time_eq(&req.token, &expected) {
        return (
            StatusCode::FORBIDDEN,
            [(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")],
            Json(json!({ "code": "not_granted", "error": "invalid page token" })),
        )
            .into_response();
    }
    let Ok(meta) = state.artifacts.store.get(&id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "artifact not found" }))).into_response();
    };
    let ver_num = pinned_ver.unwrap_or_else(|| meta.latest_version_num());
    let has_db = meta
        .version(ver_num)
        .map(|v| v.capabilities.has("db"))
        .unwrap_or(false);
    if !has_db {
        return (
            StatusCode::FORBIDDEN,
            [(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")],
            Json(json!({ "code": "not_granted", "error": "db capability not declared" })),
        )
            .into_response();
    }

    let mut resp = dispatch_db_op(
        &state.artifacts.store,
        &id,
        DbAdminRequest {
            op: req.op,
            key: req.key,
            prefix: req.prefix,
            value: req.value,
            patch: req.patch,
            if_version: req.if_version,
            limit: req.limit,
            cursor: req.cursor,
        },
    );
    resp.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    resp
}

async fn serve_blob_asset(
    State(state): State<RuntimeAppState>,
    AxumPath(asset_id): AxumPath<String>,
) -> Response {
    if !is_valid_token(&asset_id) {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    }
    let Ok((_aid, ct, path)) = state.artifacts.store.assets.resolve_blob(&asset_id) else {
        return (StatusCode::NOT_FOUND, "asset not found").into_response();
    };
    let Ok(bytes) = tokio::fs::read(&path).await else {
        return (StatusCode::NOT_FOUND, "asset missing").into_response();
    };
    let mut h = sandbox_headers(&ct, true);
    // SVG / documents opened directly must stay completely inert.
    if ct == "image/svg+xml" {
        h.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("sandbox; default-src 'none'"),
        );
    }
    (StatusCode::OK, h, bytes).into_response()
}

// --- Read-only Share Serving (`/s/{token}/...`) ---

async fn redirect_share_slash(AxumPath(token): AxumPath<String>) -> Response {
    if !is_valid_token(&token) {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    }
    Redirect::temporary(&format!("/s/{token}/")).into_response()
}

async fn serve_share_root(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath(token): AxumPath<String>,
) -> Response {
    let Ok(rec) = state.artifacts.store.resolve_share_token(&token) else {
        return (StatusCode::NOT_FOUND, "shared artifact not found").into_response();
    };
    let ref_str = format!("{}@{}", rec.artifact_id, rec.version);
    serve_artifact_internal(&state, &headers, &ref_str, "index.html", true).await
}

async fn serve_share_subpath(
    State(state): State<RuntimeAppState>,
    headers: HeaderMap,
    AxumPath((token, path)): AxumPath<(String, String)>,
) -> Response {
    let Ok(rec) = state.artifacts.store.resolve_share_token(&token) else {
        return (StatusCode::NOT_FOUND, "shared artifact not found").into_response();
    };
    let ref_str = format!("{}@{}", rec.artifact_id, rec.version);
    serve_artifact_internal(&state, &headers, &ref_str, &path, true).await
}

async fn serve_share_bundle(
    State(state): State<RuntimeAppState>,
    AxumPath(token): AxumPath<String>,
) -> Response {
    let Ok(rec) = state.artifacts.store.resolve_share_token(&token) else {
        return (StatusCode::NOT_FOUND, "shared artifact not found").into_response();
    };
    match state
        .artifacts
        .store
        .export_share_bundle(&rec.artifact_id, Some(rec.version))
    {
        Ok(bundle) => (
            StatusCode::OK,
            [(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")],
            Json(bundle),
        )
            .into_response(),
        Err(e) => err_response(e),
    }
}

fn safe_download_filename(title: &str, ext: &str) -> String {
    let cleaned = sanitize_display_text(title, 80);
    let slug: String = cleaned
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = slug.trim_matches('-');
    let stem = if trimmed.is_empty() { "artifact" } else { trimmed };
    format!("{stem}.{ext}")
}

#[allow(dead_code)]
fn _keep_types_used(_: (ArtifactKind, BTreeMap<String, FileInput>)) {}
