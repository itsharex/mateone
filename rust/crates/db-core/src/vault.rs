use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use chrono::Utc;
use mateone_ops_platform::SecretStore;
use parking_lot::RwLock;
use uuid::Uuid;

use crate::error::DbError;
use crate::model::{
    DbConnectionAsset, DbConnectionStatus, DbEnvironment, DbFingerprint, UpsertDbConnectionRequest,
};

const SECRET_PREFIX: &str = "db.conn.";

pub struct DbConnectionStore {
    path: PathBuf,
    secrets: Arc<dyn SecretStore>,
    items: RwLock<Vec<DbConnectionAsset>>,
}

impl DbConnectionStore {
    pub fn open_at(path: impl Into<PathBuf>, secrets: Arc<dyn SecretStore>) -> Self {
        let path = path.into();
        let items = match fs::read_to_string(&path) {
            Ok(raw) => serde_json::from_str::<Vec<DbConnectionAsset>>(&raw).unwrap_or_default(),
            Err(_) => Vec::new(),
        };
        Self {
            path,
            secrets,
            items: RwLock::new(items),
        }
    }

    pub fn list(&self) -> Vec<DbConnectionAsset> {
        self.items.read().clone()
    }

    pub fn get(&self, id: &str) -> Option<DbConnectionAsset> {
        let trimmed = id.trim();
        self.items
            .read()
            .iter()
            .find(|c| c.id == trimmed || c.name.eq_ignore_ascii_case(trimmed))
            .cloned()
    }

    pub fn get_password(&self, id: &str) -> Result<Option<String>, DbError> {
        let key = format!("{SECRET_PREFIX}{id}.password");
        self.secrets
            .get_secret(&key)
            .map(|opt| opt.map(|z| z.to_string()))
            .map_err(|e| DbError::Vault(e.to_string()))
    }

    pub fn upsert(&self, req: UpsertDbConnectionRequest) -> Result<DbConnectionAsset, DbError> {
        let name = req.name.trim().to_string();
        if name.is_empty() {
            return Err(DbError::InvalidDsn("connection name is required".into()));
        }
        let now = Utc::now().timestamp_millis();
        let is_prod = req.environment == DbEnvironment::Prod;

        let mut guard = self.items.write();
        let existing_idx = req
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .and_then(|id| guard.iter().position(|c| c.id == id));

        let id = match existing_idx {
            Some(idx) => guard[idx].id.clone(),
            None => req
                .id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("db-{}", Uuid::new_v4().simple())),
        };

        let secret_key = format!("{SECRET_PREFIX}{id}.password");
        let mut has_secret = existing_idx.is_some_and(|i| guard[i].has_password_secret);
        if req.clear_password {
            let _ = self.secrets.delete_secret(&secret_key);
            has_secret = false;
        } else if let Some(pw) = req.password.as_deref() {
            if !pw.is_empty() {
                self.secrets
                    .set_secret(&secret_key, pw)
                    .map_err(|e| DbError::Vault(e.to_string()))?;
                has_secret = true;
            }
        }

        if req.engine == crate::model::DbEngine::Sqlite {
            if let Some(ref fp) = req.file_path {
                crate::drivers::sqlite::validate_sqlite_path(fp)?;
            }
        }
        let default_ro = req.read_only_lock.unwrap_or(true) || is_prod;
        let port = if req.port == 0 && !req.engine.is_file_based() {
            req.engine.default_port()
        } else {
            req.port
        };

        let asset = if let Some(idx) = existing_idx {
            let prev = &guard[idx];
            DbConnectionAsset {
                id: prev.id.clone(),
                name,
                engine: req.engine,
                detected_variant: prev.detected_variant.clone(),
                detected_version: prev.detected_version.clone(),
                environment: req.environment,
                read_only_lock: req.read_only_lock.unwrap_or(prev.read_only_lock),
                host: req.host.trim().to_string(),
                port,
                database: req.database.trim().to_string(),
                username: req.username.trim().to_string(),
                file_path: req.file_path.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string),
                ssl_mode: req.ssl_mode,
                ssh_host_id: req.ssh_host_id.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string),
                tags: req.tags.into_iter().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect(),
                mask_sensitive_columns: req.mask_sensitive_columns.unwrap_or(prev.mask_sensitive_columns),
                max_rows: req.max_rows.unwrap_or(prev.max_rows).clamp(1, 5000),
                timeout_secs: req.timeout_secs.unwrap_or(prev.timeout_secs).clamp(1, 120),
                has_password_secret: has_secret,
                status: prev.status,
                last_error: prev.last_error.clone(),
                last_latency_ms: prev.last_latency_ms,
                fingerprint: prev.fingerprint.clone(),
                source: req.source.unwrap_or_else(|| prev.source.clone()),
                notes: req.notes,
                created_at_ms: prev.created_at_ms,
                updated_at_ms: now,
            }
        } else {
            DbConnectionAsset {
                id: id.clone(),
                name,
                engine: req.engine,
                detected_variant: None,
                detected_version: None,
                environment: req.environment,
                read_only_lock: default_ro,
                host: req.host.trim().to_string(),
                port,
                database: req.database.trim().to_string(),
                username: req.username.trim().to_string(),
                file_path: req.file_path.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string),
                ssl_mode: req.ssl_mode,
                ssh_host_id: req.ssh_host_id.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string),
                tags: req.tags.into_iter().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect(),
                mask_sensitive_columns: req.mask_sensitive_columns.unwrap_or(true),
                max_rows: req.max_rows.unwrap_or(200).clamp(1, 5000),
                timeout_secs: req.timeout_secs.unwrap_or(15).clamp(1, 120),
                has_password_secret: has_secret,
                status: DbConnectionStatus::Unknown,
                last_error: None,
                last_latency_ms: None,
                fingerprint: None,
                source: req.source.unwrap_or_else(|| "manual".into()),
                notes: req.notes,
                created_at_ms: now,
                updated_at_ms: now,
            }
        };

        if let Some(idx) = existing_idx {
            guard[idx] = asset.clone();
        } else {
            guard.push(asset.clone());
        }
        self.persist_locked(&guard)?;
        Ok(asset)
    }

    pub fn delete(&self, id: &str) -> Result<bool, DbError> {
        let mut guard = self.items.write();
        let before = guard.len();
        guard.retain(|c| c.id != id);
        if guard.len() == before {
            return Ok(false);
        }
        let _ = self.secrets.delete_secret(&format!("{SECRET_PREFIX}{id}.password"));
        self.persist_locked(&guard)?;
        Ok(true)
    }

    pub fn update_status(
        &self,
        id: &str,
        status: DbConnectionStatus,
        latency_ms: Option<u64>,
        last_error: Option<String>,
        fingerprint: Option<DbFingerprint>,
    ) {
        let mut guard = self.items.write();
        if let Some(item) = guard.iter_mut().find(|c| c.id == id) {
            item.status = status;
            item.last_latency_ms = latency_ms;
            item.last_error = last_error;
            if let Some(fp) = fingerprint {
                item.detected_variant = Some(fp.variant.clone());
                item.detected_version = Some(fp.server_version.clone());
                item.fingerprint = Some(fp);
            }
            item.updated_at_ms = Utc::now().timestamp_millis();
            let _ = self.persist_locked(&guard);
        }
    }

    fn persist_locked(&self, items: &[DbConnectionAsset]) -> Result<(), DbError> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(items)
            .map_err(|e| DbError::Vault(format!("serialize connections failed: {e}")))?;
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, json)?;
        fs::rename(&tmp, &self.path)?;
        Ok(())
    }
}
