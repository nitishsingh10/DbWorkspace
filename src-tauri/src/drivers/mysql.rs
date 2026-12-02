use crate::drivers::sql_split::split_sql_statements;
use crate::models::{
    ColumnMeta, ConnectionProfile, DatabaseMetadata, ForeignKeyMeta, IndexMeta,
    QueryExecutionResult, ResultColumn, ResultSet, RoutineMeta, RoutineParam, SchemaObjects,
    TableMeta, TriggerMeta, ViewMeta,
};
use mysql_async::prelude::*;
use mysql_async::{OptsBuilder, Pool, Row, SslOpts, Value as MyVal};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::time::Instant;

pub async fn connect_mysql_pool(profile: &ConnectionProfile) -> Result<Pool, String> {
    if let Some(ref uri) = profile.uri {
        if !uri.trim().is_empty() {
            let pool = Pool::from_url(uri.trim())
                .map_err(|e| format!("Invalid MySQL/MariaDB URL: {e}"))?;
            let mut conn = pool
                .get_conn()
                .await
                .map_err(|e| format!("Failed to connect to MySQL/MariaDB: {e}"))?;
            let _: Option<String> = conn
                .query_first("SELECT VERSION()")
                .await
                .map_err(|e| format!("MySQL handshake failed: {e}"))?;
            return Ok(pool);
        }
    }

    let host = profile.host.as_deref().unwrap_or("127.0.0.1");
    let port = profile.port.unwrap_or(3306);
    let user = profile.username.as_deref().unwrap_or("root");
    let pass = profile.password.as_deref().unwrap_or("");

    let mut opts = OptsBuilder::default()
        .ip_or_hostname(host)
        .tcp_port(port)
        .user(Some(user))
        .pass(Some(pass));

    if let Some(ref db) = profile.database {
        if !db.trim().is_empty() {
            opts = opts.db_name(Some(db.trim()));
        }
    }

    if profile.ssl.unwrap_or(false) {
        opts = opts.ssl_opts(Some(SslOpts::default().with_danger_accept_invalid_certs(true)));
    }

    let pool = Pool::new(opts);
    let mut conn = pool
        .get_conn()
        .await
        .map_err(|e| format!("Failed to connect to MySQL/MariaDB ({host}:{port}): {e}"))?;
    let _: Option<String> = conn
        .query_first("SELECT VERSION()")
        .await
        .map_err(|e| format!("MySQL handshake failed: {e}"))?;

    Ok(pool)
}

pub async fn introspect_mysql(
    pool: &Pool,
    target_db: Option<&str>,
) -> Result<DatabaseMetadata, String> {
    let mut conn = pool
        .get_conn()
        .await
        .map_err(|e| format!("Failed to acquire MySQL connection: {e}"))?;

    let server_version: String = conn
        .query_first("SELECT VERSION()")
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| "MySQL".to_string());

    let current_db: Option<String> = conn
        .query_first("SELECT DATABASE()")
        .await
        .map_err(|e| e.to_string())?;

    let schema_rows: Vec<String> = conn
        .query(
            "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA \
             WHERE SCHEMA_NAME NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys') \
             ORDER BY SCHEMA_NAME",
        )
        .await
        .map_err(|e| e.to_string())?;

    let schemas_to_load: Vec<String> = if let Some(db) = target_db.filter(|s| !s.trim().is_empty())
    {
        vec![db.to_string()]
    } else if let Some(ref db) = current_db {
        let mut v = vec![db.clone()];
        for s in schema_rows {
            if !v.contains(&s) {
                v.push(s);
            }
        }
        v
    } else {
        schema_rows
    };

    let default_schema = current_db
        .or_else(|| schemas_to_load.first().cloned())
        .unwrap_or_else(|| "default".to_string());

    let mut schemas_out = Vec::new();
    for schema_name in schemas_to_load {
        let mut tables_map: BTreeMap<String, TableMeta> = BTreeMap::new();
        let mut views_map: BTreeMap<String, ViewMeta> = BTreeMap::new();

        // Tables & Views list
        let tbl_rows: Vec<(String, String, Option<i64>, Option<String>)> = conn
            .exec(
                "SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS, TABLE_COMMENT \
                 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME",
                (&schema_name,),
            )
            .await
            .map_err(|e| e.to_string())?;

        for (tname, ttype, row_count, comment) in tbl_rows {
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
                        comment: comment.filter(|c| !c.is_empty()),
                    },
                );
            }
        }

        // Columns
        let col_rows: Vec<Row> = conn
            .exec(
                "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, EXTRA, COLUMN_DEFAULT, COLUMN_COMMENT, ORDINAL_POSITION \
                 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION",
                (&schema_name,),
            )
            .await
            .map_err(|e| e.to_string())?;

        for row in col_rows {
            let tname: String = row.get(0).unwrap_or_default();
            let col = ColumnMeta {
                name: row.get(1).unwrap_or_default(),
                data_type: row.get(2).unwrap_or_default(),
                nullable: row.get::<String, _>(3).unwrap_or_default() == "YES",
                is_primary_key: row.get::<String, _>(4).unwrap_or_default() == "PRI",
                is_unique: {
                    let k: String = row.get(4).unwrap_or_default();
                    k == "PRI" || k == "UNI"
                },
                is_auto_increment: row
                    .get::<String, _>(5)
                    .unwrap_or_default()
                    .to_ascii_lowercase()
                    .contains("auto_increment"),
                default_value: row.get(6),
                comment: row.get::<String, _>(7).filter(|s| !s.is_empty()),
                ordinal_position: row.get::<i32, _>(8).unwrap_or(1),
            };
            if let Some(t) = tables_map.get_mut(&tname) {
                t.columns.push(col);
            } else if let Some(v) = views_map.get_mut(&tname) {
                v.columns.push(col);
            }
        }

        // Foreign keys
        let fk_rows: Vec<Row> = conn
            .exec(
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
                (&schema_name,),
            )
            .await
            .map_err(|e| e.to_string())?;

        for row in fk_rows {
            let tname: String = row.get(0).unwrap_or_default();
            if let Some(t) = tables_map.get_mut(&tname) {
                t.foreign_keys.push(ForeignKeyMeta {
                    name: row.get(1).unwrap_or_default(),
                    column_name: row.get(2).unwrap_or_default(),
                    referenced_schema: row.get(3).unwrap_or_else(|| schema_name.clone()),
                    referenced_table: row.get(4).unwrap_or_default(),
                    referenced_column: row.get(5).unwrap_or_default(),
                    on_delete: row.get(6),
                    on_update: row.get(7),
                });
            }
        }

        // Indexes
        let idx_rows: Vec<Row> = conn
            .exec(
                "SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME, INDEX_TYPE \
                 FROM information_schema.STATISTICS \
                 WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX",
                (&schema_name,),
            )
            .await
            .map_err(|e| e.to_string())?;

        let mut idx_builder: HashMap<(String, String), IndexMeta> = HashMap::new();
        for row in idx_rows {
            let tname: String = row.get(0).unwrap_or_default();
            let iname: String = row.get(1).unwrap_or_default();
            let non_unique: i64 = row.get(2).unwrap_or(1);
            let cname: String = row.get(3).unwrap_or_default();
            let itype: Option<String> = row.get(4);
            let entry = idx_builder
                .entry((tname.clone(), iname.clone()))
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

        // View definitions
        let view_def_rows: Vec<(String, String)> = conn
            .exec(
                "SELECT TABLE_NAME, COALESCE(VIEW_DEFINITION, '') FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?",
                (&schema_name,),
            )
            .await
            .map_err(|e| e.to_string())?;
        for (vname, vdef) in view_def_rows {
            if let Some(v) = views_map.get_mut(&vname) {
                v.definition = vdef;
            }
        }

        // Parameters for routines
        let param_rows: Vec<Row> = conn
            .exec(
                "SELECT SPECIFIC_NAME, PARAMETER_NAME, PARAMETER_MODE, DTD_IDENTIFIER \
                 FROM information_schema.PARAMETERS \
                 WHERE SPECIFIC_SCHEMA = ? AND ORDINAL_POSITION > 0 \
                 ORDER BY SPECIFIC_NAME, ORDINAL_POSITION",
                (&schema_name,),
            )
            .await
            .map_err(|e| e.to_string())?;

        let mut params_map: HashMap<String, Vec<RoutineParam>> = HashMap::new();
        for row in param_rows {
            let rname: String = row.get(0).unwrap_or_default();
            params_map.entry(rname).or_default().push(RoutineParam {
                name: row.get::<Option<String>, _>(1).flatten().unwrap_or_default(),
                mode: row
                    .get::<Option<String>, _>(2)
                    .flatten()
                    .unwrap_or_else(|| "IN".to_string()),
                data_type: row.get(3).unwrap_or_default(),
                default_value: None,
            });
        }

        // Functions & Procedures
        let routine_rows: Vec<Row> = conn
            .exec(
                "SELECT ROUTINE_NAME, ROUTINE_TYPE, DTD_IDENTIFIER, COALESCE(ROUTINE_DEFINITION, ''), ROUTINE_COMMENT \
                 FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME",
                (&schema_name,),
            )
            .await
            .map_err(|e| e.to_string())?;

        let mut functions = Vec::new();
        let mut procedures = Vec::new();
        for row in routine_rows {
            let name: String = row.get(0).unwrap_or_default();
            let rtype: String = row.get(1).unwrap_or_default();
            let ret: Option<String> = row.get(2);
            let def: String = row.get(3).unwrap_or_default();
            let comment: Option<String> = row.get::<String, _>(4).filter(|s| !s.is_empty());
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

        // Triggers
        let trg_rows: Vec<Row> = conn
            .exec(
                "SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT \
                 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME",
                (&schema_name,),
            )
            .await
            .map_err(|e| e.to_string())?;

        let mut triggers = Vec::new();
        for row in trg_rows {
            let trg = TriggerMeta {
                schema: schema_name.clone(),
                name: row.get(0).unwrap_or_default(),
                table_name: row.get(1).unwrap_or_default(),
                timing: row.get(2).unwrap_or_default(),
                event: row.get(3).unwrap_or_default(),
                definition: row.get(4).unwrap_or_default(),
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
        server_version,
        default_schema,
        schemas: schemas_out,
    })
}

pub async fn execute_mysql_sql(pool: &Pool, sql: &str) -> Result<QueryExecutionResult, String> {
    let total_start = Instant::now();
    let statements = split_sql_statements(sql);
    let mut conn = pool
        .get_conn()
        .await
        .map_err(|e| format!("Failed to acquire MySQL connection: {e}"))?;

    let mut result_sets = Vec::new();
    let mut messages = Vec::new();

    for stmt_sql in statements {
        let st_start = Instant::now();
        let mut res = conn
            .query_iter(&stmt_sql)
            .await
            .map_err(|e| format!("MySQL error: {e}"))?;

        let columns_meta: Vec<ResultColumn> = res
            .columns_ref()
            .iter()
            .map(|c| ResultColumn {
                name: c.name_str().to_string(),
                data_type: format!("{:?}", c.column_type()),
                table_name: {
                    let t = c.table_str();
                    if t.is_empty() {
                        None
                    } else {
                        Some(t.to_string())
                    }
                },
            })
            .collect();

        let rows: Vec<Row> = res
            .collect()
            .await
            .map_err(|e| format!("MySQL row read error: {e}"))?;

        let affected = res.affected_rows();
        let dur = st_start.elapsed().as_millis() as u64;

        if !columns_meta.is_empty() {
            let mut out_rows = Vec::with_capacity(rows.len());
            for row in rows {
                let mut vals = Vec::with_capacity(columns_meta.len());
                for i in 0..columns_meta.len() {
                    let mv: MyVal = row.get(i).unwrap_or(MyVal::NULL);
                    vals.push(mysql_val_to_json(mv));
                }
                out_rows.push(vals);
            }
            messages.push(format!(
                "Returned {} row(s) in {} ms",
                out_rows.len(),
                dur
            ));
            result_sets.push(ResultSet {
                columns: columns_meta,
                rows: out_rows,
                affected_rows: affected,
                statement: stmt_sql,
                duration_ms: dur,
            });
        } else {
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

fn mysql_val_to_json(val: MyVal) -> Value {
    match val {
        MyVal::NULL => Value::Null,
        MyVal::Int(i) => json!(i),
        MyVal::UInt(u) => json!(u),
        MyVal::Float(f) => json!(f),
        MyVal::Double(d) => json!(d),
        MyVal::Bytes(b) => match String::from_utf8(b) {
            Ok(s) => Value::String(s),
            Err(e) => {
                let bytes = e.into_bytes();
                let hex: String = bytes.iter().map(|x| format!("{x:02x}")).collect();
                Value::String(format!("0x{hex}"))
            }
        },
        MyVal::Date(y, m, d, h, min, s, us) => {
            if h == 0 && min == 0 && s == 0 && us == 0 {
                Value::String(format!("{y:04}-{m:02}-{d:02}"))
            } else {
                Value::String(format!("{y:04}-{m:02}-{d:02} {h:02}:{min:02}:{s:02}"))
            }
        }
        MyVal::Time(neg, days, h, m, s, _us) => {
            let sign = if neg { "-" } else { "" };
            let total_h = days * 24 + u32::from(h);
            Value::String(format!("{sign}{total_h:02}:{m:02}:{s:02}"))
        }
    }
}
