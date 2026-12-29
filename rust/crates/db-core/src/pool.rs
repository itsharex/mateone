use std::collections::HashMap;
use std::sync::Arc;

use mateone_ssh_core::{EphemeralSshTunnel, SshConnectionPool};
use tokio::sync::{Mutex as AsyncMutex, RwLock};

use crate::driver::DbDriver;
use crate::drivers::clickhouse::ClickHouseDriver;
use crate::drivers::mongodb::MongoDriver;
use crate::drivers::mssql::MssqlDriver;
use crate::drivers::mysql::MysqlDriver;
use crate::drivers::postgres::PostgresDriver;
use crate::drivers::redis::RedisDriver;
use crate::drivers::sqlite::SqliteDriver;
use crate::error::DbError;
use crate::model::{DbConnectionAsset, DbConnectionStatus, DbWireFamily};
use crate::vault::DbConnectionStore;

struct ActiveDriverEntry {
    driver: Arc<dyn DbDriver>,
    _tunnel: Option<EphemeralSshTunnel>,
    updated_at_ms: i64,
}

pub struct DbConnectionManager {
    store: Arc<DbConnectionStore>,
    ssh_pool: Arc<SshConnectionPool>,
    active: RwLock<HashMap<String, ActiveDriverEntry>>,
    connecting: parking_lot::Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
}

impl DbConnectionManager {
    pub fn new(store: Arc<DbConnectionStore>, ssh_pool: Arc<SshConnectionPool>) -> Self {
        Self {
            store,
            ssh_pool,
            active: RwLock::new(HashMap::new()),
            connecting: parking_lot::Mutex::new(HashMap::new()),
        }
    }

    pub fn store(&self) -> &Arc<DbConnectionStore> {
        &self.store
    }

    pub async fn invalidate(&self, id: &str) {
        self.active.write().await.remove(id);
        self.connecting.lock().remove(id);
    }

    pub async fn get_or_connect(&self, id_or_name: &str) -> Result<(DbConnectionAsset, Arc<dyn DbDriver>), DbError> {
        let asset = self
            .store
            .get(id_or_name)
            .ok_or_else(|| DbError::NotFound(id_or_name.to_string()))?;

        // Fast path: live cached handle with matching updated_at_ms
        if let Some(entry) = self.active.read().await.get(&asset.id) {
            if entry.updated_at_ms == asset.updated_at_ms && entry.driver.is_alive() {
                return Ok((asset, Arc::clone(&entry.driver)));
            }
        }

        // Singleflight per-connection mutex prevents 50 concurrent cache-misses from dialing 50 tunnels/sockets.
        let gate = {
            let mut map = self.connecting.lock();
            Arc::clone(
                map.entry(asset.id.clone())
                    .or_insert_with(|| Arc::new(AsyncMutex::new(()))),
            )
        };
        let _guard = gate.lock().await;

        // Double-check after acquiring per-connection gate.
        {
            let mut active = self.active.write().await;
            if let Some(entry) = active.get(&asset.id) {
                if entry.updated_at_ms == asset.updated_at_ms && entry.driver.is_alive() {
                    return Ok((asset, Arc::clone(&entry.driver)));
                }
                active.remove(&asset.id);
            }
        }

        let password = self.store.get_password(&asset.id)?;
        let (target_host, target_port, tunnel) = if let Some(ssh_id) = asset.ssh_host_id.as_deref() {
            if !ssh_id.trim().is_empty() && !asset.engine.is_file_based() {
                let t = self
                    .ssh_pool
                    .open_ephemeral_local_forward(ssh_id, &asset.host, asset.port)
                    .await
                    .map_err(|e| DbError::SshTunnelFailed(e.to_string()))?;
                let port = t.local_port();
                ("127.0.0.1".to_string(), port, Some(t))
            } else {
                (asset.host.clone(), asset.port, None)
            }
        } else {
            (asset.host.clone(), asset.port, None)
        };

        let driver: Arc<dyn DbDriver> = match asset.engine.wire_family() {
            DbWireFamily::SqliteFile => {
                let path = asset
                    .file_path
                    .clone()
                    .ok_or_else(|| DbError::InvalidDsn("sqlite file_path is missing".into()))?;
                Arc::new(SqliteDriver::new(path, asset.read_only_lock)?)
            }
            DbWireFamily::PostgresWire => Arc::new(
                PostgresDriver::connect(
                    &target_host,
                    target_port,
                    &asset.database,
                    &asset.username,
                    password.as_deref(),
                    asset.ssl_mode,
                    asset.timeout_secs,
                    asset.read_only_lock,
                )
                .await?,
            ),
            DbWireFamily::MysqlWire => Arc::new(MysqlDriver::new(
                &target_host,
                target_port,
                &asset.database,
                &asset.username,
                password.as_deref(),
                asset.ssl_mode,
                asset.timeout_secs,
                asset.read_only_lock,
            )?),
            DbWireFamily::ClickHouseHttp => Arc::new(ClickHouseDriver::new(
                &target_host,
                target_port,
                &asset.database,
                &asset.username,
                password.as_deref(),
                asset.ssl_mode,
                asset.timeout_secs,
            )?),
            DbWireFamily::RedisResp => Arc::new(
                RedisDriver::connect(
                    &target_host,
                    target_port,
                    &asset.database,
                    &asset.username,
                    password.as_deref(),
                    asset.ssl_mode,
                    asset.timeout_secs,
                )
                .await?,
            ),
            DbWireFamily::MssqlWire => Arc::new(
                MssqlDriver::connect(
                    &target_host,
                    target_port,
                    &asset.database,
                    &asset.username,
                    password.as_deref(),
                    asset.ssl_mode,
                    asset.timeout_secs,
                )
                .await?,
            ),
            DbWireFamily::MongoWire => Arc::new(
                MongoDriver::connect(
                    &target_host,
                    target_port,
                    &asset.database,
                    &asset.username,
                    password.as_deref(),
                    asset.ssl_mode,
                )
                .await?,
            ),
            other => {
                return Err(DbError::UnsupportedEngine(format!(
                    "{} ({other:?}) does not have an active pure-Rust wire driver yet",
                    asset.engine.display_name()
                )));
            }
        };

        self.active.write().await.insert(
            asset.id.clone(),
            ActiveDriverEntry {
                driver: Arc::clone(&driver),
                _tunnel: tunnel,
                updated_at_ms: asset.updated_at_ms,
            },
        );
        Ok((asset, driver))
    }

    pub async fn test_connection(&self, id: &str) -> Result<DbConnectionAsset, DbError> {
        self.invalidate(id).await;
        match self.get_or_connect(id).await {
            Ok((asset, driver)) => {
                match driver.ping().await {
                    Ok(latency_ms) => {
                        let fp = driver.fingerprint().await.ok();
                        self.store.update_status(
                            &asset.id,
                            DbConnectionStatus::Connected,
                            Some(latency_ms),
                            None,
                            fp,
                        );
                        self.store
                            .get(&asset.id)
                            .ok_or_else(|| DbError::NotFound(asset.id))
                    }
                    Err(err) => {
                        self.invalidate(&asset.id).await;
                        self.store.update_status(
                            &asset.id,
                            DbConnectionStatus::Error,
                            None,
                            Some(err.to_string()),
                            None,
                        );
                        Err(err)
                    }
                }
            }
            Err(err) => {
                self.store.update_status(
                    id,
                    DbConnectionStatus::Error,
                    None,
                    Some(err.to_string()),
                    None,
                );
                Err(err)
            }
        }
    }
}
