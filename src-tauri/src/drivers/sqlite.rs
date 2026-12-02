use crate::drivers::sql_split::split_sql_statements;
use crate::models::{
    ColumnMeta, DatabaseMetadata, ForeignKeyMeta, IndexMeta, QueryExecutionResult, ResultColumn,
    ResultSet, SchemaObjects, TableMeta, TriggerMeta, ViewMeta,
};
use rusqlite::{types::ValueRef, Connection};
use serde_json::{json, Value};
use std::time::Instant;

pub fn open_sqlite_connection(path: &str, _seed_sample: bool) -> Result<Connection, String> {
    let conn = if path == ":memory:" {
        Connection::open_in_memory()
    } else {
        Connection::open(path)
    }
    .map_err(|e| format!("Failed to open SQLite database: {e}"))?;

    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")
        .map_err(|e| format!("Failed to initialize SQLite pragmas: {e}"))?;

    Ok(conn)
}

pub fn introspect_sqlite(conn: &Connection) -> Result<DatabaseMetadata, String> {
    let version: String = conn
        .query_row("SELECT sqlite_version()", [], |r| r.get(0))
        .unwrap_or_else(|_| "3.x".to_string());

    let mut tables = Vec::new();
    let mut views = Vec::new();
    let mut all_triggers = Vec::new();

    // Collect triggers first
    {
        let mut stmt = conn
            .prepare("SELECT name, tbl_name, COALESCE(sql, '') FROM sqlite_master WHERE type='trigger' ORDER BY name")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let name: String = row.get(0)?;
                let table_name: String = row.get(1)?;
                let definition: String = row.get(2)?;
                Ok((name, table_name, definition))
            })
            .map_err(|e| e.to_string())?;
        for r in rows {
            let (name, table_name, definition) = r.map_err(|e| e.to_string())?;
            let upper = definition.to_ascii_uppercase();
            let timing = if upper.contains("INSTEAD OF") {
                "INSTEAD OF"
            } else if upper.contains("AFTER") {
                "AFTER"
            } else {
                "BEFORE"
            }
            .to_string();
            let event = if upper.contains(" DELETE ") {
                "DELETE"
            } else if upper.contains(" UPDATE") {
                "UPDATE"
            } else {
                "INSERT"
            }
            .to_string();
            all_triggers.push(TriggerMeta {
                schema: "main".to_string(),
                name,
                table_name,
                timing,
                event,
                definition,
            });
        }
    }

    // Collect tables
    let mut table_entries: Vec<(String, String)> = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT name, COALESCE(sql, '') FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        for r in rows {
            table_entries.push(r.map_err(|e| e.to_string())?);
        }
    }

    for (tbl_name, create_sql) in table_entries {
        let escaped = tbl_name.replace('"', "\"\"");
        let cols = read_sqlite_columns(conn, &escaped, &create_sql)?;
        let fks = read_sqlite_foreign_keys(conn, &escaped)?;
        let indexes = read_sqlite_indexes(conn, &escaped, &cols)?;
        let row_count: Option<i64> = conn
            .query_row(&format!("SELECT COUNT(*) FROM \"{escaped}\""), [], |r| r.get(0))
            .ok();
        let table_triggers: Vec<TriggerMeta> = all_triggers
            .iter()
            .filter(|t| t.table_name == tbl_name)
            .cloned()
            .collect();

        // Mark unique columns from single-column unique indexes
        let mut enriched_cols = cols;
        for idx in &indexes {
            if idx.is_unique && idx.columns.len() == 1 {
                if let Some(col) = enriched_cols.iter_mut().find(|c| c.name == idx.columns[0]) {
                    col.is_unique = true;
                }
            }
        }

        tables.push(TableMeta {
            schema: "main".to_string(),
            name: tbl_name,
            columns: enriched_cols,
            foreign_keys: fks,
            indexes,
            triggers: table_triggers,
            row_count,
            comment: None,
        });
    }

    // Collect views
    let mut view_entries: Vec<(String, String)> = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT name, COALESCE(sql, '') FROM sqlite_master WHERE type='view' ORDER BY name")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        for r in rows {
            view_entries.push(r.map_err(|e| e.to_string())?);
        }
    }

    for (view_name, def_sql) in view_entries {
        let escaped = view_name.replace('"', "\"\"");
        let cols = read_sqlite_columns(conn, &escaped, "").unwrap_or_default();
        views.push(ViewMeta {
            schema: "main".to_string(),
            name: view_name,
            definition: def_sql,
            columns: cols,
        });
    }

    Ok(DatabaseMetadata {
        server_version: format!("SQLite {version} (Embedded)"),
        default_schema: "main".to_string(),
        schemas: vec![SchemaObjects {
            name: "main".to_string(),
            tables,
            views,
            functions: vec![],
            procedures: vec![],
            triggers: all_triggers,
        }],
    })
}

fn read_sqlite_columns(
    conn: &Connection,
    escaped_table: &str,
    create_sql: &str,
) -> Result<Vec<ColumnMeta>, String> {
    let upper_sql = create_sql.to_ascii_uppercase();
    let has_autoinc_keyword = upper_sql.contains("AUTOINCREMENT");
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info(\"{escaped_table}\")"))
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            let cid: i32 = row.get(0)?;
            let name: String = row.get(1)?;
            let data_type: String = row.get::<_, Option<String>>(2)?.unwrap_or_else(|| "ANY".into());
            let notnull: i32 = row.get(3)?;
            let dflt_value: Option<String> = row.get(4)?;
            let pk: i32 = row.get(5)?;
            let is_pk = pk > 0;
            let is_integer_pk = is_pk && data_type.eq_ignore_ascii_case("INTEGER");
            Ok(ColumnMeta {
                name,
                data_type: if data_type.is_empty() {
                    "TEXT".to_string()
                } else {
                    data_type
                },
                nullable: notnull == 0 && !is_pk,
                is_primary_key: is_pk,
                is_unique: is_pk,
                is_auto_increment: is_integer_pk && (has_autoinc_keyword || true),
                default_value: dflt_value,
                comment: None,
                ordinal_position: cid + 1,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut cols = Vec::new();
    for r in rows {
        cols.push(r.map_err(|e| e.to_string())?);
    }
    Ok(cols)
}

fn read_sqlite_foreign_keys(
    conn: &Connection,
    escaped_table: &str,
) -> Result<Vec<ForeignKeyMeta>, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA foreign_key_list(\"{escaped_table}\")"))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let id: i32 = row.get(0)?;
            let ref_table: String = row.get(2)?;
            let from_col: String = row.get(3)?;
            let to_col: Option<String> = row.get(4)?;
            let on_update: Option<String> = row.get(5)?;
            let on_delete: Option<String> = row.get(6)?;
            Ok(ForeignKeyMeta {
                name: format!("fk_{}_{}_{}", escaped_table, from_col, id),
                column_name: from_col,
                referenced_schema: "main".to_string(),
                referenced_table: ref_table,
                referenced_column: to_col.unwrap_or_else(|| "id".to_string()),
                on_delete,
                on_update,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut fks = Vec::new();
    for r in rows {
        fks.push(r.map_err(|e| e.to_string())?);
    }
    Ok(fks)
}

fn read_sqlite_indexes(
    conn: &Connection,
    escaped_table: &str,
    cols: &[ColumnMeta],
) -> Result<Vec<IndexMeta>, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA index_list(\"{escaped_table}\")"))
        .map_err(|e| e.to_string())?;
    let idx_rows = stmt
        .query_map([], |row| {
            let name: String = row.get(1)?;
            let unique: i32 = row.get(2)?;
            let origin: String = row.get::<_, Option<String>>(3)?.unwrap_or_default();
            Ok((name, unique != 0, origin))
        })
        .map_err(|e| e.to_string())?;

    let mut list = Vec::new();
    for r in idx_rows {
        list.push(r.map_err(|e| e.to_string())?);
    }

    let mut indexes = Vec::new();
    for (name, is_unique, origin) in list {
        let escaped_idx = name.replace('"', "\"\"");
        let mut info_stmt = conn
            .prepare(&format!("PRAGMA index_info(\"{escaped_idx}\")"))
            .map_err(|e| e.to_string())?;
        let col_rows = info_stmt
            .query_map([], |row| row.get::<_, Option<String>>(2))
            .map_err(|e| e.to_string())?;
        let mut idx_cols = Vec::new();
        for c in col_rows {
            if let Some(cname) = c.map_err(|e| e.to_string())? {
                idx_cols.push(cname);
            }
        }
        indexes.push(IndexMeta {
            name,
            columns: idx_cols,
            is_unique,
            is_primary: origin == "pk",
            index_type: Some("BTREE".to_string()),
        });
    }

    // Ensure implicit PK index is represented if no sqlite_autoindex entry exists
    let pk_cols: Vec<String> = cols
        .iter()
        .filter(|c| c.is_primary_key)
        .map(|c| c.name.clone())
        .collect();
    if !pk_cols.is_empty() && !indexes.iter().any(|i| i.is_primary) {
        indexes.insert(
            0,
            IndexMeta {
                name: "PRIMARY".to_string(),
                columns: pk_cols,
                is_unique: true,
                is_primary: true,
                index_type: Some("BTREE".to_string()),
            },
        );
    }

    Ok(indexes)
}

pub fn execute_sqlite_sql(conn: &Connection, sql: &str) -> Result<QueryExecutionResult, String> {
    let total_start = Instant::now();
    let statements = split_sql_statements(sql);
    let mut result_sets = Vec::new();
    let mut messages = Vec::new();

    if statements.is_empty() {
        return Ok(QueryExecutionResult {
            result_sets: vec![],
            total_duration_ms: 0,
            messages: vec!["No executable SQL statements found.".to_string()],
        });
    }

    for stmt_sql in statements {
        let st_start = Instant::now();
        let mut stmt = conn
            .prepare(&stmt_sql)
            .map_err(|e| format!("SQLite error in `{}`: {e}", truncate_stmt(&stmt_sql)))?;

        let col_count = stmt.column_count();
        if col_count > 0 {
            let columns: Vec<ResultColumn> = (0..col_count)
                .map(|i| {
                    let name = stmt.column_name(i).unwrap_or("col").to_string();
                    ResultColumn {
                        name,
                        data_type: "ANY".to_string(),
                        table_name: None,
                    }
                })
                .collect();

            let mut rows_out = Vec::new();
            let mut rows = stmt.query([]).map_err(|e| format!("SQLite query error: {e}"))?;
            while let Some(row) = rows.next().map_err(|e| format!("SQLite row error: {e}"))? {
                let mut row_vals = Vec::with_capacity(col_count);
                for idx in 0..col_count {
                    let val = match row.get_ref(idx).map_err(|e| e.to_string())? {
                        ValueRef::Null => Value::Null,
                        ValueRef::Integer(i) => json!(i),
                        ValueRef::Real(f) => json!(f),
                        ValueRef::Text(bytes) => {
                            Value::String(String::from_utf8_lossy(bytes).to_string())
                        }
                        ValueRef::Blob(bytes) => {
                            Value::String(format!("0x{}", hex_encode(bytes)))
                        }
                    };
                    row_vals.push(val);
                }
                rows_out.push(row_vals);
            }

            let dur = st_start.elapsed().as_millis() as u64;
            messages.push(format!(
                "Returned {} row(s) in {} ms",
                rows_out.len(),
                dur
            ));
            result_sets.push(ResultSet {
                columns,
                rows: rows_out,
                affected_rows: 0,
                statement: stmt_sql,
                duration_ms: dur,
            });
        } else {
            let affected = stmt
                .execute([])
                .map_err(|e| format!("SQLite execution error: {e}"))? as u64;
            let dur = st_start.elapsed().as_millis() as u64;
            messages.push(format!(
                "Statement executed ({affected} row(s) affected) in {dur} ms"
            ));
            result_sets.push(ResultSet {
                columns: vec![],
                rows: vec![],
                affected_rows: affected,
                statement: stmt_sql,
                duration_ms: dur,
            });
        }
    }

    Ok(QueryExecutionResult {
        result_sets,
        total_duration_ms: total_start.elapsed().as_millis() as u64,
        messages,
    })
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn truncate_stmt(s: &str) -> String {
    let one_line = s.replace('\n', " ");
    if one_line.len() > 64 {
        format!("{}...", &one_line[..64])
    } else {
        one_line
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_create_introspect_and_query_works() {
        let conn = open_sqlite_connection(":memory:", false).expect("open memory db");
        let empty_meta = introspect_sqlite(&conn).expect("introspect empty");
        assert!(empty_meta.schemas[0].tables.is_empty());

        execute_sqlite_sql(
            &conn,
            "CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
             INSERT INTO items (name) VALUES ('alpha'), ('beta');
             CREATE VIEW v_items AS SELECT id, name FROM items;",
        )
        .expect("create and insert");

        let meta = introspect_sqlite(&conn).expect("introspect");
        let main = &meta.schemas[0];
        assert!(main.tables.iter().any(|t| t.name == "items"));
        assert!(main.views.iter().any(|v| v.name == "v_items"));

        let res = execute_sqlite_sql(&conn, "SELECT id, name FROM v_items ORDER BY id;")
            .expect("query");
        assert_eq!(res.result_sets.len(), 1);
        assert_eq!(res.result_sets[0].rows.len(), 2);
    }
}
