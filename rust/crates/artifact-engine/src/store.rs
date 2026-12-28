use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};

use base64::Engine;
use chrono::Utc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use crate::assets::ArtifactAssetsStore;
use crate::audit::{verify_html_and_files, AuditReport};
use crate::bundle::{build_standalone_html, build_zip_archive};
use crate::comments::ArtifactCommentsStore;
use crate::db::ArtifactDbStore;
use crate::security::{
    check_case_collisions, clean_rel_path, derive_page_token, derive_shell_token,
    extract_html_title, guess_content_type, is_text_content_type, is_valid_id, is_valid_token,
    load_or_create_secret, new_artifact_id, new_random_token, new_short_hex,
    sanitize_display_text, sha256_hex, strip_to_shared_caps,
};
use crate::types::{
    ArtifactCapabilities, ArtifactFileEntry, ArtifactMeta, ArtifactMetaPatch,
    ArtifactStats, ArtifactSummary, ArtifactVersion, DiffLine, FileDiffEntry, FileInput,
    PublishRequest, SearchReplaceEdit, ShareBundle, ShareBundleFile, ShareConfig, ShareRecord,
    VersionDiffReport,
};
use crate::{
    ArtifactEngineError, Result, MAX_FILES_PER_VERSION, MAX_FILE_BYTES, MAX_PAGE_BYTES,
    MAX_VERSION_BYTES,
};

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactListFilter {
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub pinned_only: bool,
    #[serde(default)]
    pub shared_only: bool,
    #[serde(default)]
    pub include_archived: bool,
    #[serde(default)]
    pub archived_only: bool,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishResult {
    pub meta: ArtifactMeta,
    pub version: ArtifactVersion,
    pub page_url: String,
    pub version_url: String,
    pub audit: AuditReport,
}

pub struct ArtifactStore {
    root: PathBuf,
    secret: [u8; 32],
    write_lock: Mutex<()>,
    last_stamp_ms: AtomicI64,
    pub db: ArtifactDbStore,
    pub assets: ArtifactAssetsStore,
    pub comments: ArtifactCommentsStore,
}

impl ArtifactStore {
    pub fn open(root: impl Into<PathBuf>) -> Result<Self> {
        let root = root.into();
        fs::create_dir_all(&root)?;
        let secret = load_or_create_secret(&root)?;
        Ok(Self {
            db: ArtifactDbStore::new(root.clone()),
            assets: ArtifactAssetsStore::new(root.clone()),
            comments: ArtifactCommentsStore::new(root.clone()),
            root,
            secret,
            write_lock: Mutex::new(()),
            last_stamp_ms: AtomicI64::new(0),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn page_token(&self, artifact_id: &str) -> String {
        derive_page_token(&self.secret, artifact_id)
    }

    pub fn shell_token(&self, artifact_id: &str) -> String {
        derive_shell_token(&self.secret, artifact_id)
    }

    /// Strictly monotonic millisecond timestamp so artifacts published in the same instant
    /// preserve deterministic newest-first ordering.
    fn next_timestamp_ms(&self) -> i64 {
        let now = Utc::now().timestamp_millis();
        loop {
            let prev = self.last_stamp_ms.load(Ordering::SeqCst);
            let next = if now > prev { now } else { prev + 1 };
            if self
                .last_stamp_ms
                .compare_exchange(prev, next, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                return next;
            }
        }
    }

    fn artifact_dir(&self, id: &str) -> Result<PathBuf> {
        if !is_valid_id(id) {
            return Err(ArtifactEngineError::Invalid(format!(
                "invalid artifact id: {id}"
            )));
        }
        Ok(self.root.join(id))
    }

    fn meta_path(&self, id: &str) -> Result<PathBuf> {
        Ok(self.artifact_dir(id)?.join("meta.json"))
    }

    fn share_path(&self, id: &str) -> Result<PathBuf> {
        Ok(self.artifact_dir(id)?.join("share.json"))
    }

    fn version_dir(&self, id: &str, version: u32) -> Result<PathBuf> {
        Ok(self.artifact_dir(id)?.join(format!("v{version}")))
    }

    fn write_json_atomic<T: Serialize>(&self, path: &Path, val: &T) -> Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension(format!("tmp-{}", new_short_hex(6)));
        fs::write(&tmp, serde_json::to_vec_pretty(val)?)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<ArtifactMeta> {
        let path = self.meta_path(id)?;
        if !path.is_file() {
            return Err(ArtifactEngineError::NotFound(id.to_string()));
        }
        let raw = fs::read_to_string(&path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn get_summary(&self, id: &str, base_url: &str) -> Result<ArtifactSummary> {
        let meta = self.get(id)?;
        let stats = self.compute_stats(&meta);
        let share = self.get_share(id).ok().flatten();
        let page_url = format!("{}/a/{}/", base_url.trim_end_matches('/'), meta.id);
        Ok(ArtifactSummary {
            meta,
            stats,
            share,
            page_url,
        })
    }

    pub fn compute_stats(&self, meta: &ArtifactMeta) -> ArtifactStats {
        let total_version_bytes: u64 = meta.versions.iter().map(|v| v.total_bytes).sum();
        let (db_docs, db_bytes) = self.db.stats(&meta.id);
        let (asset_files, asset_bytes) = self.assets.stats(&meta.id);
        let (open_comments, total_comments) = self.comments.counts(&meta.id);
        ArtifactStats {
            version_count: meta.versions.len(),
            total_version_bytes,
            db_docs,
            db_bytes,
            asset_files,
            asset_bytes,
            open_comments,
            total_comments,
            total_bytes: total_version_bytes
                .saturating_add(db_bytes)
                .saturating_add(asset_bytes),
        }
    }

    pub fn list(&self, filter: &ArtifactListFilter, base_url: &str) -> Result<Vec<ArtifactSummary>> {
        let Ok(entries) = fs::read_dir(&self.root) else {
            return Ok(Vec::new());
        };
        let q = filter
            .query
            .as_deref()
            .map(|s| s.trim().to_ascii_lowercase())
            .unwrap_or_default();
        let kind_filter = filter
            .kind
            .as_deref()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty() && s != "all");
        let folder_filter = filter
            .folder
            .as_deref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let mut results = Vec::new();
        for entry in entries.flatten() {
            let id = entry.file_name().to_string_lossy().to_string();
            if !is_valid_id(&id) {
                continue;
            }
            let meta_path = entry.path().join("meta.json");
            if !meta_path.is_file() {
                continue;
            }
            let Ok(raw) = fs::read_to_string(&meta_path) else {
                continue;
            };
            let Ok(meta) = serde_json::from_str::<ArtifactMeta>(&raw) else {
                continue;
            };

            if filter.archived_only {
                if !meta.archived {
                    continue;
                }
            } else if !filter.include_archived && meta.archived {
                continue;
            }
            if filter.pinned_only && !meta.pinned {
                continue;
            }
            if let Some(ref kf) = kind_filter {
                if kf == "3d" {
                    if !meta.kind.is_3d() {
                        continue;
                    }
                } else if meta.kind.as_str() != kf {
                    continue;
                }
            }
            if let Some(ref ff) = folder_filter {
                if meta.folder.as_deref() != Some(ff.as_str()) {
                    continue;
                }
            }
            if !q.is_empty() {
                let hay = format!(
                    "{} {} {} {} {}",
                    meta.title,
                    meta.description,
                    meta.id,
                    meta.folder.as_deref().unwrap_or(""),
                    meta.tags.join(" ")
                )
                .to_ascii_lowercase();
                if !hay.contains(&q) {
                    continue;
                }
            }

            let share = self.get_share(&meta.id).ok().flatten();
            if filter.shared_only && share.is_none() {
                continue;
            }
            let stats = self.compute_stats(&meta);
            let page_url = format!("{}/a/{}/", base_url.trim_end_matches('/'), meta.id);
            results.push(ArtifactSummary {
                meta,
                stats,
                share,
                page_url,
            });
        }

        results.sort_by(|a, b| {
            b.meta
                .pinned
                .cmp(&a.meta.pinned)
                .then_with(|| b.meta.updated_at_ms.cmp(&a.meta.updated_at_ms))
                .then_with(|| b.meta.id.cmp(&a.meta.id))
        });

        if let Some(limit) = filter.limit {
            results.truncate(limit.clamp(1, 500));
        }
        Ok(results)
    }

    pub fn publish(&self, req: PublishRequest, base_url: &str) -> Result<PublishResult> {
        let _guard = self.write_lock.lock();
        let now = self.next_timestamp_ms();
        let is_new = req.id.is_none();

        let (id, mut meta) = match req.id.as_deref() {
            Some(existing_id) => {
                let m = self.get(existing_id)?;
                if let Some(expected) = req.base_version {
                    let actual = m.latest_version_num();
                    if expected != actual {
                        return Err(ArtifactEngineError::Conflict { expected, actual });
                    }
                }
                (existing_id.to_string(), m)
            }
            None => {
                let new_id = new_artifact_id();
                let m = ArtifactMeta {
                    id: new_id.clone(),
                    title: "Untitled".to_string(),
                    description: String::new(),
                    kind: req.kind.unwrap_or_default(),
                    icon: req.icon.clone(),
                    pinned: req.pinned.unwrap_or(false),
                    archived: false,
                    folder: req
                        .folder
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| sanitize_display_text(s, 80)),
                    tags: req.tags.clone().unwrap_or_default(),
                    created_at_ms: now,
                    updated_at_ms: now,
                    versions: Vec::new(),
                };
                (new_id, m)
            }
        };

        let prev_version = meta.latest().cloned();
        let next_ver_num = prev_version.as_ref().map(|v| v.version + 1).unwrap_or(1);
        let art_dir = self.artifact_dir(&id)?;
        fs::create_dir_all(&art_dir)?;

        // Clean up stale staging dirs older than 60s if any crash occurred earlier.
        self.prune_stale_staging(&art_dir);

        // Validate if_match SHA-256 preconditions against previous version.
        if !req.if_match.is_empty() {
            let prev_shas: BTreeMap<String, String> = prev_version
                .as_ref()
                .map(|v| {
                    v.files
                        .iter()
                        .map(|f| (f.path.clone(), f.sha256.clone()))
                        .collect()
                })
                .unwrap_or_default();
            for (raw_path, expected) in &req.if_match {
                let cleaned = clean_rel_path(raw_path, true)?;
                let actual = prev_shas.get(&cleaned).cloned();
                if actual.as_deref() != expected.as_deref() {
                    return Err(ArtifactEngineError::FileConflict {
                        path: cleaned,
                        expected: expected.clone(),
                        actual,
                    });
                }
            }
        }

        // Gather previous files and apply incoming changes.
        let mut carried_paths: BTreeMap<String, (PathBuf, ArtifactFileEntry)> = BTreeMap::new();
        if let Some(ref pv) = prev_version {
            let pdir = art_dir.join(format!("v{}", pv.version));
            for f in &pv.files {
                let fp = pdir.join(&f.path);
                if fp.is_file() {
                    carried_paths.insert(f.path.clone(), (fp, f.clone()));
                }
            }
        }

        // Validate all incoming file paths and check case collisions with carried files.
        let mut incoming_clean: BTreeMap<String, FileInput> = BTreeMap::new();
        for (raw_path, input) in req.files {
            let cleaned = clean_rel_path(&raw_path, false)?;
            incoming_clean.insert(cleaned, input);
        }

        let mut final_names: BTreeSet<String> = carried_paths.keys().cloned().collect();
        for (path, input) in &incoming_clean {
            if matches!(input, FileInput::Delete) {
                final_names.remove(path);
            } else {
                final_names.insert(path.clone());
            }
        }
        if let Some(ref _html) = req.html {
            final_names.insert("index.html".to_string());
        }
        if final_names.len() > MAX_FILES_PER_VERSION {
            return Err(ArtifactEngineError::TooLarge(format!(
                "version exceeds max file count ({MAX_FILES_PER_VERSION})"
            )));
        }
        let refs: Vec<&str> = final_names.iter().map(String::as_str).collect();
        check_case_collisions(refs)?;

        // Ensure index.html exists either in this publish or carried forward.
        let has_index = req.html.is_some() || carried_paths.contains_key("index.html");
        if !has_index {
            return Err(ArtifactEngineError::Invalid(
                "initial publish must include index.html via html field".into(),
            ));
        }

        // Prepare atomic staging directory.
        let stage_dir = art_dir.join(format!(".v{next_ver_num}-{}", new_short_hex(6)));
        fs::create_dir_all(&stage_dir)?;
        let stage_res = self.write_staged_version(
            &stage_dir,
            &carried_paths,
            &incoming_clean,
            req.html.as_deref(),
            &req.edits,
        );
        let file_entries = match stage_res {
            Ok(entries) => entries,
            Err(e) => {
                let _ = fs::remove_dir_all(&stage_dir);
                return Err(e);
            }
        };

        let total_bytes: u64 = file_entries.iter().map(|f| f.size_bytes).sum();
        if total_bytes > MAX_VERSION_BYTES {
            let _ = fs::remove_dir_all(&stage_dir);
            return Err(ArtifactEngineError::TooLarge(format!(
                "version exceeds {MAX_VERSION_BYTES} bytes limit"
            )));
        }

        let final_dir = art_dir.join(format!("v{next_ver_num}"));
        if final_dir.exists() {
            let _ = fs::remove_dir_all(&final_dir);
        }
        fs::rename(&stage_dir, &final_dir)?;

        // Determine page HTML for title extraction and static audit.
        let index_html = fs::read_to_string(final_dir.join("index.html")).unwrap_or_default();
        if let Some(t) = req.title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            meta.title = sanitize_display_text(t, 120);
        } else if is_new || meta.title == "Untitled" {
            if let Some(extracted) = extract_html_title(&index_html) {
                meta.title = extracted;
            }
        }
        if let Some(desc) = req.description {
            meta.description = sanitize_display_text(&desc, 500);
        }
        if let Some(kind) = req.kind {
            meta.kind = kind;
        }
        if let Some(icon) = req.icon {
            meta.icon = Some(sanitize_display_text(&icon, 40));
        }
        if let Some(pinned) = req.pinned {
            meta.pinned = pinned;
        }
        if let Some(folder) = req.folder {
            let trimmed = folder.trim();
            meta.folder = if trimmed.is_empty() {
                None
            } else {
                Some(sanitize_display_text(trimmed, 80))
            };
        }
        if let Some(tags) = req.tags {
            meta.tags = tags
                .into_iter()
                .map(|t| sanitize_display_text(t.trim(), 40))
                .filter(|t| !t.is_empty())
                .take(16)
                .collect();
        }
        meta.updated_at_ms = now;

        let caps = match req.capabilities {
            Some(c) => c,
            None => prev_version
                .as_ref()
                .map(|pv| pv.capabilities.clone())
                .unwrap_or_default(),
        };

        let ver = ArtifactVersion {
            version: next_ver_num,
            created_at_ms: now,
            label: req
                .label
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| sanitize_display_text(s, 120)),
            agent: req
                .agent
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| sanitize_display_text(s, 64))
                .unwrap_or_else(|| "user".to_string()),
            files: file_entries.clone(),
            total_bytes,
            capabilities: caps.clone(),
            restored_from: req.restored_from,
        };
        meta.versions.push(ver.clone());
        self.write_json_atomic(&self.meta_path(&id)?, &meta)?;

        let file_paths: Vec<String> = file_entries.iter().map(|f| f.path.clone()).collect();
        let audit = verify_html_and_files(&index_html, &file_paths, &caps, meta.kind.is_3d());
        let base = base_url.trim_end_matches('/');
        let page_url = format!("{base}/a/{id}/");
        let version_url = format!("{base}/a/{id}@{next_ver_num}/");

        Ok(PublishResult {
            meta,
            version: ver,
            page_url,
            version_url,
            audit,
        })
    }

    fn write_staged_version(
        &self,
        stage_dir: &Path,
        carried: &BTreeMap<String, (PathBuf, ArtifactFileEntry)>,
        incoming: &BTreeMap<String, FileInput>,
        html_override: Option<&str>,
        edits: &[SearchReplaceEdit],
    ) -> Result<Vec<ArtifactFileEntry>> {
        let mut entries_map: BTreeMap<String, ArtifactFileEntry> = BTreeMap::new();

        // Group edits by normalized path.
        let mut edits_by_path: BTreeMap<String, Vec<&SearchReplaceEdit>> = BTreeMap::new();
        for edit in edits {
            let p = clean_rel_path(&edit.path, true)?;
            edits_by_path.entry(p).or_default().push(edit);
        }

        // 1. Carry forward unchanged files (or apply edits to copied text files).
        for (rel_path, (src_path, prev_entry)) in carried {
            if incoming.contains_key(rel_path) {
                continue;
            }
            if rel_path == "index.html" && html_override.is_some() {
                continue;
            }
            let dest = stage_dir.join(rel_path);
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }

            if let Some(path_edits) = edits_by_path.get(rel_path) {
                let mut content = fs::read_to_string(src_path)?;
                apply_search_replace_edits(&mut content, rel_path, path_edits)?;
                let bytes = content.into_bytes();
                let limit = if rel_path == "index.html" {
                    MAX_PAGE_BYTES
                } else {
                    MAX_FILE_BYTES
                };
                if bytes.len() as u64 > limit {
                    return Err(ArtifactEngineError::TooLarge(format!(
                        "{rel_path} exceeds {limit} bytes limit"
                    )));
                }
                fs::write(&dest, &bytes)?;
                entries_map.insert(
                    rel_path.clone(),
                    ArtifactFileEntry {
                        path: rel_path.clone(),
                        size_bytes: bytes.len() as u64,
                        sha256: sha256_hex(&bytes),
                        content_type: prev_entry.content_type.clone(),
                    },
                );
            } else {
                // Avoid reading large unchanged assets (e.g. .glb/.blend/video) into RAM.
                carry_file_hardlink_or_copy(src_path, &dest)?;
                entries_map.insert(rel_path.clone(), prev_entry.clone());
            }
        }

        // 2. Write index.html override if provided.
        if let Some(html) = html_override {
            let mut content = html.to_string();
            if let Some(path_edits) = edits_by_path.get("index.html") {
                apply_search_replace_edits(&mut content, "index.html", path_edits)?;
            }
            let bytes = content.into_bytes();
            if bytes.len() as u64 > MAX_PAGE_BYTES {
                return Err(ArtifactEngineError::TooLarge(format!(
                    "index.html exceeds {MAX_PAGE_BYTES} bytes limit"
                )));
            }
            fs::write(stage_dir.join("index.html"), &bytes)?;
            entries_map.insert(
                "index.html".to_string(),
                ArtifactFileEntry {
                    path: "index.html".to_string(),
                    size_bytes: bytes.len() as u64,
                    sha256: sha256_hex(&bytes),
                    content_type: "text/html; charset=utf-8".to_string(),
                },
            );
        }

        // 3. Apply incoming supporting files.
        for (rel_path, input) in incoming {
            if matches!(input, FileInput::Delete) {
                continue;
            }
            let dest = stage_dir.join(rel_path);
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }

            let (bytes, ct) = match input {
                FileInput::Text {
                    content,
                    content_type,
                } => {
                    let mut text = content.clone();
                    if let Some(path_edits) = edits_by_path.get(rel_path) {
                        apply_search_replace_edits(&mut text, rel_path, path_edits)?;
                    }
                    let ct = content_type
                        .clone()
                        .unwrap_or_else(|| guess_content_type(rel_path).to_string());
                    (text.into_bytes(), ct)
                }
                FileInput::Base64 { data, content_type } => {
                    let decoded = base64::engine::general_purpose::STANDARD
                        .decode(data.trim())
                        .map_err(|e| {
                            ArtifactEngineError::Invalid(format!(
                                "invalid base64 for {rel_path}: {e}"
                            ))
                        })?;
                    let ct = content_type
                        .clone()
                        .unwrap_or_else(|| guess_content_type(rel_path).to_string());
                    (decoded, ct)
                }
                FileInput::LocalPath { path, content_type } => {
                    let src = PathBuf::from(path);
                    let meta = fs::metadata(&src)?;
                    if !meta.is_file() {
                        return Err(ArtifactEngineError::Invalid(format!(
                            "local file path must be a regular file: {path}"
                        )));
                    }
                    if meta.len() > MAX_FILE_BYTES {
                        return Err(ArtifactEngineError::TooLarge(format!(
                            "{path} exceeds {MAX_FILE_BYTES} bytes limit"
                        )));
                    }
                    let bytes = fs::read(&src)?;
                    let ct = content_type
                        .clone()
                        .unwrap_or_else(|| guess_content_type(rel_path).to_string());
                    (bytes, ct)
                }
                FileInput::CrossArtifact {
                    artifact_id,
                    path,
                    version,
                } => {
                    let (bytes, ct) = self.read_file_unlocked(artifact_id, *version, path)?;
                    (bytes, ct)
                }
                FileInput::Delete => unreachable!(),
            };

            let limit = if rel_path.to_ascii_lowercase().ends_with(".html") {
                MAX_PAGE_BYTES
            } else {
                MAX_FILE_BYTES
            };
            if bytes.len() as u64 > limit {
                return Err(ArtifactEngineError::TooLarge(format!(
                    "{rel_path} exceeds {limit} bytes limit"
                )));
            }

            fs::write(&dest, &bytes)?;
            entries_map.insert(
                rel_path.clone(),
                ArtifactFileEntry {
                    path: rel_path.clone(),
                    size_bytes: bytes.len() as u64,
                    sha256: sha256_hex(&bytes),
                    content_type: ct,
                },
            );
        }

        // Verify any edit targets didn't point at missing files.
        for edit_path in edits_by_path.keys() {
            if !entries_map.contains_key(edit_path) {
                return Err(ArtifactEngineError::Invalid(format!(
                    "edit target file does not exist: {edit_path}"
                )));
            }
        }

        Ok(entries_map.into_values().collect())
    }

    fn prune_stale_staging(&self, art_dir: &Path) {
        let Ok(entries) = fs::read_dir(art_dir) else {
            return;
        };
        let cutoff = std::time::SystemTime::now()
            .checked_sub(std::time::Duration::from_secs(60));
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(".v") {
                if let (Ok(meta), Some(cutoff)) = (entry.metadata(), cutoff) {
                    if let Ok(modified) = meta.modified() {
                        if modified < cutoff {
                            let _ = fs::remove_dir_all(entry.path());
                        }
                    }
                }
            }
        }
    }

    pub fn read_file(
        &self,
        id: &str,
        version: Option<u32>,
        rel_path: &str,
    ) -> Result<(Vec<u8>, String)> {
        self.read_file_unlocked(id, version, rel_path)
    }

    fn read_file_unlocked(
        &self,
        id: &str,
        version: Option<u32>,
        rel_path: &str,
    ) -> Result<(Vec<u8>, String)> {
        let meta = self.get(id)?;
        let ver_num = version.unwrap_or_else(|| meta.latest_version_num());
        let Some(ver) = meta.version(ver_num) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: ver_num,
            });
        };
        let cleaned = clean_rel_path(rel_path, true)?;
        let Some(entry) = ver.files.iter().find(|f| f.path == cleaned) else {
            return Err(ArtifactEngineError::NotFound(format!(
                "{id}@v{ver_num}/{cleaned}"
            )));
        };
        let full = self.version_dir(id, ver_num)?.join(&cleaned);
        let bytes = fs::read(&full)?;
        Ok((bytes, entry.content_type.clone()))
    }

    pub fn read_all_text_files(
        &self,
        id: &str,
        version: Option<u32>,
    ) -> Result<BTreeMap<String, String>> {
        let meta = self.get(id)?;
        let ver_num = version.unwrap_or_else(|| meta.latest_version_num());
        let Some(ver) = meta.version(ver_num) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: ver_num,
            });
        };
        let vdir = self.version_dir(id, ver_num)?;
        let mut out = BTreeMap::new();
        for f in &ver.files {
            if is_text_content_type(&f.content_type) && f.size_bytes <= 2 * 1024 * 1024 {
                if let Ok(text) = fs::read_to_string(vdir.join(&f.path)) {
                    out.insert(f.path.clone(), text);
                }
            }
        }
        Ok(out)
    }

    pub fn update_meta(&self, id: &str, patch: ArtifactMetaPatch) -> Result<ArtifactMeta> {
        let _guard = self.write_lock.lock();
        let mut meta = self.get(id)?;
        if let Some(title) = patch.title {
            let trimmed = title.trim();
            if !trimmed.is_empty() {
                meta.title = sanitize_display_text(trimmed, 120);
            }
        }
        if let Some(description) = patch.description {
            meta.description = sanitize_display_text(&description, 500);
        }
        if let Some(kind) = patch.kind {
            meta.kind = kind;
        }
        if let Some(icon) = patch.icon {
            meta.icon = if icon.trim().is_empty() {
                None
            } else {
                Some(sanitize_display_text(icon.trim(), 40))
            };
        }
        if let Some(pinned) = patch.pinned {
            meta.pinned = pinned;
        }
        if let Some(archived) = patch.archived {
            meta.archived = archived;
        }
        if let Some(folder) = patch.folder {
            let trimmed = folder.trim();
            meta.folder = if trimmed.is_empty() {
                None
            } else {
                Some(sanitize_display_text(trimmed, 80))
            };
        }
        if let Some(tags) = patch.tags {
            meta.tags = tags
                .into_iter()
                .map(|t| sanitize_display_text(t.trim(), 40))
                .filter(|t| !t.is_empty())
                .take(16)
                .collect();
        }
        meta.updated_at_ms = self.next_timestamp_ms();
        self.write_json_atomic(&self.meta_path(id)?, &meta)?;
        Ok(meta)
    }

    pub fn delete(&self, id: &str) -> Result<bool> {
        let _guard = self.write_lock.lock();
        let dir = self.artifact_dir(id)?;
        if !dir.exists() {
            return Ok(false);
        }
        fs::remove_dir_all(&dir)?;
        Ok(true)
    }

    pub fn duplicate(&self, id: &str, new_title: Option<String>, base_url: &str) -> Result<PublishResult> {
        let meta = self.get(id)?;
        let latest = meta
            .latest()
            .ok_or_else(|| ArtifactEngineError::NotFound(format!("{id} has no versions")))?;
        let mut html = None;
        let mut files = BTreeMap::new();
        for f in &latest.files {
            if f.path == "index.html" {
                let (bytes, _) = self.read_file(id, Some(latest.version), "index.html")?;
                html = Some(String::from_utf8_lossy(&bytes).into_owned());
            } else {
                files.insert(
                    f.path.clone(),
                    FileInput::CrossArtifact {
                        artifact_id: id.to_string(),
                        path: f.path.clone(),
                        version: Some(latest.version),
                    },
                );
            }
        }
        let caps_copy = latest.capabilities.clone();
        self.publish(
            PublishRequest {
                html,
                files,
                title: Some(
                    new_title.unwrap_or_else(|| format!("{} (Copy)", meta.title)),
                ),
                description: Some(meta.description.clone()),
                kind: Some(meta.kind),
                icon: meta.icon.clone(),
                label: Some("Duplicated".into()),
                agent: Some("user".into()),
                folder: meta.folder.clone(),
                tags: Some(meta.tags.clone()),
                capabilities: Some(caps_copy),
                ..Default::default()
            },
            base_url,
        )
    }

    /// Non-destructive rollback: creates a new version copying files from `target_version`.
    pub fn rollback(&self, id: &str, target_version: u32, base_url: &str) -> Result<PublishResult> {
        let meta = self.get(id)?;
        let Some(tv) = meta.version(target_version) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: target_version,
            });
        };
        let mut html = None;
        let mut files = BTreeMap::new();
        for f in &tv.files {
            if f.path == "index.html" {
                let (bytes, _) = self.read_file(id, Some(target_version), "index.html")?;
                html = Some(String::from_utf8_lossy(&bytes).into_owned());
            } else {
                files.insert(
                    f.path.clone(),
                    FileInput::CrossArtifact {
                        artifact_id: id.to_string(),
                        path: f.path.clone(),
                        version: Some(target_version),
                    },
                );
            }
        }
        self.publish(
            PublishRequest {
                id: Some(id.to_string()),
                html,
                files,
                label: Some(format!("Restored from v{target_version}")),
                agent: Some("user".into()),
                capabilities: Some(tv.capabilities.clone()),
                restored_from: Some(target_version),
                ..Default::default()
            },
            base_url,
        )
    }

    pub fn diff_versions(&self, id: &str, from_v: u32, to_v: u32) -> Result<VersionDiffReport> {
        let meta = self.get(id)?;
        let Some(fv) = meta.version(from_v) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: from_v,
            });
        };
        let Some(tv) = meta.version(to_v) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: to_v,
            });
        };

        let f_map: BTreeMap<&str, &ArtifactFileEntry> =
            fv.files.iter().map(|f| (f.path.as_str(), f)).collect();
        let t_map: BTreeMap<&str, &ArtifactFileEntry> =
            tv.files.iter().map(|f| (f.path.as_str(), f)).collect();

        let mut all_paths: BTreeSet<&str> = BTreeSet::new();
        all_paths.extend(f_map.keys());
        all_paths.extend(t_map.keys());

        let mut files = Vec::new();
        let mut total_added = 0usize;
        let mut total_removed = 0usize;

        for p in all_paths {
            match (f_map.get(p), t_map.get(p)) {
                (None, Some(new_e)) => {
                    let (bytes, ct) = self.read_file(id, Some(to_v), p)?;
                    let (added, lines) = if is_text_content_type(&ct) && bytes.len() <= 512 * 1024 {
                        let text = String::from_utf8_lossy(&bytes);
                        let ls: Vec<DiffLine> = text
                            .lines()
                            .enumerate()
                            .map(|(idx, line)| DiffLine {
                                kind: "add".into(),
                                old_line: None,
                                new_line: Some(idx + 1),
                                text: line.to_string(),
                            })
                            .collect();
                        (ls.len(), ls)
                    } else {
                        (0, Vec::new())
                    };
                    total_added += added;
                    files.push(FileDiffEntry {
                        path: p.to_string(),
                        status: "added".into(),
                        old_bytes: 0,
                        new_bytes: new_e.size_bytes,
                        lines_added: added,
                        lines_removed: 0,
                        lines,
                    });
                }
                (Some(old_e), None) => {
                    let (bytes, ct) = self.read_file(id, Some(from_v), p)?;
                    let (removed, lines) = if is_text_content_type(&ct) && bytes.len() <= 512 * 1024
                    {
                        let text = String::from_utf8_lossy(&bytes);
                        let ls: Vec<DiffLine> = text
                            .lines()
                            .enumerate()
                            .map(|(idx, line)| DiffLine {
                                kind: "del".into(),
                                old_line: Some(idx + 1),
                                new_line: None,
                                text: line.to_string(),
                            })
                            .collect();
                        (ls.len(), ls)
                    } else {
                        (0, Vec::new())
                    };
                    total_removed += removed;
                    files.push(FileDiffEntry {
                        path: p.to_string(),
                        status: "removed".into(),
                        old_bytes: old_e.size_bytes,
                        new_bytes: 0,
                        lines_added: 0,
                        lines_removed: removed,
                        lines,
                    });
                }
                (Some(old_e), Some(new_e)) => {
                    if old_e.sha256 == new_e.sha256 {
                        continue;
                    }
                    let (old_bytes, old_ct) = self.read_file(id, Some(from_v), p)?;
                    let (new_bytes, new_ct) = self.read_file(id, Some(to_v), p)?;
                    if is_text_content_type(&old_ct)
                        && is_text_content_type(&new_ct)
                        && old_bytes.len() <= 512 * 1024
                        && new_bytes.len() <= 512 * 1024
                    {
                        let old_txt = String::from_utf8_lossy(&old_bytes);
                        let new_txt = String::from_utf8_lossy(&new_bytes);
                        let (lines, added, removed) = compute_line_diff(&old_txt, &new_txt);
                        total_added += added;
                        total_removed += removed;
                        files.push(FileDiffEntry {
                            path: p.to_string(),
                            status: "modified".into(),
                            old_bytes: old_e.size_bytes,
                            new_bytes: new_e.size_bytes,
                            lines_added: added,
                            lines_removed: removed,
                            lines,
                        });
                    } else {
                        files.push(FileDiffEntry {
                            path: p.to_string(),
                            status: "binary_changed".into(),
                            old_bytes: old_e.size_bytes,
                            new_bytes: new_e.size_bytes,
                            lines_added: 0,
                            lines_removed: 0,
                            lines: Vec::new(),
                        });
                    }
                }
                (None, None) => {}
            }
        }

        Ok(VersionDiffReport {
            artifact_id: id.to_string(),
            from_version: from_v,
            to_version: to_v,
            files,
            total_added,
            total_removed,
        })
    }

    pub fn export_standalone_html(&self, id: &str, version: Option<u32>) -> Result<(String, String)> {
        let meta = self.get(id)?;
        let ver_num = version.unwrap_or_else(|| meta.latest_version_num());
        let Some(ver) = meta.version(ver_num) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: ver_num,
            });
        };
        let mut index_html = String::new();
        let mut files = BTreeMap::new();
        for f in &ver.files {
            let (bytes, ct) = self.read_file(id, Some(ver_num), &f.path)?;
            if f.path == "index.html" {
                index_html = String::from_utf8_lossy(&bytes).into_owned();
            } else {
                files.insert(f.path.clone(), (ct, bytes));
            }
        }
        let html = build_standalone_html(&index_html, &files);
        Ok((meta.title, html))
    }

    pub fn export_zip(&self, id: &str, version: Option<u32>) -> Result<(String, Vec<u8>)> {
        let meta = self.get(id)?;
        let ver_num = version.unwrap_or_else(|| meta.latest_version_num());
        let Some(ver) = meta.version(ver_num) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: ver_num,
            });
        };
        let mut entries = Vec::with_capacity(ver.files.len());
        for f in &ver.files {
            let (bytes, _) = self.read_file(id, Some(ver_num), &f.path)?;
            entries.push((f.path.clone(), bytes));
        }
        Ok((meta.title, build_zip_archive(&entries)))
    }

    pub fn audit(&self, id: &str, version: Option<u32>) -> Result<AuditReport> {
        let meta = self.get(id)?;
        let ver_num = version.unwrap_or_else(|| meta.latest_version_num());
        let Some(ver) = meta.version(ver_num) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: ver_num,
            });
        };
        let (bytes, _) = self.read_file(id, Some(ver_num), "index.html")?;
        let html = String::from_utf8_lossy(&bytes);
        let paths: Vec<String> = ver.files.iter().map(|f| f.path.clone()).collect();
        Ok(verify_html_and_files(&html, &paths, &ver.capabilities, meta.kind.is_3d()))
    }

    // --- Sharing & Bundles ---

    pub fn get_share(&self, id: &str) -> Result<Option<ShareRecord>> {
        let path = self.share_path(id)?;
        if !path.is_file() {
            return Ok(None);
        }
        let raw = fs::read_to_string(&path)?;
        Ok(Some(serde_json::from_str(&raw)?))
    }

    pub fn create_or_update_share(
        &self,
        id: &str,
        allow_comments: bool,
        remote_url: Option<String>,
    ) -> Result<ShareRecord> {
        let _guard = self.write_lock.lock();
        let meta = self.get(id)?;
        let version = meta.latest_version_num();
        let existing = self.get_share(id).ok().flatten();
        let token = existing
            .map(|s| s.token)
            .unwrap_or_else(new_random_token);
        let rec = ShareRecord {
            artifact_id: id.to_string(),
            token,
            version,
            shared_at_ms: self.next_timestamp_ms(),
            allow_comments,
            remote_url,
        };
        self.write_json_atomic(&self.share_path(id)?, &rec)?;
        Ok(rec)
    }

    pub fn remove_share(&self, id: &str) -> Result<bool> {
        let _guard = self.write_lock.lock();
        let path = self.share_path(id)?;
        if path.exists() {
            fs::remove_file(path)?;
            return Ok(true);
        }
        Ok(false)
    }

    pub fn resolve_share_token(&self, token: &str) -> Result<ShareRecord> {
        if !is_valid_token(token) {
            return Err(ArtifactEngineError::NotFound("invalid share token".into()));
        }
        let Ok(entries) = fs::read_dir(&self.root) else {
            return Err(ArtifactEngineError::NotFound("share not found".into()));
        };
        for entry in entries.flatten() {
            let id = entry.file_name().to_string_lossy().to_string();
            if !is_valid_id(&id) {
                continue;
            }
            let sp = entry.path().join("share.json");
            if !sp.is_file() {
                continue;
            }
            if let Ok(raw) = fs::read_to_string(&sp) {
                if let Ok(rec) = serde_json::from_str::<ShareRecord>(&raw) {
                    if crate::security::constant_time_eq(&rec.token, token) {
                        return Ok(rec);
                    }
                }
            }
        }
        Err(ArtifactEngineError::NotFound("share not found".into()))
    }

    pub fn export_share_bundle(&self, id: &str, version: Option<u32>) -> Result<ShareBundle> {
        let meta = self.get(id)?;
        let ver_num = version.unwrap_or_else(|| meta.latest_version_num());
        let Some(ver) = meta.version(ver_num) else {
            return Err(ArtifactEngineError::VersionNotFound {
                id: id.to_string(),
                version: ver_num,
            });
        };
        let mut files = Vec::new();
        let mut total = 0u64;
        for f in &ver.files {
            if total.saturating_add(f.size_bytes) > 64 * 1024 * 1024 {
                break;
            }
            let (bytes, ct) = self.read_file(id, Some(ver_num), &f.path)?;
            total = total.saturating_add(bytes.len() as u64);
            files.push(ShareBundleFile {
                path: f.path.clone(),
                content_type: ct,
                data_base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
            });
        }
        let safe_caps = strip_to_shared_caps(&ver.capabilities);
        Ok(ShareBundle {
            format: "mateone-artifact-bundle/v1".to_string(),
            title: meta.title,
            description: meta.description,
            kind: meta.kind,
            version: ver_num,
            capabilities: safe_caps,
            files,
            exported_at_ms: Utc::now().timestamp_millis(),
        })
    }

    /// Imports an external share bundle strictly stripping capabilities to `SHARED_CAPS_ALLOWLIST`.
    pub fn import_share_bundle(&self, bundle: ShareBundle, base_url: &str) -> Result<PublishResult> {
        let mut html = None;
        let mut files = BTreeMap::new();
        for f in bundle.files {
            let cleaned = clean_rel_path(&f.path, true)?;
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(f.data_base64.trim())
                .map_err(|e| {
                    ArtifactEngineError::Invalid(format!("invalid base64 in bundle {cleaned}: {e}"))
                })?;
            if cleaned == "index.html" {
                html = Some(String::from_utf8_lossy(&decoded).into_owned());
            } else {
                files.insert(
                    cleaned,
                    FileInput::Base64 {
                        data: f.data_base64,
                        content_type: Some(f.content_type),
                    },
                );
            }
        }
        let safe_caps: ArtifactCapabilities = strip_to_shared_caps(&bundle.capabilities);
        self.publish(
            PublishRequest {
                html,
                files,
                title: Some(bundle.title),
                description: Some(bundle.description),
                kind: Some(bundle.kind),
                label: Some("Imported from share".into()),
                agent: Some("import".into()),
                capabilities: Some(safe_caps),
                ..Default::default()
            },
            base_url,
        )
    }

    pub fn get_share_config(&self) -> ShareConfig {
        let path = self.root.join("share_config.json");
        fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn set_share_config(&self, cfg: ShareConfig) -> Result<ShareConfig> {
        let _guard = self.write_lock.lock();
        let clean = ShareConfig {
            custom_share_server: cfg
                .custom_share_server
                .as_deref()
                .map(str::trim)
                .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
                .map(|s| s.trim_end_matches('/').to_string()),
            public_base_url: cfg
                .public_base_url
                .as_deref()
                .map(str::trim)
                .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
                .map(|s| s.trim_end_matches('/').to_string()),
            lan_enabled: cfg.lan_enabled,
        };
        self.write_json_atomic(&self.root.join("share_config.json"), &clean)?;
        Ok(clean)
    }
}

fn apply_search_replace_edits(
    content: &mut String,
    path: &str,
    edits: &[&SearchReplaceEdit],
) -> Result<()> {
    for edit in edits {
        if edit.old_text.is_empty() {
            return Err(ArtifactEngineError::Invalid(format!(
                "empty old_text in edit for {path}"
            )));
        }
        if !content.contains(&edit.old_text) {
            return Err(ArtifactEngineError::Invalid(format!(
                "edit target text not found in {path}"
            )));
        }
        if edit.replace_all {
            *content = content.replace(&edit.old_text, &edit.new_text);
        } else {
            *content = content.replacen(&edit.old_text, &edit.new_text, 1);
        }
    }
    Ok(())
}

fn carry_file_hardlink_or_copy(src: &Path, dst: &Path) -> Result<()> {
    if fs::hard_link(src, dst).is_ok() {
        return Ok(());
    }
    fs::copy(src, dst)?;
    Ok(())
}

/// Compact LCS-based unified line diff (falls back to simple replace hunk for very large files).
fn compute_line_diff(old_txt: &str, new_txt: &str) -> (Vec<DiffLine>, usize, usize) {
    let a: Vec<&str> = old_txt.lines().collect();
    let b: Vec<&str> = new_txt.lines().collect();
    let n = a.len();
    let m = b.len();

    if n * m > 160_000 {
        let mut lines = Vec::new();
        for (i, line) in a.iter().enumerate() {
            lines.push(DiffLine {
                kind: "del".into(),
                old_line: Some(i + 1),
                new_line: None,
                text: (*line).to_string(),
            });
        }
        for (j, line) in b.iter().enumerate() {
            lines.push(DiffLine {
                kind: "add".into(),
                old_line: None,
                new_line: Some(j + 1),
                text: (*line).to_string(),
            });
        }
        return (lines, m, n);
    }

    let mut dp = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if a[i] == b[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }

    let mut raw = Vec::new();
    let mut i = 0;
    let mut j = 0;
    let mut added = 0;
    let mut removed = 0;
    while i < n && j < m {
        if a[i] == b[j] {
            raw.push(DiffLine {
                kind: "ctx".into(),
                old_line: Some(i + 1),
                new_line: Some(j + 1),
                text: a[i].to_string(),
            });
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            raw.push(DiffLine {
                kind: "del".into(),
                old_line: Some(i + 1),
                new_line: None,
                text: a[i].to_string(),
            });
            removed += 1;
            i += 1;
        } else {
            raw.push(DiffLine {
                kind: "add".into(),
                old_line: None,
                new_line: Some(j + 1),
                text: b[j].to_string(),
            });
            added += 1;
            j += 1;
        }
    }
    while i < n {
        raw.push(DiffLine {
            kind: "del".into(),
            old_line: Some(i + 1),
            new_line: None,
            text: a[i].to_string(),
        });
        removed += 1;
        i += 1;
    }
    while j < m {
        raw.push(DiffLine {
            kind: "add".into(),
            old_line: None,
            new_line: Some(j + 1),
            text: b[j].to_string(),
        });
        added += 1;
        j += 1;
    }

    // Keep 3 lines of context around every change.
    let mut keep = vec![false; raw.len()];
    for (idx, line) in raw.iter().enumerate() {
        if line.kind != "ctx" {
            let start = idx.saturating_sub(3);
            let end = (idx + 4).min(raw.len());
            for k in &mut keep[start..end] {
                *k = true;
            }
        }
    }
    let filtered = raw
        .into_iter()
        .enumerate()
        .filter_map(|(idx, line)| keep[idx].then_some(line))
        .collect();
    (filtered, added, removed)
}
