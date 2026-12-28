use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::security::{is_valid_id, new_short_hex};
use crate::{ArtifactEngineError, Result, MAX_DB_TOTAL_BYTES};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbDocument {
    pub value: Value,
    pub version: u64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DbFile {
    #[serde(default)]
    docs: BTreeMap<String, DbDocument>,
    #[serde(default)]
    seq: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbQueryRequest {
    #[serde(default)]
    pub prefix: Option<String>,
    #[serde(default)]
    pub limit: Option<usize>,
    #[serde(default)]
    pub cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbQueryResponse {
    pub docs: BTreeMap<String, DbDocument>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbWriteResult {
    pub key: String,
    pub version: u64,
    pub deleted: bool,
    pub seq: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum DbBatchOp {
    Set {
        key: String,
        value: Value,
        #[serde(default)]
        if_version: Option<u64>,
    },
    Update {
        key: String,
        patch: Value,
        #[serde(default)]
        if_version: Option<u64>,
    },
    Delete {
        key: String,
        #[serde(default)]
        if_version: Option<u64>,
    },
}

pub struct ArtifactDbStore {
    root: PathBuf,
    lock: Mutex<()>,
}

impl ArtifactDbStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
        }
    }

    fn db_path(&self, artifact_id: &str) -> Result<PathBuf> {
        if !is_valid_id(artifact_id) {
            return Err(ArtifactEngineError::Invalid(format!(
                "invalid artifact id: {artifact_id}"
            )));
        }
        Ok(self.root.join(artifact_id).join("db.json"))
    }

    fn validate_key(key: &str) -> Result<String> {
        let trimmed = key.trim();
        if trimmed.is_empty() || trimmed.len() > 256 || trimmed.contains('\0') {
            return Err(ArtifactEngineError::Invalid(format!(
                "invalid db key: {key}"
            )));
        }
        Ok(trimmed.to_string())
    }

    fn read_file(&self, path: &Path) -> Result<DbFile> {
        if !path.exists() {
            return Ok(DbFile::default());
        }
        let raw = fs::read_to_string(path)?;
        if raw.trim().is_empty() {
            return Ok(DbFile::default());
        }
        Ok(serde_json::from_str(&raw)?)
    }

    fn write_file_atomic(&self, path: &Path, db: &DbFile) -> Result<()> {
        let raw = serde_json::to_vec(db)?;
        if raw.len() as u64 > MAX_DB_TOTAL_BYTES {
            return Err(ArtifactEngineError::QuotaExceeded(format!(
                "artifact database exceeds {} bytes limit",
                MAX_DB_TOTAL_BYTES
            )));
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension(format!("tmp-{}", new_short_hex(6)));
        fs::write(&tmp, &raw)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }

    pub fn stats(&self, artifact_id: &str) -> (usize, u64) {
        let _g = self.lock.lock();
        let Ok(path) = self.db_path(artifact_id) else {
            return (0, 0);
        };
        let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let docs = self.read_file(&path).map(|f| f.docs.len()).unwrap_or(0);
        (docs, bytes)
    }

    pub fn get(&self, artifact_id: &str, key: &str) -> Result<Option<DbDocument>> {
        let key = Self::validate_key(key)?;
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        let db = self.read_file(&path)?;
        Ok(db.docs.get(&key).cloned())
    }

    pub fn list(&self, artifact_id: &str, prefix: Option<&str>) -> Result<Vec<String>> {
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        let db = self.read_file(&path)?;
        Ok(db
            .docs
            .keys()
            .filter(|k| prefix.map(|p| k.starts_with(p)).unwrap_or(true))
            .cloned()
            .collect())
    }

    pub fn query(&self, artifact_id: &str, req: &DbQueryRequest) -> Result<DbQueryResponse> {
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        let db = self.read_file(&path)?;
        let limit = req.limit.unwrap_or(100).clamp(1, 500);
        let prefix = req.prefix.as_deref().unwrap_or("");
        let after = req.cursor.as_deref();

        let matched: Vec<(&String, &DbDocument)> = db
            .docs
            .iter()
            .filter(|(k, _)| k.starts_with(prefix))
            .collect();
        let total = matched.len();

        let mut docs = BTreeMap::new();
        let mut next_cursor = None;
        let mut started = after.is_none();

        for (k, v) in matched {
            if !started {
                if Some(k.as_str()) == after {
                    started = true;
                }
                continue;
            }
            if docs.len() >= limit {
                next_cursor = docs.keys().next_back().cloned();
                break;
            }
            docs.insert(k.clone(), v.clone());
        }

        Ok(DbQueryResponse {
            docs,
            next_cursor,
            total,
        })
    }

    pub fn set(
        &self,
        artifact_id: &str,
        key: &str,
        value: Value,
        if_version: Option<u64>,
    ) -> Result<DbWriteResult> {
        let key = Self::validate_key(key)?;
        reject_delete_sentinel_in_set(&value)?;
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        let mut db = self.read_file(&path)?;
        let res = apply_set(&mut db, key, value, if_version)?;
        self.write_file_atomic(&path, &db)?;
        Ok(res)
    }

    pub fn update(
        &self,
        artifact_id: &str,
        key: &str,
        patch: Value,
        if_version: Option<u64>,
    ) -> Result<DbWriteResult> {
        let key = Self::validate_key(key)?;
        if !patch.is_object() {
            return Err(ArtifactEngineError::Invalid(
                "db update patch must be a JSON object".into(),
            ));
        }
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        let mut db = self.read_file(&path)?;
        let res = apply_update(&mut db, key, patch, if_version)?;
        self.write_file_atomic(&path, &db)?;
        Ok(res)
    }

    pub fn delete(
        &self,
        artifact_id: &str,
        key: &str,
        if_version: Option<u64>,
    ) -> Result<DbWriteResult> {
        let key = Self::validate_key(key)?;
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        let mut db = self.read_file(&path)?;
        let res = apply_delete(&mut db, key, if_version)?;
        self.write_file_atomic(&path, &db)?;
        Ok(res)
    }

    pub fn batch(&self, artifact_id: &str, ops: Vec<DbBatchOp>) -> Result<Vec<DbWriteResult>> {
        if ops.len() > 200 {
            return Err(ArtifactEngineError::Invalid(
                "batch exceeds maximum of 200 operations".into(),
            ));
        }
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        let mut db = self.read_file(&path)?;
        let mut results = Vec::with_capacity(ops.len());
        for op in ops {
            match op {
                DbBatchOp::Set {
                    key,
                    value,
                    if_version,
                } => {
                    let key = Self::validate_key(&key)?;
                    reject_delete_sentinel_in_set(&value)?;
                    results.push(apply_set(&mut db, key, value, if_version)?);
                }
                DbBatchOp::Update {
                    key,
                    patch,
                    if_version,
                } => {
                    let key = Self::validate_key(&key)?;
                    if !patch.is_object() {
                        return Err(ArtifactEngineError::Invalid(
                            "db update patch must be a JSON object".into(),
                        ));
                    }
                    results.push(apply_update(&mut db, key, patch, if_version)?);
                }
                DbBatchOp::Delete { key, if_version } => {
                    let key = Self::validate_key(&key)?;
                    results.push(apply_delete(&mut db, key, if_version)?);
                }
            }
        }
        self.write_file_atomic(&path, &db)?;
        Ok(results)
    }

    pub fn clear(&self, artifact_id: &str) -> Result<()> {
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        if path.exists() {
            let mut db = self.read_file(&path)?;
            db.docs.clear();
            db.seq = db.seq.saturating_add(1);
            self.write_file_atomic(&path, &db)?;
        }
        Ok(())
    }

    pub fn dump_all(&self, artifact_id: &str) -> Result<Value> {
        let _g = self.lock.lock();
        let path = self.db_path(artifact_id)?;
        let db = self.read_file(&path)?;
        Ok(json!({
            "seq": db.seq,
            "docs": db.docs,
        }))
    }
}

fn check_if_version(current: Option<&DbDocument>, if_version: Option<u64>, key: &str) -> Result<()> {
    if let Some(expected) = if_version {
        let actual = current.map(|d| d.version).unwrap_or(0);
        if actual != expected {
            return Err(ArtifactEngineError::Conflict {
                expected: expected.min(u32::MAX as u64) as u32,
                actual: actual.min(u32::MAX as u64) as u32,
            });
        }
        let _ = key;
    }
    Ok(())
}

fn is_delete_sentinel(v: &Value) -> bool {
    v.as_object()
        .map(|o| o.len() == 1 && o.get("__delete__").and_then(Value::as_bool) == Some(true))
        .unwrap_or(false)
}

fn reject_delete_sentinel_in_set(v: &Value) -> Result<()> {
    match v {
        Value::Object(map) => {
            if is_delete_sentinel(v) {
                return Err(ArtifactEngineError::Invalid(
                    "__delete__ sentinel is only allowed inside update patches".into(),
                ));
            }
            for child in map.values() {
                reject_delete_sentinel_in_set(child)?;
            }
        }
        Value::Array(arr) => {
            for child in arr {
                reject_delete_sentinel_in_set(child)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn deep_merge_patch(target: &mut Value, patch: Value) -> Result<()> {
    match (target, patch) {
        (Value::Object(dst), Value::Object(src)) => {
            for (k, v) in src {
                if is_delete_sentinel(&v) {
                    dst.remove(&k);
                } else if let Some(existing) = dst.get_mut(&k) {
                    if existing.is_object() && v.is_object() {
                        deep_merge_patch(existing, v)?;
                    } else {
                        reject_delete_sentinel_in_arrays(&v)?;
                        *existing = v;
                    }
                } else {
                    let mut fresh = Value::Object(serde_json::Map::new());
                    if v.is_object() {
                        deep_merge_patch(&mut fresh, v)?;
                        dst.insert(k, fresh);
                    } else {
                        reject_delete_sentinel_in_arrays(&v)?;
                        dst.insert(k, v);
                    }
                }
            }
        }
        (dst, src) => {
            reject_delete_sentinel_in_arrays(&src)?;
            *dst = src;
        }
    }
    Ok(())
}

fn reject_delete_sentinel_in_arrays(v: &Value) -> Result<()> {
    if let Value::Array(arr) = v {
        for item in arr {
            if is_delete_sentinel(item) {
                return Err(ArtifactEngineError::Invalid(
                    "__delete__ sentinel is not allowed inside arrays".into(),
                ));
            }
            reject_delete_sentinel_in_arrays(item)?;
        }
    }
    Ok(())
}

fn apply_set(
    db: &mut DbFile,
    key: String,
    value: Value,
    if_version: Option<u64>,
) -> Result<DbWriteResult> {
    check_if_version(db.docs.get(&key), if_version, &key)?;
    let next_ver = db.docs.get(&key).map(|d| d.version + 1).unwrap_or(1);
    db.seq = db.seq.saturating_add(1);
    db.docs.insert(
        key.clone(),
        DbDocument {
            value,
            version: next_ver,
            updated_at_ms: Utc::now().timestamp_millis(),
        },
    );
    Ok(DbWriteResult {
        key,
        version: next_ver,
        deleted: false,
        seq: db.seq,
    })
}

fn apply_update(
    db: &mut DbFile,
    key: String,
    patch: Value,
    if_version: Option<u64>,
) -> Result<DbWriteResult> {
    check_if_version(db.docs.get(&key), if_version, &key)?;
    let mut base = db
        .docs
        .get(&key)
        .map(|d| d.value.clone())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    deep_merge_patch(&mut base, patch)?;
    let next_ver = db.docs.get(&key).map(|d| d.version + 1).unwrap_or(1);
    db.seq = db.seq.saturating_add(1);
    db.docs.insert(
        key.clone(),
        DbDocument {
            value: base,
            version: next_ver,
            updated_at_ms: Utc::now().timestamp_millis(),
        },
    );
    Ok(DbWriteResult {
        key,
        version: next_ver,
        deleted: false,
        seq: db.seq,
    })
}

fn apply_delete(db: &mut DbFile, key: String, if_version: Option<u64>) -> Result<DbWriteResult> {
    check_if_version(db.docs.get(&key), if_version, &key)?;
    let removed = db.docs.remove(&key);
    let next_ver = removed.as_ref().map(|d| d.version + 1).unwrap_or(0);
    db.seq = db.seq.saturating_add(1);
    Ok(DbWriteResult {
        key,
        version: next_ver,
        deleted: removed.is_some(),
        seq: db.seq,
    })
}
