use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::security::{is_valid_id, new_short_hex, sanitize_display_text};
use crate::types::{ArtifactComment, ArtifactCommentThread, CommentAnchor};
use crate::{ArtifactEngineError, Result, MAX_COMMENT_CHARS};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCommentRequest {
    pub version: u32,
    pub body: String,
    #[serde(default = "default_author")]
    pub author: String,
    #[serde(default = "default_author_kind")]
    pub author_kind: String,
    #[serde(default)]
    pub anchor: Option<CommentAnchor>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyCommentRequest {
    pub body: String,
    #[serde(default = "default_author")]
    pub author: String,
    #[serde(default = "default_author_kind")]
    pub author_kind: String,
    #[serde(default)]
    pub resolved_in_version: Option<u32>,
}

fn default_author() -> String {
    "You".to_string()
}

fn default_author_kind() -> String {
    "owner".to_string()
}

/// Thread view annotated with version visibility (`here` / `home`) so reviewers clearly
/// distinguish comments on the currently viewed version from comments on older versions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentThreadView {
    #[serde(flatten)]
    pub thread: ArtifactCommentThread,
    pub here: bool,
    pub home_version: u32,
}

pub struct ArtifactCommentsStore {
    root: PathBuf,
    lock: Mutex<()>,
}

impl ArtifactCommentsStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
        }
    }

    fn comments_path(&self, artifact_id: &str) -> Result<PathBuf> {
        if !is_valid_id(artifact_id) {
            return Err(ArtifactEngineError::Invalid(format!(
                "invalid artifact id: {artifact_id}"
            )));
        }
        Ok(self.root.join(artifact_id).join("comments.json"))
    }

    fn read_threads(&self, path: &Path) -> Result<Vec<ArtifactCommentThread>> {
        if !path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(path)?;
        if raw.trim().is_empty() {
            return Ok(Vec::new());
        }
        Ok(serde_json::from_str(&raw)?)
    }

    fn write_threads_atomic(&self, path: &Path, items: &[ArtifactCommentThread]) -> Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension(format!("tmp-{}", new_short_hex(6)));
        fs::write(&tmp, serde_json::to_vec_pretty(items)?)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }

    fn validate_body(raw: &str) -> Result<String> {
        let cleaned = sanitize_display_text(raw, MAX_COMMENT_CHARS);
        let trimmed = cleaned.trim();
        if trimmed.is_empty() {
            return Err(ArtifactEngineError::Invalid(
                "comment body cannot be empty".into(),
            ));
        }
        Ok(trimmed.to_string())
    }

    fn validate_anchor(anchor: Option<CommentAnchor>) -> Result<Option<CommentAnchor>> {
        let Some(a) = anchor else {
            return Ok(None);
        };
        match a {
            CommentAnchor::Dom {
                selector,
                label,
                quote,
                x,
                y,
                w,
                h,
            } => {
                if !x.is_finite() || !y.is_finite() {
                    return Err(ArtifactEngineError::Invalid("invalid DOM anchor coordinates".into()));
                }
                Ok(Some(CommentAnchor::Dom {
                    selector: selector.map(|s| sanitize_display_text(&s, 256)),
                    label: label.map(|s| sanitize_display_text(&s, 120)),
                    quote: quote.map(|s| sanitize_display_text(&s, 512)),
                    x: x.clamp(0.0, 1.0),
                    y: y.clamp(0.0, 1.0),
                    w: w.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0)),
                    h: h.filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 1.0)),
                }))
            }
            CommentAnchor::Spatial3d {
                mesh_name,
                position,
                normal,
                camera_pos,
                camera_target,
                label,
            } => {
                for arr in [&position, &normal, &camera_pos, &camera_target] {
                    if arr.iter().any(|v| !v.is_finite()) {
                        return Err(ArtifactEngineError::Invalid(
                            "invalid non-finite 3D anchor coordinates".into(),
                        ));
                    }
                }
                Ok(Some(CommentAnchor::Spatial3d {
                    mesh_name: mesh_name.map(|s| sanitize_display_text(&s, 160)),
                    position,
                    normal,
                    camera_pos,
                    camera_target,
                    label: label.map(|s| sanitize_display_text(&s, 120)),
                }))
            }
        }
    }

    pub fn counts(&self, artifact_id: &str) -> (usize, usize) {
        let _g = self.lock.lock();
        let Ok(path) = self.comments_path(artifact_id) else {
            return (0, 0);
        };
        let Ok(items) = self.read_threads(&path) else {
            return (0, 0);
        };
        let open = items.iter().filter(|t| !t.resolved).count();
        (open, items.len())
    }

    pub fn list(&self, artifact_id: &str, viewed_version: u32) -> Result<Vec<CommentThreadView>> {
        let _g = self.lock.lock();
        let path = self.comments_path(artifact_id)?;
        let items = self.read_threads(&path)?;
        let views = items
            .into_iter()
            .map(|t| {
                let here = if viewed_version == 0 {
                    true
                } else if t.version == viewed_version {
                    true
                } else {
                    t.resolved_in_version == Some(viewed_version)
                };
                let home_version = t.resolved_in_version.unwrap_or(t.version);
                CommentThreadView {
                    thread: t,
                    here,
                    home_version,
                }
            })
            .collect();
        Ok(views)
    }

    pub fn create(
        &self,
        artifact_id: &str,
        req: CreateCommentRequest,
    ) -> Result<ArtifactCommentThread> {
        let body = Self::validate_body(&req.body)?;
        let author = sanitize_display_text(&req.author, 80);
        let author = if author.trim().is_empty() {
            "You".to_string()
        } else {
            author.trim().to_string()
        };
        let anchor = Self::validate_anchor(req.anchor)?;
        let now = Utc::now().timestamp_millis();

        let thread = ArtifactCommentThread {
            id: format!("cmt_{}", new_short_hex(8)),
            artifact_id: artifact_id.to_string(),
            version: req.version.max(1),
            resolved_in_version: None,
            resolved: false,
            anchor,
            created_at_ms: now,
            updated_at_ms: now,
            comments: vec![ArtifactComment {
                id: format!("msg_{}", new_short_hex(6)),
                author,
                author_kind: sanitize_display_text(&req.author_kind, 32),
                body,
                created_at_ms: now,
            }],
        };

        let _g = self.lock.lock();
        let path = self.comments_path(artifact_id)?;
        let mut items = self.read_threads(&path)?;
        items.push(thread.clone());
        self.write_threads_atomic(&path, &items)?;
        Ok(thread)
    }

    pub fn reply(
        &self,
        artifact_id: &str,
        thread_id: &str,
        req: ReplyCommentRequest,
    ) -> Result<ArtifactCommentThread> {
        let body = Self::validate_body(&req.body)?;
        let author = sanitize_display_text(&req.author, 80);
        let author = if author.trim().is_empty() {
            "You".to_string()
        } else {
            author.trim().to_string()
        };
        let now = Utc::now().timestamp_millis();

        let _g = self.lock.lock();
        let path = self.comments_path(artifact_id)?;
        let mut items = self.read_threads(&path)?;
        let Some(thread) = items.iter_mut().find(|t| t.id == thread_id) else {
            return Err(ArtifactEngineError::ThreadNotFound(thread_id.to_string()));
        };
        thread.comments.push(ArtifactComment {
            id: format!("msg_{}", new_short_hex(6)),
            author,
            author_kind: sanitize_display_text(&req.author_kind, 32),
            body,
            created_at_ms: now,
        });
        if let Some(rv) = req.resolved_in_version {
            thread.resolved_in_version = Some(rv);
        }
        thread.updated_at_ms = now;
        let snapshot = thread.clone();
        self.write_threads_atomic(&path, &items)?;
        Ok(snapshot)
    }

    pub fn set_resolved(
        &self,
        artifact_id: &str,
        thread_id: &str,
        resolved: bool,
    ) -> Result<ArtifactCommentThread> {
        let _g = self.lock.lock();
        let path = self.comments_path(artifact_id)?;
        let mut items = self.read_threads(&path)?;
        let Some(thread) = items.iter_mut().find(|t| t.id == thread_id) else {
            return Err(ArtifactEngineError::ThreadNotFound(thread_id.to_string()));
        };
        thread.resolved = resolved;
        thread.updated_at_ms = Utc::now().timestamp_millis();
        let snapshot = thread.clone();
        self.write_threads_atomic(&path, &items)?;
        Ok(snapshot)
    }

    pub fn delete_thread(&self, artifact_id: &str, thread_id: &str) -> Result<bool> {
        let _g = self.lock.lock();
        let path = self.comments_path(artifact_id)?;
        let mut items = self.read_threads(&path)?;
        let before = items.len();
        items.retain(|t| t.id != thread_id);
        let removed = items.len() < before;
        if removed {
            self.write_threads_atomic(&path, &items)?;
        }
        Ok(removed)
    }
}
