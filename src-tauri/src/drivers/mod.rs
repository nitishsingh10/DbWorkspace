pub mod mongo_driver;
pub mod mssql;
pub mod mysql;
pub mod mysql_embedded;
pub mod postgres;
pub mod redis_driver;
pub mod sql_split;
pub mod sqlite;

use crate::models::{
    ConnectionProfile, DatabaseMetadata, EngineKind, QueryExecutionResult, TestConnectionResult,
};
use crate::storage;
use mysql_async::Pool as MysqlPool;
use rusqlite::Connection as SqliteConnection;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Instant;
use tauri::AppHandle;
use tokio::sync::{Mutex, RwLock};
use tokio_postgres::Client as PgClient;

pub enum ActiveDriver {
    EmbeddedMysql(Arc<mysql_embedded::EmbeddedMysqlProcess>),
    Sqlite(Arc<StdMutex<SqliteConnection>>),
    Mysql(MysqlPool),
    Postgres(Arc<PgClient>),
    Mssql(mssql::MssqlClient),
    Mongo(Arc<mongo_driver::MongoSession>),
    Redis(Arc<Mutex<redis::aio::MultiplexedConnection>>),
}

pub struct ConnectionManager {
    pub active: RwLock<HashMap<String, ActiveDriver>>,
}

impl Default for ConnectionManager {
    fn default() -> Self {
        Self {
            active: RwLock::new(HashMap::new()),
        }
    }
}

impl ConnectionManager {
    pub async fn connect(
        &self,
        app: &AppHandle,
        profile: &ConnectionProfile,
    ) -> Result<DatabaseMetadata, String> {
        let driver = create_driver(app, profile).await?;
        let metadata = introspect_driver(&driver, profile.database.as_deref()).await?;
        self.active
            .write()
            .await
            .insert(profile.id.clone(), driver);
        Ok(metadata)
    }

    pub async fn disconnect(&self, connection_id: &str) {
        let old = self.active.write().await.remove(connection_id);
        if let Some(ActiveDriver::EmbeddedMysql(proc)) = old {
            proc.close().await;
        }
    }

    pub async fn test_connection(
        &self,
        app: &AppHandle,
        profile: &ConnectionProfile,
    ) -> TestConnectionResult {
        let start = Instant::now();
        match create_driver(app, profile).await {
            Ok(driver) => {
                let res = match introspect_driver(&driver, profile.database.as_deref()).await {
                    Ok(meta) => TestConnectionResult {
                        ok: true,
                        message: format!("Connected successfully to {}", meta.server_version),
                        server_version: Some(meta.server_version),
                        latency_ms: start.elapsed().as_millis() as u64,
                    },
                    Err(e) => TestConnectionResult {
                        ok: false,
                        message: e,
                        server_version: None,
                        latency_ms: start.elapsed().as_millis() as u64,
                    },
                };
                if let ActiveDriver::EmbeddedMysql(proc) = driver {
                    proc.close().await;
                }
                res
            }
            Err(e) => TestConnectionResult {
                ok: false,
                message: e,
                server_version: None,
                latency_ms: start.elapsed().as_millis() as u64,
            },
        }
    }

    pub async fn introspect(
        &self,
        connection_id: &str,
        target_db: Option<&str>,
    ) -> Result<DatabaseMetadata, String> {
        let guard = self.active.read().await;
        let driver = guard
            .get(connection_id)
            .ok_or_else(|| "Connection is not open".to_string())?;
        introspect_driver(driver, target_db).await
    }

    pub async fn execute_query(
        &self,
        connection_id: &str,
        sql: &str,
    ) -> Result<QueryExecutionResult, String> {
        let guard = self.active.read().await;
        let driver = guard
            .get(connection_id)
            .ok_or_else(|| "Connection is not open".to_string())?;

        match driver {
            ActiveDriver::EmbeddedMysql(proc) => {
                mysql_embedded::execute_embedded_mysql(proc, sql).await
            }
            ActiveDriver::Sqlite(conn) => {
                let conn = Arc::clone(conn);
                let sql_owned = sql.to_string();
                tokio::task::spawn_blocking(move || {
                    let c = conn.lock().map_err(|_| "SQLite mutex poisoned".to_string())?;
                    sqlite::execute_sqlite_sql(&c, &sql_owned)
                })
                .await
                .map_err(|e| format!("Task join error: {e}"))?
            }
            ActiveDriver::Mysql(pool) => mysql::execute_mysql_sql(pool, sql).await,
            ActiveDriver::Postgres(client) => postgres::execute_postgres_sql(client, sql).await,
            ActiveDriver::Mssql(client) => mssql::execute_mssql_sql(client, sql).await,
            ActiveDriver::Mongo(sess) => mongo_driver::execute_mongo_query(sess, sql).await,
            ActiveDriver::Redis(conn) => redis_driver::execute_redis_commands(conn, sql).await,
        }
    }

    pub async fn mongo_list_docs(
        &self,
        connection_id: &str,
        database: &str,
        collection: &str,
    ) -> Result<Vec<Value>, String> {
        let guard = self.active.read().await;
        let driver = guard
            .get(connection_id)
            .ok_or_else(|| "Connection is not open".to_string())?;
        match driver {
            ActiveDriver::Mongo(sess) => {
                mongo_driver::list_mongo_documents(sess, database, collection).await
            }
            _ => Err("Connection is not a MongoDB session".to_string()),
        }
    }

    pub async fn mongo_upsert_doc(
        &self,
        connection_id: &str,
        database: &str,
        collection: &str,
        doc: Value,
    ) -> Result<Value, String> {
        let guard = self.active.read().await;
        let driver = guard
            .get(connection_id)
            .ok_or_else(|| "Connection is not open".to_string())?;
        match driver {
            ActiveDriver::Mongo(sess) => {
                mongo_driver::upsert_mongo_document(sess, database, collection, doc).await
            }
            _ => Err("Connection is not a MongoDB session".to_string()),
        }
    }

    pub async fn mongo_delete_doc(
        &self,
        connection_id: &str,
        database: &str,
        collection: &str,
        id: &str,
    ) -> Result<(), String> {
        let guard = self.active.read().await;
        let driver = guard
            .get(connection_id)
            .ok_or_else(|| "Connection is not open".to_string())?;
        match driver {
            ActiveDriver::Mongo(sess) => {
                mongo_driver::delete_mongo_document(sess, database, collection, id).await
            }
            _ => Err("Connection is not a MongoDB session".to_string()),
        }
    }
}

async fn create_driver(
    app: &AppHandle,
    profile: &ConnectionProfile,
) -> Result<ActiveDriver, String> {
    match profile.engine {
        EngineKind::EmbeddedMysql => {
            let dir = storage::embedded_db_dir(app)?;
            let snapshot_path = dir.join(format!("{}.mysql.gz", profile.id));
            let proc = mysql_embedded::open_embedded_mysql(app, snapshot_path).await?;
            Ok(ActiveDriver::EmbeddedMysql(Arc::new(proc)))
        }
        EngineKind::EmbeddedSqlite => {
            let path = if let Some(ref p) = profile.file_path {
                if p.trim().is_empty() {
                    default_sqlite_path(app, &profile.id)?
                } else {
                    p.clone()
                }
            } else {
                default_sqlite_path(app, &profile.id)?
            };
            let conn = tokio::task::spawn_blocking(move || sqlite::open_sqlite_connection(&path, false))
                .await
                .map_err(|e| format!("Task join error: {e}"))??;
            Ok(ActiveDriver::Sqlite(Arc::new(StdMutex::new(conn))))
        }
        EngineKind::Sqlite => {
            let path = profile
                .file_path
                .clone()
                .filter(|p| !p.trim().is_empty())
                .ok_or_else(|| "SQLite file path is required".to_string())?;
            let conn = tokio::task::spawn_blocking(move || sqlite::open_sqlite_connection(&path, false))
                .await
                .map_err(|e| format!("Task join error: {e}"))??;
            Ok(ActiveDriver::Sqlite(Arc::new(StdMutex::new(conn))))
        }
        EngineKind::Mysql | EngineKind::Mariadb => {
            let pool = mysql::connect_mysql_pool(profile).await?;
            Ok(ActiveDriver::Mysql(pool))
        }
        EngineKind::Postgres => {
            let client = postgres::connect_postgres_client(profile).await?;
            Ok(ActiveDriver::Postgres(client))
        }
        EngineKind::Mssql => {
            let client = mssql::connect_mssql_client(profile).await?;
            Ok(ActiveDriver::Mssql(client))
        }
        EngineKind::Mongo => {
            let sess = mongo_driver::connect_mongo(profile).await?;
            Ok(ActiveDriver::Mongo(Arc::new(sess)))
        }
        EngineKind::Redis => {
            let conn = redis_driver::connect_redis(profile).await?;
            Ok(ActiveDriver::Redis(Arc::new(conn)))
        }
        EngineKind::EmbeddedPostgres
        | EngineKind::EmbeddedDuckdb
        | EngineKind::EmbeddedDocument
        | EngineKind::EmbeddedKv => Err(
            "This embedded engine runs directly inside the local WebView runtime".to_string(),
        ),
    }
}

fn default_sqlite_path(app: &AppHandle, id: &str) -> Result<String, String> {
    let dir = storage::embedded_db_dir(app)?;
    let path = dir.join(format!("{id}.sqlite"));
    Ok(path.to_string_lossy().to_string())
}

async fn introspect_driver(
    driver: &ActiveDriver,
    target_db: Option<&str>,
) -> Result<DatabaseMetadata, String> {
    match driver {
        ActiveDriver::EmbeddedMysql(proc) => mysql_embedded::introspect_embedded_mysql(proc).await,
        ActiveDriver::Sqlite(conn) => {
            let conn = Arc::clone(conn);
            tokio::task::spawn_blocking(move || {
                let c = conn.lock().map_err(|_| "SQLite mutex poisoned".to_string())?;
                sqlite::introspect_sqlite(&c)
            })
            .await
            .map_err(|e| format!("Task join error: {e}"))?
        }
        ActiveDriver::Mysql(pool) => mysql::introspect_mysql(pool, target_db).await,
        ActiveDriver::Postgres(client) => postgres::introspect_postgres(client).await,
        ActiveDriver::Mssql(client) => mssql::introspect_mssql(client).await,
        ActiveDriver::Mongo(sess) => mongo_driver::introspect_mongo(sess, target_db).await,
        ActiveDriver::Redis(conn) => redis_driver::introspect_redis(conn).await,
    }
}
