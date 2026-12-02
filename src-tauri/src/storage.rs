use crate::models::StoragePathsInfo;
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

pub fn app_data_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data dir: {e}"))?;
    Ok(dir)
}

pub fn embedded_db_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app_data_root(app)?.join("embedded_dbs");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create embedded_dbs dir: {e}"))?;
    Ok(dir)
}

pub fn get_storage_paths(app: &AppHandle) -> Result<StoragePathsInfo, String> {
    let app_dir = app_data_root(app)?;
    let emb_dir = embedded_db_dir(app)?;
    Ok(StoragePathsInfo {
        app_data_dir: app_dir.to_string_lossy().to_string(),
        embedded_db_dir: emb_dir.to_string_lossy().to_string(),
    })
}

pub fn read_json_store(app: &AppHandle, store_name: &str) -> Result<Option<Value>, String> {
    let safe_name = sanitize_store_name(store_name)?;
    let path = resolve_store_path(app, safe_name)?;
    if !path.exists() {
        return Ok(None);
    }
    let content =
        fs::read_to_string(&path).map_err(|e| format!("Failed to read {safe_name}.json: {e}"))?;
    let val: Value =
        serde_json::from_str(&content).map_err(|e| format!("Invalid JSON in {safe_name}: {e}"))?;
    Ok(Some(val))
}

pub fn write_json_store(app: &AppHandle, store_name: &str, data: &Value) -> Result<(), String> {
    let safe_name = sanitize_store_name(store_name)?;
    let path = resolve_store_path(app, safe_name)?;
    let serialized =
        serde_json::to_string_pretty(data).map_err(|e| format!("Failed to serialize: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("Failed to write {safe_name}.json: {e}"))?;
    Ok(())
}

fn resolve_store_path(app: &AppHandle, safe_name: &str) -> Result<PathBuf, String> {
    if safe_name.starts_with("docdb_") || safe_name.starts_with("kvdb_") {
        Ok(embedded_db_dir(app)?.join(format!("{safe_name}.json")))
    } else {
        Ok(app_data_root(app)?.join(format!("{safe_name}.json")))
    }
}

fn sanitize_store_name(name: &str) -> Result<&str, String> {
    if name.is_empty()
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("Invalid store name".to_string());
    }
    Ok(name)
}
