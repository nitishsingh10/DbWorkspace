mod drivers;
mod models;
mod storage;

use drivers::ConnectionManager;
use models::{
    ConnectionProfile, DatabaseMetadata, QueryExecutionResult, StoragePathsInfo,
    TestConnectionResult,
};
use serde_json::Value;
use std::fs;
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, RunEvent, State};

#[tauri::command]
fn get_storage_info(app: AppHandle) -> Result<StoragePathsInfo, String> {
    storage::get_storage_paths(&app)
}

#[tauri::command]
fn reveal_path_in_finder(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn store_read(app: AppHandle, store_name: String) -> Result<Option<Value>, String> {
    storage::read_json_store(&app, &store_name)
}

#[tauri::command]
fn store_write(app: AppHandle, store_name: String, data: Value) -> Result<(), String> {
    storage::write_json_store(&app, &store_name, &data)
}

#[tauri::command]
async fn db_connect(
    app: AppHandle,
    manager: State<'_, ConnectionManager>,
    profile: ConnectionProfile,
) -> Result<DatabaseMetadata, String> {
    manager.connect(&app, &profile).await
}

#[tauri::command]
async fn db_disconnect(
    manager: State<'_, ConnectionManager>,
    connection_id: String,
) -> Result<(), String> {
    manager.disconnect(&connection_id).await;
    Ok(())
}

#[tauri::command]
async fn db_test_connection(
    app: AppHandle,
    manager: State<'_, ConnectionManager>,
    profile: ConnectionProfile,
) -> Result<TestConnectionResult, String> {
    Ok(manager.test_connection(&app, &profile).await)
}

#[tauri::command]
async fn db_introspect(
    manager: State<'_, ConnectionManager>,
    connection_id: String,
    target_db: Option<String>,
) -> Result<DatabaseMetadata, String> {
    manager
        .introspect(&connection_id, target_db.as_deref())
        .await
}

#[tauri::command]
async fn db_execute_query(
    manager: State<'_, ConnectionManager>,
    connection_id: String,
    sql: String,
) -> Result<QueryExecutionResult, String> {
    manager.execute_query(&connection_id, &sql).await
}

#[tauri::command]
async fn mongo_list_docs(
    manager: State<'_, ConnectionManager>,
    connection_id: String,
    database: String,
    collection: String,
) -> Result<Vec<Value>, String> {
    manager
        .mongo_list_docs(&connection_id, &database, &collection)
        .await
}

#[tauri::command]
async fn mongo_upsert_doc(
    manager: State<'_, ConnectionManager>,
    connection_id: String,
    database: String,
    collection: String,
    doc: Value,
) -> Result<Value, String> {
    manager
        .mongo_upsert_doc(&connection_id, &database, &collection, doc)
        .await
}

#[tauri::command]
async fn mongo_delete_doc(
    manager: State<'_, ConnectionManager>,
    connection_id: String,
    database: String,
    collection: String,
    id: String,
) -> Result<(), String> {
    manager
        .mongo_delete_doc(&connection_id, &database, &collection, &id)
        .await
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("Failed to read file: {e}"))
}

#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| format!("Failed to write file: {e}"))
}

#[tauri::command]
fn delete_embedded_db_files(app: AppHandle, connection_id: String) -> Result<(), String> {
    let dir = storage::embedded_db_dir(&app)?;
    for ext in [
        format!("{connection_id}.sqlite"),
        format!("{connection_id}.mysql.gz"),
        format!("docdb_{connection_id}.json"),
        format!("kvdb_{connection_id}.json"),
    ] {
        let path = dir.join(ext);
        if path.exists() {
            let _ = fs::remove_file(&path);
        }
    }
    Ok(())
}

struct EngineChildState(Mutex<Option<Child>>);

fn ensure_local_engine_server() -> Option<Child> {
    if TcpStream::connect("127.0.0.1:4310").is_ok() {
        return None;
    }
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let server_entry = manifest_dir
        .parent()
        .map(|p| p.join("server/index.mjs"))
        .filter(|p| p.exists())?;

    let node_bin = ["/usr/local/bin/node", "/opt/homebrew/bin/node", "/usr/bin/node", "node"]
        .into_iter()
        .find(|p| *p == "node" || std::path::Path::new(p).exists())
        .unwrap_or("node");

    Command::new(node_bin)
        .arg(server_entry)
        .spawn()
        .ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(ConnectionManager::default())
        .manage(EngineChildState(Mutex::new(None)))
        .setup(|app| {
            let child = ensure_local_engine_server();
            if let Some(c) = child {
                let state = app.state::<EngineChildState>();
                if let Ok(mut guard) = state.0.lock() {
                    *guard = Some(c);
                };
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_storage_info,
            reveal_path_in_finder,
            store_read,
            store_write,
            db_connect,
            db_disconnect,
            db_test_connection,
            db_introspect,
            db_execute_query,
            mongo_list_docs,
            mongo_upsert_doc,
            mongo_delete_doc,
            read_text_file,
            write_text_file,
            delete_embedded_db_files,
        ])
        .build(tauri::generate_context!())
        .expect("error while building OmniWorkbench");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<EngineChildState>();
            if let Ok(mut guard) = state.0.lock() {
                if let Some(ref mut child) = *guard {
                    let _ = child.kill();
                }
            };
        }
    });
}
