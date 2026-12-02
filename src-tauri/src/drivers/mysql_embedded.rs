use crate::drivers::sql_split::split_sql_statements;
use crate::models::{
    ColumnMeta, DatabaseMetadata, ForeignKeyMeta, IndexMeta, QueryExecutionResult, ResultSet,
    RoutineMeta, RoutineParam, SchemaObjects, TableMeta, TriggerMeta, ViewMeta,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;

pub struct EmbeddedMysqlProcess {
    pub child: Mutex<Child>,
    pub stdin: Mutex<ChildStdin>,
    pub stdout: Mutex<BufReader<ChildStdout>>,
    pub seq: AtomicU64,
}

fn find_runner_and_package(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let mut runner_candidates = Vec::new();
    let mut pkg_candidates = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        runner_candidates.push(res_dir.join("resources/mysql_embedded_runner.mjs"));
        runner_candidates.push(res_dir.join("mysql_embedded_runner.mjs"));
        pkg_candidates.push(res_dir.join("mysql-wasm/src/index.mjs"));
        pkg_candidates.push(res_dir.join("node_modules/mysql-wasm/src/index.mjs"));
    }

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    runner_candidates.push(manifest_dir.join("resources/mysql_embedded_runner.mjs"));
    if let Some(root) = manifest_dir.parent() {
        pkg_candidates.push(root.join("node_modules/mysql-wasm/src/index.mjs"));
    }

    let runner = runner_candidates
        .into_iter()
        .find(|p| p.exists())
        .ok_or_else(|| "mysql_embedded_runner.mjs not found".to_string())?;
    let pkg = pkg_candidates
        .into_iter()
        .find(|p| p.exists())
        .ok_or_else(|| "mysql-wasm package not found".to_string())?;

    Ok((runner, pkg))
}

fn find_node_binary() -> String {
    for candidate in [
        "/usr/local/bin/node",
        "/opt/homebrew/bin/node",
        "/usr/bin/node",
        "node",
    ] {
        if candidate == "node" || std::path::Path::new(candidate).exists() {
            return candidate.to_string();
        }
    }
    "node".to_string()
}

pub async fn open_embedded_mysql(
    app: &AppHandle,
    snapshot_path: PathBuf,
) -> Result<EmbeddedMysqlProcess, String> {
    let (runner, pkg) = find_runner_and_package(app)?;
    let node_bin = find_node_binary();

    let mut child = Command::new(&node_bin)
        .arg(runner)
        .arg(&snapshot_path)
        .arg(pkg)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn inbuilt MySQL runtime ({node_bin}): {e}"))?;

    let stdin = child.stdin.take().ok_or("Missing child stdin")?;
    let stdout = child.stdout.take().ok_or("Missing child stdout")?;

    let proc = EmbeddedMysqlProcess {
        child: Mutex::new(child),
        stdin: Mutex::new(stdin),
        stdout: Mutex::new(BufReader::new(stdout)),
        seq: AtomicU64::new(1),
    };

    // Ping to verify MySQL WASM initialized cleanly
    let _ = proc.rpc("query", "SELECT VERSION()", None).await?;
    Ok(proc)
}

impl EmbeddedMysqlProcess {
    async fn rpc(
        &self,
        op: &str,
        sql: &str,
        params: Option<Vec<Value>>,
    ) -> Result<Vec<ResultSet>, String> {
        let id = self.seq.fetch_add(1, Ordering::Relaxed);
        let payload = if let Some(p) = params {
            json!({ "id": id, "op": op, "sql": sql, "params": p })
        } else {
            json!({ "id": id, "op": op, "sql": sql })
        };

        let mut line = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
        line.push('\n');

        {
            let mut stdin = self.stdin.lock().await;
            stdin
                .write_all(line.as_bytes())
                .await
                .map_err(|e| format!("MySQL worker write error: {e}"))?;
            stdin.flush().await.map_err(|e| e.to_string())?;
        }

        let mut resp_line = String::new();
        {
            let mut stdout = self.stdout.lock().await;
            let n = stdout
                .read_line(&mut resp_line)
                .await
                .map_err(|e| format!("MySQL worker read error: {e}"))?;
            if n == 0 {
                return Err("Inbuilt MySQL worker exited unexpectedly".to_string());
            }
        }

        let val: Value =
            serde_json::from_str(&resp_line).map_err(|e| format!("Invalid MySQL RPC JSON: {e}"))?;
        if !val.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
            let err = val
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("MySQL query error");
            return Err(err.to_string());
        }

        let sets_val = val.get("resultSets").cloned().unwrap_or_else(|| json!([]));
        let sets: Vec<ResultSet> =
            serde_json::from_value(sets_val).map_err(|e| format!("Decode resultSets failed: {e}"))?;
        Ok(sets)
    }

    pub async fn close(&self) {
        let _ = self.rpc("close", "", None).await;
        let mut c = self.child.lock().await;
        let _ = c.kill().await;
    }
}

pub async fn execute_embedded_mysql(
    proc: &EmbeddedMysqlProcess,
    sql: &str,
) -> Result<QueryExecutionResult, String> {
    let total_start = Instant::now();
    let statements = split_sql_statements(sql);
    let mut result_sets = Vec::new();
    let mut messages = Vec::new();

    for stmt in statements {
        let st_start = Instant::now();
        let sets = proc.rpc("exec", &stmt, None).await?;
        let dur = st_start.elapsed().as_millis() as u64;
        for mut s in sets {
            s.duration_ms = dur;
            if !s.columns.is_empty() {
                messages.push(format!("Returned {} row(s) in {} ms", s.rows.len(), dur));
            } else {
                messages.push(format!(
                    "Statement executed ({} row(s) affected) in {} ms",
                    s.affected_rows, dur
                ));
            }
            result_sets.push(s);
        }
    }

    Ok(QueryExecutionResult {
        result_sets,
        total_duration_ms: total_start.elapsed().as_millis() as u64,
        messages,
    })
}

pub async fn introspect_embedded_mysql(proc: &EmbeddedMysqlProcess) -> Result<DatabaseMetadata, String> {
    let ver_res = proc.rpc("query", "SELECT VERSION()", None).await?;
    let version = ver_res
        .first()
        .and_then(|s| s.rows.first())
        .and_then(|r| r.first())
        .and_then(|v| v.as_str())
        .unwrap_or("9.7")
        .to_string();

    let db_res = proc.rpc("query", "SELECT DATABASE()", None).await?;
    let current_db = db_res
        .first()
        .and_then(|s| s.rows.first())
        .and_then(|r| r.first())
        .and_then(|v| v.as_str())
        .unwrap_or("test")
        .to_string();

    let schema_res = proc
        .rpc(
            "query",
            "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA \
             WHERE SCHEMA_NAME NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys') \
             ORDER BY SCHEMA_NAME",
            None,
        )
        .await?;

    let mut schema_names: Vec<String> = schema_res
        .first()
        .map(|s| {
            s.rows
                .iter()
                .filter_map(|r| r.first().and_then(|v| v.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default();

    if !schema_names.contains(&current_db) {
        schema_names.insert(0, current_db.clone());
    }

    let mut schemas_out = Vec::new();
    for schema_name in schema_names {
        let mut tables_map: BTreeMap<String, TableMeta> = BTreeMap::new();
        let mut views_map: BTreeMap<String, ViewMeta> = BTreeMap::new();

        let tbl_res = proc
            .rpc(
                "query",
                "SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS, TABLE_COMMENT \
                 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME",
                Some(vec![json!(schema_name)]),
            )
            .await?;

        for row in tbl_res.first().map(|s| &s.rows).into_iter().flatten() {
            let tname = row.first().and_then(|v| v.as_str()).unwrap_or("").to_string();
            let ttype = row.get(1).and_then(|v| v.as_str()).unwrap_or("");
            let row_count = row.get(2).and_then(|v| v.as_i64());
            let comment = row
                .get(3)
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(String::from);

            if ttype.eq_ignore_ascii_case("VIEW") {
                views_map.insert(
                    tname.clone(),
                    ViewMeta {
                        schema: schema_name.clone(),
                        name: tname,
                        definition: String::new(),
                        columns: Vec::new(),
                    },
                );
            } else {
                tables_map.insert(
                    tname.clone(),
                    TableMeta {
                        schema: schema_name.clone(),
                        name: tname,
                        columns: Vec::new(),
                        foreign_keys: Vec::new(),
                        indexes: Vec::new(),
                        triggers: Vec::new(),
                        row_count,
                        comment,
                    },
                );
            }
        }

        let col_res = proc
            .rpc(
                "query",
                "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, EXTRA, COLUMN_DEFAULT, COLUMN_COMMENT, ORDINAL_POSITION \
                 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION",
                Some(vec![json!(schema_name)]),
            )
            .await?;

        for row in col_res.first().map(|s| &s.rows).into_iter().flatten() {
            let tname = row.first().and_then(|v| v.as_str()).unwrap_or("").to_string();
            let ckey = row.get(4).and_then(|v| v.as_str()).unwrap_or("");
            let col = ColumnMeta {
                name: row.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                data_type: row.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                nullable: row.get(3).and_then(|v| v.as_str()) == Some("YES"),
                is_primary_key: ckey == "PRI",
                is_unique: ckey == "PRI" || ckey == "UNI",
                is_auto_increment: row
                    .get(5)
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .contains("auto_increment"),
                default_value: row.get(6).and_then(|v| v.as_str()).map(String::from),
                comment: row
                    .get(7)
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(String::from),
                ordinal_position: row.get(8).and_then(|v| v.as_i64()).unwrap_or(1) as i32,
            };
            if let Some(t) = tables_map.get_mut(&tname) {
                t.columns.push(col);
            } else if let Some(v) = views_map.get_mut(&tname) {
                v.columns.push(col);
            }
        }

        let fk_res = proc
            .rpc(
                "query",
                "SELECT kcu.TABLE_NAME, kcu.CONSTRAINT_NAME, kcu.COLUMN_NAME, \
                        kcu.REFERENCED_TABLE_SCHEMA, kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME, \
                        rc.DELETE_RULE, rc.UPDATE_RULE \
                 FROM information_schema.KEY_COLUMN_USAGE kcu \
                 LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS rc \
                   ON rc.CONSTRAINT_SCHEMA = kcu.TABLE_SCHEMA \
                  AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME \
                  AND rc.TABLE_NAME = kcu.TABLE_NAME \
                 WHERE kcu.TABLE_SCHEMA = ? AND kcu.REFERENCED_TABLE_NAME IS NOT NULL \
                 ORDER BY kcu.TABLE_NAME, kcu.ORDINAL_POSITION",
                Some(vec![json!(schema_name)]),
            )
            .await?;

        for row in fk_res.first().map(|s| &s.rows).into_iter().flatten() {
            let tname = row.first().and_then(|v| v.as_str()).unwrap_or("");
            if let Some(t) = tables_map.get_mut(tname) {
                t.foreign_keys.push(ForeignKeyMeta {
                    name: row.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    column_name: row.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    referenced_schema: row
                        .get(3)
                        .and_then(|v| v.as_str())
                        .unwrap_or(&schema_name)
                        .to_string(),
                    referenced_table: row.get(4).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    referenced_column: row.get(5).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    on_delete: row.get(6).and_then(|v| v.as_str()).map(String::from),
                    on_update: row.get(7).and_then(|v| v.as_str()).map(String::from),
                });
            }
        }

        let idx_res = proc
            .rpc(
                "query",
                "SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME, INDEX_TYPE \
                 FROM information_schema.STATISTICS \
                 WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX",
                Some(vec![json!(schema_name)]),
            )
            .await?;

        let mut idx_builder: HashMap<(String, String), IndexMeta> = HashMap::new();
        for row in idx_res.first().map(|s| &s.rows).into_iter().flatten() {
            let tname = row.first().and_then(|v| v.as_str()).unwrap_or("").to_string();
            let iname = row.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let non_unique = row.get(2).and_then(|v| v.as_i64()).unwrap_or(1);
            let cname = row.get(3).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let itype = row.get(4).and_then(|v| v.as_str()).map(String::from);
            let entry = idx_builder
                .entry((tname, iname.clone()))
                .or_insert_with(|| IndexMeta {
                    name: iname.clone(),
                    columns: Vec::new(),
                    is_unique: non_unique == 0,
                    is_primary: iname == "PRIMARY",
                    index_type: itype,
                });
            entry.columns.push(cname);
        }
        for ((tname, _), idx) in idx_builder {
            if let Some(t) = tables_map.get_mut(&tname) {
                t.indexes.push(idx);
            }
        }

        let vw_res = proc
            .rpc(
                "query",
                "SELECT TABLE_NAME, COALESCE(VIEW_DEFINITION, '') FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?",
                Some(vec![json!(schema_name)]),
            )
            .await?;
        for row in vw_res.first().map(|s| &s.rows).into_iter().flatten() {
            let vname = row.first().and_then(|v| v.as_str()).unwrap_or("");
            if let Some(v) = views_map.get_mut(vname) {
                v.definition = row.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
            }
        }

        let param_res = proc
            .rpc(
                "query",
                "SELECT SPECIFIC_NAME, PARAMETER_NAME, PARAMETER_MODE, DTD_IDENTIFIER \
                 FROM information_schema.PARAMETERS \
                 WHERE SPECIFIC_SCHEMA = ? AND ORDINAL_POSITION > 0 \
                 ORDER BY SPECIFIC_NAME, ORDINAL_POSITION",
                Some(vec![json!(schema_name)]),
            )
            .await?;

        let mut params_map: HashMap<String, Vec<RoutineParam>> = HashMap::new();
        for row in param_res.first().map(|s| &s.rows).into_iter().flatten() {
            let rname = row.first().and_then(|v| v.as_str()).unwrap_or("").to_string();
            params_map.entry(rname).or_default().push(RoutineParam {
                name: row.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                mode: row
                    .get(2)
                    .and_then(|v| v.as_str())
                    .unwrap_or("IN")
                    .to_string(),
                data_type: row.get(3).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                default_value: None,
            });
        }

        let rt_res = proc
            .rpc(
                "query",
                "SELECT ROUTINE_NAME, ROUTINE_TYPE, DTD_IDENTIFIER, COALESCE(ROUTINE_DEFINITION, ''), ROUTINE_COMMENT \
                 FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME",
                Some(vec![json!(schema_name)]),
            )
            .await?;

        let mut functions = Vec::new();
        let mut procedures = Vec::new();
        for row in rt_res.first().map(|s| &s.rows).into_iter().flatten() {
            let name = row.first().and_then(|v| v.as_str()).unwrap_or("").to_string();
            let rtype = row.get(1).and_then(|v| v.as_str()).unwrap_or("");
            let ret = row.get(2).and_then(|v| v.as_str()).map(String::from);
            let def = row.get(3).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let comment = row
                .get(4)
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(String::from);
            let parameters = params_map.remove(&name).unwrap_or_default();
            if rtype.eq_ignore_ascii_case("FUNCTION") {
                functions.push(RoutineMeta {
                    schema: schema_name.clone(),
                    name,
                    kind: "function".to_string(),
                    return_type: ret,
                    language: Some("SQL".to_string()),
                    definition: def,
                    parameters,
                    comment,
                });
            } else {
                procedures.push(RoutineMeta {
                    schema: schema_name.clone(),
                    name,
                    kind: "procedure".to_string(),
                    return_type: None,
                    language: Some("SQL".to_string()),
                    definition: def,
                    parameters,
                    comment,
                });
            }
        }

        let trg_res = proc
            .rpc(
                "query",
                "SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT \
                 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME",
                Some(vec![json!(schema_name)]),
            )
            .await?;

        let mut triggers = Vec::new();
        for row in trg_res.first().map(|s| &s.rows).into_iter().flatten() {
            let trg = TriggerMeta {
                schema: schema_name.clone(),
                name: row.first().and_then(|v| v.as_str()).unwrap_or("").to_string(),
                table_name: row.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                timing: row.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                event: row.get(3).and_then(|v| v.as_str()).unwrap_or("").to_string(),
                definition: row.get(4).and_then(|v| v.as_str()).unwrap_or("").to_string(),
            };
            if let Some(t) = tables_map.get_mut(&trg.table_name) {
                t.triggers.push(trg.clone());
            }
            triggers.push(trg);
        }

        schemas_out.push(SchemaObjects {
            name: schema_name,
            tables: tables_map.into_values().collect(),
            views: views_map.into_values().collect(),
            functions,
            procedures,
            triggers,
        });
    }

    Ok(DatabaseMetadata {
        server_version: format!("MySQL {version} (Inbuilt Local)"),
        default_schema: current_db,
        schemas: schemas_out,
    })
}
