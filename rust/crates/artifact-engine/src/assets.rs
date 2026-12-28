use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::security::{
    is_model_asset, is_valid_id, is_valid_token, new_random_token, new_short_hex,
    sanitize_display_text, sanitize_svg, sha256_hex, validate_asset_upload,
};
use crate::{
    ArtifactEngineError, Result, MAX_ARTIFACT_ASSETS_BYTES, MAX_ASSETS_PER_ARTIFACT,
    MAX_MODEL_ASSET_BYTES, MAX_STANDARD_ASSET_BYTES,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRecord {
    pub id: String,
    pub artifact_id: String,
    pub filename: String,
    pub content_type: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub url: String,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone)]
pub struct AssetUploadInput {
    pub filename: String,
    pub content_type: Option<String>,
    pub bytes: Vec<u8>,
}

pub struct ArtifactAssetsStore {
    root: PathBuf,
    lock: Mutex<()>,
    blob_index: Mutex<HashMap<String, (String, String)>>,
}

impl ArtifactAssetsStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
            blob_index: Mutex::new(HashMap::new()),
        }
    }

    fn manifest_path(&self, artifact_id: &str) -> Result<PathBuf> {
        if !is_valid_id(artifact_id) {
            return Err(ArtifactEngineError::Invalid(format!(
                "invalid artifact id: {artifact_id}"
            )));
        }
        Ok(self.root.join(artifact_id).join("assets.json"))
    }

    fn assets_dir(&self, artifact_id: &str) -> Result<PathBuf> {
        if !is_valid_id(artifact_id) {
            return Err(ArtifactEngineError::Invalid(format!(
                "invalid artifact id: {artifact_id}"
            )));
        }
        Ok(self.root.join(artifact_id).join("assets"))
    }

    fn read_manifest(&self, path: &Path) -> Result<Vec<AssetRecord>> {
        if !path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(path)?;
        if raw.trim().is_empty() {
            return Ok(Vec::new());
        }
        Ok(serde_json::from_str(&raw)?)
    }

    fn write_manifest_atomic(&self, path: &Path, items: &[AssetRecord]) -> Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension(format!("tmp-{}", new_short_hex(6)));
        fs::write(&tmp, serde_json::to_vec_pretty(items)?)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }

    pub fn stats(&self, artifact_id: &str) -> (usize, u64) {
        let _g = self.lock.lock();
        let Ok(path) = self.manifest_path(artifact_id) else {
            return (0, 0);
        };
        let Ok(items) = self.read_manifest(&path) else {
            return (0, 0);
        };
        let total_bytes = items.iter().map(|a| a.size_bytes).sum();
        (items.len(), total_bytes)
    }

    pub fn list(&self, artifact_id: &str) -> Result<Vec<AssetRecord>> {
        let _g = self.lock.lock();
        let path = self.manifest_path(artifact_id)?;
        self.read_manifest(&path)
    }

    pub fn upload(&self, artifact_id: &str, input: AssetUploadInput) -> Result<AssetRecord> {
        let safe_name = sanitize_display_text(
            input
                .filename
                .rsplit(['/', '\\'])
                .next()
                .unwrap_or("asset.bin"),
            160,
        );
        let safe_name = if safe_name.trim().is_empty() {
            "asset.bin".to_string()
        } else {
            safe_name.trim().to_string()
        };

        let mut ct = validate_asset_upload(&safe_name, input.content_type.as_deref(), &input.bytes)?;
        let bytes = if ct == "image/svg+xml" {
            let text = std::str::from_utf8(&input.bytes)
                .map_err(|_| ArtifactEngineError::Invalid("SVG asset must be valid UTF-8".into()))?;
            let sanitized = sanitize_svg(text)?;
            let out = sanitized.into_bytes();
            if out.len() as u64 > 2 * 1024 * 1024 {
                return Err(ArtifactEngineError::TooLarge(
                    "SVG asset exceeds 2 MiB limit".into(),
                ));
            }
            out
        } else {
            input.bytes
        };

        // Infer GLB content type if filename ends in .glb even if client passed octet-stream.
        if ct == "application/octet-stream" && safe_name.to_ascii_lowercase().ends_with(".glb") {
            if bytes.len() >= 4 && &bytes[..4] == b"glTF" {
                ct = "model/gltf-binary".to_string();
            }
        }

        let max_bytes = if is_model_asset(&safe_name, &ct) {
            MAX_MODEL_ASSET_BYTES
        } else {
            MAX_STANDARD_ASSET_BYTES
        };
        let size = bytes.len() as u64;
        if size == 0 {
            return Err(ArtifactEngineError::Invalid("asset cannot be empty".into()));
        }
        if size > max_bytes {
            return Err(ArtifactEngineError::TooLarge(format!(
                "asset exceeds {} bytes limit",
                max_bytes
            )));
        }

        let _g = self.lock.lock();
        let manifest_path = self.manifest_path(artifact_id)?;
        let dir = self.assets_dir(artifact_id)?;
        let mut items = self.read_manifest(&manifest_path)?;
        if items.len() >= MAX_ASSETS_PER_ARTIFACT {
            return Err(ArtifactEngineError::QuotaExceeded(
                "maximum asset count per artifact reached".into(),
            ));
        }
        let used: u64 = items.iter().map(|i| i.size_bytes).sum();
        if used.saturating_add(size) > MAX_ARTIFACT_ASSETS_BYTES {
            return Err(ArtifactEngineError::QuotaExceeded(
                "artifact asset storage quota exceeded".into(),
            ));
        }

        fs::create_dir_all(&dir)?;
        let asset_id = new_random_token();
        let dest = dir.join(&asset_id);
        let tmp = dir.join(format!(".tmp-{asset_id}"));
        fs::write(&tmp, &bytes)?;
        fs::rename(&tmp, &dest)?;

        let record = AssetRecord {
            id: asset_id.clone(),
            artifact_id: artifact_id.to_string(),
            filename: safe_name,
            content_type: ct.clone(),
            size_bytes: size,
            sha256: sha256_hex(&bytes),
            url: format!("/_blob/{asset_id}"),
            created_at_ms: Utc::now().timestamp_millis(),
        };
        items.push(record.clone());
        self.write_manifest_atomic(&manifest_path, &items)?;
        self.blob_index
            .lock()
            .insert(asset_id, (artifact_id.to_string(), ct));
        Ok(record)
    }

    pub fn delete(&self, artifact_id: &str, asset_id: &str) -> Result<bool> {
        if !is_valid_token(asset_id) {
            return Err(ArtifactEngineError::Invalid(format!(
                "invalid asset id: {asset_id}"
            )));
        }
        let _g = self.lock.lock();
        let manifest_path = self.manifest_path(artifact_id)?;
        let dir = self.assets_dir(artifact_id)?;
        let mut items = self.read_manifest(&manifest_path)?;
        let before = items.len();
        items.retain(|i| i.id != asset_id);
        let removed = items.len() < before;
        if removed {
            self.write_manifest_atomic(&manifest_path, &items)?;
            let blob_path = dir.join(asset_id);
            if blob_path.exists() {
                let _ = fs::remove_file(blob_path);
            }
            self.blob_index.lock().remove(asset_id);
        }
        Ok(removed)
    }

    pub fn clear(&self, artifact_id: &str) -> Result<()> {
        let _g = self.lock.lock();
        let manifest_path = self.manifest_path(artifact_id)?;
        let dir = self.assets_dir(artifact_id)?;
        if let Ok(items) = self.read_manifest(&manifest_path) {
            let mut idx = self.blob_index.lock();
            for item in items {
                idx.remove(&item.id);
            }
        }
        if dir.exists() {
            let _ = fs::remove_dir_all(&dir);
        }
        if manifest_path.exists() {
            let _ = fs::remove_file(&manifest_path);
        }
        Ok(())
    }

    /// Resolves a global `/_blob/{asset_id}` lookup to `(artifact_id, content_type, file_path)`.
    pub fn resolve_blob(&self, asset_id: &str) -> Result<(String, String, PathBuf)> {
        if !is_valid_token(asset_id) {
            return Err(ArtifactEngineError::AssetNotFound(asset_id.to_string()));
        }

        if let Some((aid, ct)) = self.blob_index.lock().get(asset_id).cloned() {
            let p = self.root.join(&aid).join("assets").join(asset_id);
            if p.is_file() {
                return Ok((aid, ct, p));
            }
            self.blob_index.lock().remove(asset_id);
        }

        // Scan artifact folders on cache miss.
        let Ok(entries) = fs::read_dir(&self.root) else {
            return Err(ArtifactEngineError::AssetNotFound(asset_id.to_string()));
        };
        for entry in entries.flatten() {
            let aid = entry.file_name().to_string_lossy().to_string();
            if !is_valid_id(&aid) {
                continue;
            }
            let manifest_path = entry.path().join("assets.json");
            if !manifest_path.is_file() {
                continue;
            }
            if let Ok(items) = self.read_manifest(&manifest_path) {
                if let Some(rec) = items.into_iter().find(|r| r.id == asset_id) {
                    let blob_path = entry.path().join("assets").join(asset_id);
                    if blob_path.is_file() {
                        self.blob_index
                            .lock()
                            .insert(asset_id.to_string(), (aid.clone(), rec.content_type.clone()));
                        return Ok((aid, rec.content_type, blob_path));
                    }
                }
            }
        }
        Err(ArtifactEngineError::AssetNotFound(asset_id.to_string()))
    }
}
