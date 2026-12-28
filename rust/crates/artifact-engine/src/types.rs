use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ArtifactKind {
    #[default]
    Web,
    React,
    Docs,
    Slides,
    Motion,
    Design,
    Sheets,
    Data,
    Whiteboard,
    Scene3d,
    Blender,
}

impl ArtifactKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Web => "web",
            Self::React => "react",
            Self::Docs => "docs",
            Self::Slides => "slides",
            Self::Motion => "motion",
            Self::Design => "design",
            Self::Sheets => "sheets",
            Self::Data => "data",
            Self::Whiteboard => "whiteboard",
            Self::Scene3d => "scene3d",
            Self::Blender => "blender",
        }
    }

    pub fn parse_loose(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "react" | "jsx" | "tsx" => Self::React,
            "docs" | "doc" | "document" | "markdown" => Self::Docs,
            "slides" | "slide" | "deck" | "presentation" => Self::Slides,
            "motion" | "animation" | "timeline" => Self::Motion,
            "design" | "canvas" | "ui" | "figma" => Self::Design,
            "sheets" | "sheet" | "spreadsheet" | "table" => Self::Sheets,
            "data" | "dashboard" | "chart" | "analytics" => Self::Data,
            "whiteboard" | "board" | "diagram" | "mermaid" => Self::Whiteboard,
            "scene3d" | "3d" | "webgl" | "three" | "threejs" => Self::Scene3d,
            "blender" | "bpy" | "glb" => Self::Blender,
            _ => Self::Web,
        }
    }

    pub fn is_3d(&self) -> bool {
        matches!(self, Self::Scene3d | Self::Blender)
    }
}

/// Capabilities declared by an artifact version.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ArtifactCapabilities(pub BTreeMap<String, Value>);

impl ArtifactCapabilities {
    pub fn has(&self, key: &str) -> bool {
        self.0.contains_key(key)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn keys(&self) -> Vec<String> {
        self.0.keys().cloned().collect()
    }
}

/// Allowed capabilities when an artifact is shared publicly or imported externally.
pub const SHARED_CAPS_ALLOWLIST: &[&str] = &[
    "db",
    "user",
    "room",
    "downloads",
    "comments",
    "assets",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactFileEntry {
    pub path: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub content_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactVersion {
    pub version: u32,
    pub created_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub agent: String,
    #[serde(default)]
    pub files: Vec<ArtifactFileEntry>,
    pub total_bytes: u64,
    #[serde(default)]
    pub capabilities: ArtifactCapabilities,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restored_from: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactMeta {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub kind: ArtifactKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    #[serde(default)]
    pub versions: Vec<ArtifactVersion>,
}

impl ArtifactMeta {
    pub fn latest(&self) -> Option<&ArtifactVersion> {
        self.versions.last()
    }

    pub fn version(&self, n: u32) -> Option<&ArtifactVersion> {
        self.versions.iter().find(|v| v.version == n)
    }

    pub fn latest_version_num(&self) -> u32 {
        self.versions.last().map(|v| v.version).unwrap_or(0)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactStats {
    pub version_count: usize,
    pub total_version_bytes: u64,
    pub db_docs: usize,
    pub db_bytes: u64,
    pub asset_files: usize,
    pub asset_bytes: u64,
    pub open_comments: usize,
    pub total_comments: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactSummary {
    pub meta: ArtifactMeta,
    pub stats: ArtifactStats,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share: Option<ShareRecord>,
    pub page_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactMetaPatch {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub kind: Option<ArtifactKind>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub pinned: Option<bool>,
    #[serde(default)]
    pub archived: Option<bool>,
    /// `Some("")` clears folder; `Some("foo")` sets folder; `None` leaves unchanged.
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "camelCase")]
pub enum FileInput {
    Text {
        content: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        content_type: Option<String>,
    },
    Base64 {
        data: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        content_type: Option<String>,
    },
    LocalPath {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        content_type: Option<String>,
    },
    Delete,
    CrossArtifact {
        artifact_id: String,
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        version: Option<u32>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchReplaceEdit {
    #[serde(default = "default_index_html")]
    pub path: String,
    pub old_text: String,
    pub new_text: String,
    #[serde(default)]
    pub replace_all: bool,
}

fn default_index_html() -> String {
    "index.html".to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishRequest {
    /// If `Some`, creates a new version on this artifact. If `None`, creates a new artifact.
    #[serde(default)]
    pub id: Option<String>,
    /// Optional optimistic concurrency check against latest version number.
    #[serde(default)]
    pub base_version: Option<u32>,
    /// Optional main page HTML (`index.html`). If omitted on update, previous `index.html` is kept.
    #[serde(default)]
    pub html: Option<String>,
    /// Relative supporting files keyed by cleaned relative path.
    #[serde(default)]
    pub files: BTreeMap<String, FileInput>,
    /// Optional surgical search-and-replace edits applied to carried-over text files.
    #[serde(default)]
    pub edits: Vec<SearchReplaceEdit>,
    /// Optional SHA-256 preconditions per file (`Some(sha)` or `None` meaning must not exist).
    #[serde(default)]
    pub if_match: BTreeMap<String, Option<String>>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub kind: Option<ArtifactKind>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub pinned: Option<bool>,
    /// If `None` on update, carries forward prior version's capabilities.
    /// If `Some(empty)`, clears capabilities.
    #[serde(default)]
    pub capabilities: Option<ArtifactCapabilities>,
    #[serde(default)]
    pub restored_from: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    /// `"ctx"`, `"add"`, or `"del"`
    pub kind: String,
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiffEntry {
    pub path: String,
    /// `"added"`, `"removed"`, `"modified"`, or `"binary_changed"`
    pub status: String,
    pub old_bytes: u64,
    pub new_bytes: u64,
    pub lines_added: usize,
    pub lines_removed: usize,
    #[serde(default)]
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionDiffReport {
    pub artifact_id: String,
    pub from_version: u32,
    pub to_version: u32,
    pub files: Vec<FileDiffEntry>,
    pub total_added: usize,
    pub total_removed: usize,
}

/// Anchor attached to a comment thread — supports 2D DOM pins/boxes AND 3D spatial mesh/camera pins.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum CommentAnchor {
    Dom {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        selector: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        quote: Option<String>,
        #[serde(default)]
        x: f64,
        #[serde(default)]
        y: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        w: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        h: Option<f64>,
    },
    Spatial3d {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mesh_name: Option<String>,
        position: [f64; 3],
        #[serde(default)]
        normal: [f64; 3],
        camera_pos: [f64; 3],
        camera_target: [f64; 3],
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactComment {
    pub id: String,
    pub author: String,
    pub author_kind: String,
    pub body: String,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactCommentThread {
    pub id: String,
    pub artifact_id: String,
    /// Version the comment thread was created on.
    pub version: u32,
    /// Optional latest version published by an agent responding to this thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_in_version: Option<u32>,
    pub resolved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<CommentAnchor>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub comments: Vec<ArtifactComment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareRecord {
    pub artifact_id: String,
    pub token: String,
    pub version: u32,
    pub shared_at_ms: i64,
    pub allow_comments: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareBundleFile {
    pub path: String,
    pub content_type: String,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareBundle {
    pub format: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub kind: ArtifactKind,
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub capabilities: ArtifactCapabilities,
    #[serde(default)]
    pub files: Vec<ShareBundleFile>,
    #[serde(default)]
    pub exported_at_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_share_server: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub public_base_url: Option<String>,
    #[serde(default)]
    pub lan_enabled: bool,
}
