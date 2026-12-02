use crate::drivers::sql_split::split_sql_statements;
use crate::models::{
    ColumnMeta, ConnectionProfile, DatabaseMetadata, ForeignKeyMeta, IndexMeta,
    QueryExecutionResult, ResultColumn, ResultSet, RoutineMeta, RoutineParam, SchemaObjects,
    TableMeta, TriggerMeta, ViewMeta,
};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Instant;
use tiberius::{AuthMethod, Client, ColumnData, Config, EncryptionLevel};
use tokio::net::TcpStream;
use tokio::sync::Mutex;
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

pub type MssqlClient = Arc<Mutex<Client<Compat<TcpStream>>>>;

pub async fn connect_mssql_client(profile: &ConnectionProfile) -> Result<MssqlClient, String> {
    let host = profile.host.as_deref().unwrap_or("127.0.0.1");
    let port = profile.port.unwrap_or(1433);
    let user = profile.username.as_deref().unwrap_or("sa");
    let pass = profile.password.as_deref().unwrap_or("");
    let db = profile.database.as_deref().unwrap_or("master");

    let mut config = Config::new();
    config.host(host);
    config.port(port);
    config.database(db);
    config.authentication(AuthMethod::sql_server(user, pass));
    if profile.ssl.unwrap_or(false) {
        config.encryption(EncryptionLevel::Required);
        config.trust_cert();
    } else {
        config.encryption(EncryptionLevel::NotSupported);
    }

    let tcp = TcpStream::connect(config.get_addr())
        .await
        .map_err(|e| format!("SQL Server TCP connect failed: {e}"))?;
    tcp.set_nodelay(true).ok();

    let client = Client::connect(config, tcp.compat_write())
        .await
        .map_err(|e| format!("SQL Server TDS handshake failed: {e}"))?;

    Ok(Arc::new(Mutex::new(client)))
}

pub async fn introspect_mssql(client: &MssqlClient) -> Result<DatabaseMetadata, String> {
    let mut guard = client.lock().await;

    let version_row = guard
        .simple_query("SELECT CAST(@@VERSION AS NVARCHAR(256))")
        .await
        .map_err(|e| e.to_string())?
        .into_first_result()
        .await
        .map_err(|e| e.to_string())?;
    let server_version = version_row
        .first()
        .and_then(|r| r.get::<&str, _>(0))
        .unwrap_or("Microsoft SQL Server")
        .lines()
        .next()
        .unwrap_or("Microsoft SQL Server")
        .to_string();

    let mut schemas_map: BTreeMap<String, SchemaObjects> = BTreeMap::new();
    let mut table_lookup: HashMap<(String, String), TableMeta> = HashMap::new();
    let mut view_lookup: HashMap<(String, String), ViewMeta> = HashMap::new();

    // Tables & views
    let obj_rows = guard
        .simple_query(
            "SELECT s.name, o.name, o.type_desc \
             FROM sys.objects o \
             JOIN sys.schemas s ON s.schema_id = o.schema_id \
             WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 \
             ORDER BY s.name, o.name",
        )
        .await
        .map_err(|e| e.to_string())?
        .into_first_result()
        .await
        .map_err(|e| e.to_string())?;

    for row in obj_rows {
        let sname = row.get::<&str, _>(0).unwrap_or("dbo").to_string();
        let oname = row.get::<&str, _>(1).unwrap_or("").to_string();
        let tdesc = row.get::<&str, _>(2).unwrap_or("");
        schemas_map.entry(sname.clone()).or_insert_with(|| SchemaObjects {
            name: sname.clone(),
            tables: Vec::new(),
            views: Vec::new(),
            functions: Vec::new(),
            procedures: Vec::new(),
            triggers: Vec::new(),
        });
        if tdesc == "VIEW" {
            view_lookup.insert(
                (sname.clone(), oname.clone()),
                ViewMeta {
                    schema: sname,
                    name: oname,
                    definition: String::new(),
                    columns: Vec::new(),
                },
            );
        } else {
            table_lookup.insert(
                (sname.clone(), oname.clone()),
                TableMeta {
                    schema: sname,
                    name: oname,
                    columns: Vec::new(),
                    foreign_keys: Vec::new(),
                    indexes: Vec::new(),
                    triggers: Vec::new(),
                    row_count: None,
                    comment: None,
                },
            );
        }
    }

    // Columns
    let col_rows = guard
        .simple_query(
            "SELECT s.name, o.name, c.name, ty.name, c.is_nullable, c.is_identity, c.column_id, \
                    OBJECT_DEFINITION(c.default_object_id), \
                    CAST(CASE WHEN EXISTS ( \
                        SELECT 1 FROM sys.index_columns ic \
                        JOIN sys.indexes i ON i.object_id = ic.object_id AND i.index_id = ic.index_id \
                        WHERE ic.object_id = o.object_id AND ic.column_id = c.column_id AND i.is_primary_key = 1 \
                    ) THEN 1 ELSE 0 END AS INT) \
             FROM sys.columns c \
             JOIN sys.objects o ON o.object_id = c.object_id \
             JOIN sys.schemas s ON s.schema_id = o.schema_id \
             JOIN sys.types ty ON ty.user_type_id = c.user_type_id \
             WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 \
             ORDER BY s.name, o.name, c.column_id",
        )
        .await
        .map_err(|e| e.to_string())?
        .into_first_result()
        .await
        .map_err(|e| e.to_string())?;

    for row in col_rows {
        let sname = row.get::<&str, _>(0).unwrap_or("dbo").to_string();
        let oname = row.get::<&str, _>(1).unwrap_or("").to_string();
        let is_pk = row.get::<i32, _>(8).unwrap_or(0) == 1;
        let col = ColumnMeta {
            name: row.get::<&str, _>(2).unwrap_or("").to_string(),
            data_type: row.get::<&str, _>(3).unwrap_or("").to_string(),
            nullable: row.get::<bool, _>(4).unwrap_or(true),
            is_auto_increment: row.get::<bool, _>(5).unwrap_or(false),
            ordinal_position: row.get::<i32, _>(6).unwrap_or(1),
            default_value: row.get::<&str, _>(7).map(|s| s.to_string()),
            is_primary_key: is_pk,
            is_unique: is_pk,
            comment: None,
        };
        if let Some(t) = table_lookup.get_mut(&(sname.clone(), oname.clone())) {
            t.columns.push(col);
        } else if let Some(v) = view_lookup.get_mut(&(sname, oname)) {
            v.columns.push(col);
        }
    }

    // Foreign Keys
    let fk_rows = guard
        .simple_query(
            "SELECT sp.name, tp.name, fk.name, cp.name, sr.name, tr.name, cr.name, \
                    fk.delete_referential_action_desc, fk.update_referential_action_desc \
             FROM sys.foreign_keys fk \
             JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id \
             JOIN sys.tables tp ON tp.object_id = fk.parent_object_id \
             JOIN sys.schemas sp ON sp.schema_id = tp.schema_id \
             JOIN sys.columns cp ON cp.object_id = tp.object_id AND cp.column_id = fkc.parent_column_id \
             JOIN sys.tables tr ON tr.object_id = fk.referenced_object_id \
             JOIN sys.schemas sr ON sr.schema_id = tr.schema_id \
             JOIN sys.columns cr ON cr.object_id = tr.object_id AND cr.column_id = fkc.referenced_column_id",
        )
        .await
        .map_err(|e| e.to_string())?
        .into_first_result()
        .await
        .map_err(|e| e.to_string())?;

    for row in fk_rows {
        let sname = row.get::<&str, _>(0).unwrap_or("dbo").to_string();
        let tname = row.get::<&str, _>(1).unwrap_or("").to_string();
        if let Some(t) = table_lookup.get_mut(&(sname, tname)) {
            t.foreign_keys.push(ForeignKeyMeta {
                name: row.get::<&str, _>(2).unwrap_or("").to_string(),
                column_name: row.get::<&str, _>(3).unwrap_or("").to_string(),
                referenced_schema: row.get::<&str, _>(4).unwrap_or("dbo").to_string(),
                referenced_table: row.get::<&str, _>(5).unwrap_or("").to_string(),
                referenced_column: row.get::<&str, _>(6).unwrap_or("").to_string(),
                on_delete: row.get::<&str, _>(7).map(|s| s.replace('_', " ")),
                on_update: row.get::<&str, _>(8).map(|s| s.replace('_', " ")),
            });
        }
    }

    // Indexes
    let idx_rows = guard
        .simple_query(
            "SELECT s.name, t.name, i.name, i.is_unique, i.is_primary_key, c.name, i.type_desc \
             FROM sys.indexes i \
             JOIN sys.tables t ON t.object_id = i.object_id \
             JOIN sys.schemas s ON s.schema_id = t.schema_id \
             JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id \
             JOIN sys.columns c ON c.object_id = t.object_id AND c.column_id = ic.column_id \
             WHERE i.name IS NOT NULL AND t.is_ms_shipped = 0 \
             ORDER BY s.name, t.name, i.name, ic.key_ordinal",
        )
        .await
        .map_err(|e| e.to_string())?
        .into_first_result()
        .await
        .map_err(|e| e.to_string())?;

    let mut idx_map: HashMap<(String, String, String), IndexMeta> = HashMap::new();
    for row in idx_rows {
        let sname = row.get::<&str, _>(0).unwrap_or("dbo").to_string();
        let tname = row.get::<&str, _>(1).unwrap_or("").to_string();
        let iname = row.get::<&str, _>(2).unwrap_or("").to_string();
        let entry = idx_map
            .entry((sname, tname, iname.clone()))
            .or_insert_with(|| IndexMeta {
                name: iname,
                columns: Vec::new(),
                is_unique: row.get::<bool, _>(3).unwrap_or(false),
                is_primary: row.get::<bool, _>(4).unwrap_or(false),
                index_type: row.get::<&str, _>(6).map(|s| s.to_string()),
            });
        if let Some(cname) = row.get::<&str, _>(5) {
            entry.columns.push(cname.to_string());
        }
    }
    for ((sname, tname, _), idx) in idx_map {
        if let Some(t) = table_lookup.get_mut(&(sname, tname)) {
            t.indexes.push(idx);
        }
    }

    // Views, Functions, Procedures definitions
    let mod_rows = guard
        .simple_query(
            "SELECT s.name, o.name, o.type, COALESCE(m.definition, '') \
             FROM sys.objects o \
             JOIN sys.schemas s ON s.schema_id = o.schema_id \
             LEFT JOIN sys.sql_modules m ON m.object_id = o.object_id \
             WHERE o.type IN ('V', 'P', 'FN', 'IF', 'TF') AND o.is_ms_shipped = 0 \
             ORDER BY s.name, o.name",
        )
        .await
        .map_err(|e| e.to_string())?
        .into_first_result()
        .await
        .map_err(|e| e.to_string())?;

    for row in mod_rows {
        let sname = row.get::<&str, _>(0).unwrap_or("dbo").to_string();
        let name = row.get::<&str, _>(1).unwrap_or("").to_string();
        let otype = row.get::<&str, _>(2).unwrap_or("").trim();
        let def = row.get::<&str, _>(3).unwrap_or("").to_string();
        if otype == "V" {
            if let Some(v) = view_lookup.get_mut(&(sname, name)) {
                v.definition = def;
            }
        } else {
            let so = schemas_map.entry(sname.clone()).or_insert_with(|| SchemaObjects {
                name: sname.clone(),
                tables: Vec::new(),
                views: Vec::new(),
                functions: Vec::new(),
                procedures: Vec::new(),
                triggers: Vec::new(),
            });
            if otype == "P" {
                so.procedures.push(RoutineMeta {
                    schema: sname,
                    name,
                    kind: "procedure".to_string(),
                    return_type: None,
                    language: Some("T-SQL".to_string()),
                    definition: def,
                    parameters: Vec::<RoutineParam>::new(),
                    comment: None,
                });
            } else {
                so.functions.push(RoutineMeta {
                    schema: sname,
                    name,
                    kind: "function".to_string(),
                    return_type: Some("SQL".to_string()),
                    language: Some("T-SQL".to_string()),
                    definition: def,
                    parameters: Vec::<RoutineParam>::new(),
                    comment: None,
                });
            }
        }
    }

    // Triggers
    let trg_rows = guard
        .simple_query(
            "SELECT s.name, tr.name, o.name, \
                    CASE WHEN tr.is_instead_of_trigger = 1 THEN 'INSTEAD OF' ELSE 'AFTER' END, \
                    COALESCE(m.definition, '') \
             FROM sys.triggers tr \
             JOIN sys.objects o ON o.object_id = tr.parent_id \
             JOIN sys.schemas s ON s.schema_id = o.schema_id \
             LEFT JOIN sys.sql_modules m ON m.object_id = tr.object_id \
             WHERE tr.is_ms_shipped = 0",
        )
        .await
        .map_err(|e| e.to_string())?
        .into_first_result()
        .await
        .map_err(|e| e.to_string())?;

    for row in trg_rows {
        let sname = row.get::<&str, _>(0).unwrap_or("dbo").to_string();
        let tname = row.get::<&str, _>(2).unwrap_or("").to_string();
        let trg = TriggerMeta {
            schema: sname.clone(),
            name: row.get::<&str, _>(1).unwrap_or("").to_string(),
            table_name: tname.clone(),
            timing: row.get::<&str, _>(3).unwrap_or("AFTER").to_string(),
            event: "DML".to_string(),
            definition: row.get::<&str, _>(4).unwrap_or("").to_string(),
        };
        if let Some(tbl) = table_lookup.get_mut(&(sname.clone(), tname)) {
            tbl.triggers.push(trg.clone());
        }
        if let Some(so) = schemas_map.get_mut(&sname) {
            so.triggers.push(trg);
        }
    }

    for ((sname, _), tbl) in table_lookup {
        if let Some(so) = schemas_map.get_mut(&sname) {
            so.tables.push(tbl);
        }
    }
    for ((sname, _), view) in view_lookup {
        if let Some(so) = schemas_map.get_mut(&sname) {
            so.views.push(view);
        }
    }

    Ok(DatabaseMetadata {
        server_version,
        default_schema: "dbo".to_string(),
        schemas: schemas_map.into_values().collect(),
    })
}

pub async fn execute_mssql_sql(
    client: &MssqlClient,
    sql: &str,
) -> Result<QueryExecutionResult, String> {
    let total_start = Instant::now();
    let statements = split_sql_statements(sql);
    let mut guard = client.lock().await;
    let mut result_sets = Vec::new();
    let mut messages = Vec::new();

    for stmt_sql in statements {
        let st_start = Instant::now();
        let results = guard
            .simple_query(&stmt_sql)
            .await
            .map_err(|e| format!("SQL Server error: {e}"))?
            .into_results()
            .await
            .map_err(|e| format!("SQL Server result error: {e}"))?;

        let dur = st_start.elapsed().as_millis() as u64;
        if results.is_empty() {
            messages.push(format!("Statement executed in {dur} ms"));
            result_sets.push(ResultSet {
                columns: vec![],
                rows: vec![],
                affected_rows: 0,
                statement: stmt_sql,
                duration_ms: dur,
            });
            continue;
        }

        for set in results {
            let columns: Vec<ResultColumn> = set
                .first()
                .map(|r| {
                    r.columns()
                        .iter()
                        .map(|c| ResultColumn {
                            name: c.name().to_string(),
                            data_type: format!("{:?}", c.column_type()),
                            table_name: None,
                        })
                        .collect()
                })
                .unwrap_or_default();

            let mut out_rows = Vec::with_capacity(set.len());
            for row in set {
                let mut row_vals = Vec::with_capacity(row.len());
                for val in row.into_iter() {
                    row_vals.push(tds_val_to_json(val));
                }
                out_rows.push(row_vals);
            }
            messages.push(format!(
                "Returned {} row(s) in {} ms",
                out_rows.len(),
                dur
            ));
            result_sets.push(ResultSet {
                columns,
                rows: out_rows,
                affected_rows: 0,
                statement: stmt_sql.clone(),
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

fn tds_val_to_json(val: ColumnData<'_>) -> Value {
    match val {
        ColumnData::U8(Some(v)) => json!(v),
        ColumnData::I16(Some(v)) => json!(v),
        ColumnData::I32(Some(v)) => json!(v),
        ColumnData::I64(Some(v)) => json!(v),
        ColumnData::F32(Some(v)) => json!(v),
        ColumnData::F64(Some(v)) => json!(v),
        ColumnData::Bit(Some(v)) => json!(v),
        ColumnData::String(Some(s)) => Value::String(s.into_owned()),
        ColumnData::Guid(Some(g)) => Value::String(g.to_string()),
        ColumnData::Numeric(Some(n)) => Value::String(n.to_string()),
        ColumnData::Xml(Some(x)) => Value::String(format!("{x}")),
        ColumnData::Binary(Some(b)) => {
            let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
            Value::String(format!("0x{hex}"))
        }
        ColumnData::DateTime(Some(d)) => Value::String(format!("{d:?}")),
        ColumnData::SmallDateTime(Some(d)) => Value::String(format!("{d:?}")),
        ColumnData::Date(Some(d)) => Value::String(format!("{d:?}")),
        ColumnData::Time(Some(t)) => Value::String(format!("{t:?}")),
        ColumnData::DateTime2(Some(d)) => Value::String(format!("{d:?}")),
        ColumnData::DateTimeOffset(Some(d)) => Value::String(format!("{d:?}")),
        _ => Value::Null,
    }
}
