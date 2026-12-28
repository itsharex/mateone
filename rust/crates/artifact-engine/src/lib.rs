pub mod assets;
pub mod audit;
pub mod blender;
pub mod bundle;
pub mod comments;
pub mod db;
pub mod runtime_bridge;
pub mod scene3d;
pub mod security;
pub mod store;
pub mod templates;
pub mod types;

use thiserror::Error;

pub const MAX_PAGE_BYTES: u64 = 16 * 1024 * 1024;
pub const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
pub const MAX_VERSION_BYTES: u64 = 1024 * 1024 * 1024;
pub const MAX_FILES_PER_VERSION: usize = 256;
pub const MAX_STANDARD_ASSET_BYTES: u64 = 20 * 1024 * 1024;
pub const MAX_MODEL_ASSET_BYTES: u64 = 128 * 1024 * 1024;
pub const MAX_ARTIFACT_ASSETS_BYTES: u64 = 1024 * 1024 * 1024;
pub const MAX_ASSETS_PER_ARTIFACT: usize = 1000;
pub const MAX_DB_TOTAL_BYTES: u64 = 16 * 1024 * 1024;
pub const MAX_COMMENT_CHARS: usize = 4000;

#[derive(Debug, Error)]
pub enum ArtifactEngineError {
    #[error("artifact not found: {0}")]
    NotFound(String),
    #[error("version not found: {id} v{version}")]
    VersionNotFound { id: String, version: u32 },
    #[error("asset not found: {0}")]
    AssetNotFound(String),
    #[error("comment thread not found: {0}")]
    ThreadNotFound(String),
    #[error("invalid input: {0}")]
    Invalid(String),
    #[error("version conflict: expected v{expected}, latest is v{actual}")]
    Conflict { expected: u32, actual: u32 },
    #[error("file precondition failed for {path}: expected {expected:?}, actual {actual:?}")]
    FileConflict {
        path: String,
        expected: Option<String>,
        actual: Option<String>,
    },
    #[error("forbidden: {0}")]
    Forbidden(String),
    #[error("payload too large: {0}")]
    TooLarge(String),
    #[error("unsupported media type: {0}")]
    UnsupportedMediaType(String),
    #[error("quota exceeded: {0}")]
    QuotaExceeded(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("internal error: {0}")]
    Internal(String),
}

pub type Result<T> = std::result::Result<T, ArtifactEngineError>;

pub use assets::{ArtifactAssetsStore, AssetRecord, AssetUploadInput};
pub use audit::{verify_html_and_files, AuditCheck, AuditIssue, AuditReport, AuditSeverity};
pub use blender::{
    compile_blender_scene, detect_blender_binary, probe_blender_status, validate_blender_script,
    BlenderCompileRequest, BlenderCompileResult, BlenderStatus,
};
pub use bundle::{build_standalone_html, build_zip_archive};
pub use comments::{
    ArtifactCommentsStore, CommentThreadView, CreateCommentRequest, ReplyCommentRequest,
};
pub use db::{ArtifactDbStore, DbBatchOp, DbQueryRequest, DbQueryResponse, DbWriteResult};
pub use runtime_bridge::{inject_runtime_bridge, RuntimeInjectConfig};
pub use scene3d::{
    list_scene3d_presets, preset_blender_script, preset_info, CameraBookmark, Scene3dManifest,
    Scene3dPresetInfo, SceneBoundingBox, SceneObjectInfo,
};
pub use store::{ArtifactListFilter, ArtifactStore, PublishResult};
pub use templates::{artifact_templates, find_template, render_template_files, ArtifactTemplate};
pub use types::*;
