use crate::drivers::sql_split::split_sql_statements;
use crate::models::{
    ColumnMeta, ConnectionProfile, DatabaseMetadata, ForeignKeyMeta, IndexMeta,
    QueryExecutionResult, ResultColumn, ResultSet, RoutineMeta, RoutineParam, SchemaObjects,
    TableMeta, TriggerMeta, ViewMeta,
};
use native_tls::TlsConnector;
use postgres_native_tls::MakeTlsConnector;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Instant;
use tokio_postgres::{Client, NoTls, SimpleQueryMessage};

pub async fn connect_postgres_client(profile: &ConnectionProfile) -> Result<Arc<Client>, String> {
    let conn_str = if let Some(ref uri) = profile.uri {
        if !uri.trim().is_empty() {
            uri.trim().to_string()
        } else {
            build_pg_conn_str(profile)
        }
    } else {
        build_pg_conn_str(profile)
    };

    let use_ssl = profile.ssl.unwrap_or(false)
        || conn_str.contains("sslmode=require")
        || conn_str.contains("sslmode=verify");

    if use_ssl {
        let tls = TlsConnector::builder()
            .danger_accept_invalid_certs(true)
            .build()
            .map_err(|e| format!("Failed to build TLS connector: {e}"))?;
        let connector = MakeTlsConnector::new(tls);
        let (client, connection) = tokio_postgres::connect(&conn_str, connector)
            .await
            .map_err(|e| format!("PostgreSQL TLS connection failed: {e}"))?;
        tokio::spawn(async move {
            let _ = connection.await;
        });
        Ok(Arc::new(client))
    } else {
        let (client, connection) = tokio_postgres::connect(&conn_str, NoTls)
            .await
            .map_err(|e| format!("PostgreSQL connection failed: {e}"))?;
        tokio::spawn(async move {
            let _ = connection.await;
        });
        Ok(Arc::new(client))
    }
}

fn build_pg_conn_str(profile: &ConnectionProfile) -> String {
    let host = profile.host.as_deref().unwrap_or("127.0.0.1");
    let port = profile.port.unwrap_or(5432);
    let user = profile.username.as_deref().unwrap_or("postgres");
    let pass = profile.password.as_deref().unwrap_or("");
    let db = profile.database.as_deref().unwrap_or("postgres");
    format!(
        "host={} port={} user={} password={} dbname={} connect_timeout=10",
        escape_kv(host),
        port,
        escape_kv(user),
        escape_kv(pass),
        escape_kv(db)
    )
}

fn escape_kv(s: &str) -> String {
    if s.is_empty() || s.contains(' ') || s.contains('\'') || s.contains('\\') {
        format!("'{}'", s.replace('\\', "\\\\").replace('\'', "\\'"))
    } else {
        s.to_string()
    }
}

pub async fn introspect_postgres(client: &Client) -> Result<DatabaseMetadata, String> {
    let server_version: String = client
        .query_one("SELECT version()", &[])
        .await
        .map(|r| r.get::<_, String>(0))
        .unwrap_or_else(|_| "PostgreSQL".to_string());

    let default_schema: String = client
        .query_one("SELECT current_schema()::text", &[])
        .await
        .ok()
        .and_then(|r| r.get::<_, Option<String>>(0))
        .unwrap_or_else(|| "public".to_string());

    let schema_rows = client
        .query(
            "SELECT nspname FROM pg_namespace \
             WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') \
               AND nspname NOT LIKE 'pg_temp_%' AND nspname NOT LIKE 'pg_toast_temp_%' \
             ORDER BY CASE WHEN nspname = 'public' THEN 0 ELSE 1 END, nspname",
            &[],
        )
        .await
        .map_err(|e| e.to_string())?;

    let schema_names: Vec<String> = schema_rows.into_iter().map(|r| r.get(0)).collect();

    // Tables and row counts
    let table_rows = client
        .query(
            "SELECT n.nspname, c.relname, c.relkind::text, \
                    CASE WHEN c.reltuples >= 0 THEN c.reltuples::bigint ELSE NULL END, \
                    obj_description(c.oid, 'pg_class') \
             FROM pg_class c \
             JOIN pg_namespace n ON n.oid = c.relnamespace \
             WHERE n.nspname = ANY($1) AND c.relkind IN ('r', 'p', 'v', 'm') \
             ORDER BY n.nspname, c.relname",
            &[&schema_names],
        )
        .await
        .map_err(|e| e.to_string())?;

    let mut schemas_map: BTreeMap<String, SchemaObjects> = BTreeMap::new();
    for s in &schema_names {
        schemas_map.insert(
            s.clone(),
            SchemaObjects {
                name: s.clone(),
                tables: Vec::new(),
                views: Vec::new(),
                functions: Vec::new(),
                procedures: Vec::new(),
                triggers: Vec::new(),
            },
        );
    }

    let mut table_lookup: HashMap<(String, String), TableMeta> = HashMap::new();
    let mut view_lookup: HashMap<(String, String), ViewMeta> = HashMap::new();

    for row in table_rows {
        let sname: String = row.get(0);
        let rname: String = row.get(1);
        let relkind: String = row.get(2);
        let row_count: Option<i64> = row.get(3);
        let comment: Option<String> = row.get(4);
        if relkind == "v" || relkind == "m" {
            view_lookup.insert(
                (sname.clone(), rname.clone()),
                ViewMeta {
                    schema: sname,
                    name: rname,
                    definition: String::new(),
                    columns: Vec::new(),
                },
            );
        } else {
            table_lookup.insert(
                (sname.clone(), rname.clone()),
                TableMeta {
                    schema: sname,
                    name: rname,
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

    // Columns + PK/UQ
    let col_rows = client
        .query(
            "SELECT c.table_schema, c.table_name, c.column_name, \
                    COALESCE(pg_catalog.format_type(a.atttypid, a.atttypmod), c.data_type), \
                    c.is_nullable = 'YES', \
                    c.column_default, \
                    c.ordinal_position::int4, \
                    EXISTS ( \
                        SELECT 1 FROM pg_constraint con \
                        WHERE con.conrelid = cls.oid AND con.contype = 'p' AND a.attnum = ANY(con.conkey) \
                    ) AS is_pk, \
                    EXISTS ( \
                        SELECT 1 FROM pg_constraint con \
                        WHERE con.conrelid = cls.oid AND con.contype IN ('p', 'u') AND array_length(con.conkey, 1) = 1 AND a.attnum = ANY(con.conkey) \
                    ) AS is_uq, \
                    (c.is_identity = 'YES' OR COALESCE(c.column_default, '') LIKE 'nextval(%') AS is_ai, \
                    col_description(cls.oid, a.attnum) \
             FROM information_schema.columns c \
             JOIN pg_namespace n ON n.nspname = c.table_schema \
             JOIN pg_class cls ON cls.relnamespace = n.oid AND cls.relname = c.table_name \
             JOIN pg_attribute a ON a.attrelid = cls.oid AND a.attname = c.column_name \
             WHERE c.table_schema = ANY($1) \
             ORDER BY c.table_schema, c.table_name, c.ordinal_position",
            &[&schema_names],
        )
        .await
        .map_err(|e| e.to_string())?;

    for row in col_rows {
        let sname: String = row.get(0);
        let tname: String = row.get(1);
        let col = ColumnMeta {
            name: row.get(2),
            data_type: row.get(3),
            nullable: row.get(4),
            default_value: row.get(5),
            ordinal_position: row.get(6),
            is_primary_key: row.get(7),
            is_unique: row.get(8),
            is_auto_increment: row.get(9),
            comment: row.get(10),
        };
        if let Some(t) = table_lookup.get_mut(&(sname.clone(), tname.clone())) {
            t.columns.push(col);
        } else if let Some(v) = view_lookup.get_mut(&(sname, tname)) {
            v.columns.push(col);
        }
    }

    // Foreign Keys
    let fk_rows = client
        .query(
            "SELECT tc.table_schema, tc.table_name, tc.constraint_name, kcu.column_name, \
                    ccu.table_schema AS ref_schema, ccu.table_name AS ref_table, ccu.column_name AS ref_column, \
                    rc.delete_rule, rc.update_rule \
             FROM information_schema.table_constraints tc \
             JOIN information_schema.key_column_usage kcu \
               ON tc.constraint_name = kcu.constraint_name AND tc.constraint_schema = kcu.constraint_schema \
             JOIN information_schema.constraint_column_usage ccu \
               ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.constraint_schema \
             JOIN information_schema.referential_constraints rc \
               ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.constraint_schema \
             WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = ANY($1) \
             ORDER BY tc.table_schema, tc.table_name, kcu.ordinal_position",
            &[&schema_names],
        )
        .await
        .map_err(|e| e.to_string())?;

    for row in fk_rows {
        let sname: String = row.get(0);
        let tname: String = row.get(1);
        if let Some(t) = table_lookup.get_mut(&(sname, tname)) {
            t.foreign_keys.push(ForeignKeyMeta {
                name: row.get(2),
                column_name: row.get(3),
                referenced_schema: row.get(4),
                referenced_table: row.get(5),
                referenced_column: row.get(6),
                on_delete: row.get(7),
                on_update: row.get(8),
            });
        }
    }

    // Indexes
    let idx_rows = client
        .query(
            "SELECT n.nspname, ct.relname, ci.relname, idx.indisunique, idx.indisprimary, \
                    ARRAY( \
                        SELECT a.attname FROM unnest(idx.indkey) WITH ORDINALITY AS k(attnum, ord) \
                        JOIN pg_attribute a ON a.attrelid = ct.oid AND a.attnum = k.attnum \
                        ORDER BY k.ord \
                    )::text[], \
                    am.amname \
             FROM pg_index idx \
             JOIN pg_class ct ON ct.oid = idx.indrelid \
             JOIN pg_class ci ON ci.oid = idx.indexrelid \
             JOIN pg_namespace n ON n.oid = ct.relnamespace \
             JOIN pg_am am ON am.oid = ci.relam \
             WHERE n.nspname = ANY($1) \
             ORDER BY n.nspname, ct.relname, ci.relname",
            &[&schema_names],
        )
        .await
        .map_err(|e| e.to_string())?;

    for row in idx_rows {
        let sname: String = row.get(0);
        let tname: String = row.get(1);
        if let Some(t) = table_lookup.get_mut(&(sname, tname)) {
            t.indexes.push(IndexMeta {
                name: row.get(2),
                is_unique: row.get(3),
                is_primary: row.get(4),
                columns: row.get(5),
                index_type: Some(row.get(6)),
            });
        }
    }

    // View definitions
    let view_rows = client
        .query(
            "SELECT schemaname, viewname, COALESCE(definition, '') FROM pg_views WHERE schemaname = ANY($1) \
             UNION ALL \
             SELECT schemaname, matviewname, COALESCE(definition, '') FROM pg_matviews WHERE schemaname = ANY($1)",
            &[&schema_names],
        )
        .await
        .map_err(|e| e.to_string())?;

    for row in view_rows {
        let sname: String = row.get(0);
        let vname: String = row.get(1);
        if let Some(v) = view_lookup.get_mut(&(sname, vname)) {
            v.definition = row.get(2);
        }
    }

    // Functions & Stored Procedures
    let routine_rows = client
        .query(
            "SELECT n.nspname, p.proname, p.prokind::text, \
                    pg_catalog.pg_get_function_result(p.oid), \
                    l.lanname, \
                    COALESCE(pg_catalog.pg_get_functiondef(p.oid), p.prosrc), \
                    pg_catalog.pg_get_function_identity_arguments(p.oid), \
                    obj_description(p.oid, 'pg_proc') \
             FROM pg_proc p \
             JOIN pg_namespace n ON n.oid = p.pronamespace \
             JOIN pg_language l ON l.oid = p.prolang \
             WHERE n.nspname = ANY($1) AND p.prokind IN ('f', 'p') \
             ORDER BY n.nspname, p.proname",
            &[&schema_names],
        )
        .await
        .map_err(|e| e.to_string())?;

    for row in routine_rows {
        let sname: String = row.get(0);
        let name: String = row.get(1);
        let prokind: String = row.get(2);
        let return_type: Option<String> = row.get(3);
        let language: Option<String> = row.get(4);
        let definition: String = row.get(5);
        let args_str: String = row.get(6);
        let comment: Option<String> = row.get(7);

        let parameters = parse_pg_args(&args_str);
        if let Some(so) = schemas_map.get_mut(&sname) {
            if prokind == "p" {
                so.procedures.push(RoutineMeta {
                    schema: sname,
                    name,
                    kind: "procedure".to_string(),
                    return_type: None,
                    language,
                    definition,
                    parameters,
                    comment,
                });
            } else {
                so.functions.push(RoutineMeta {
                    schema: sname,
                    name,
                    kind: "function".to_string(),
                    return_type,
                    language,
                    definition,
                    parameters,
                    comment,
                });
            }
        }
    }

    // Triggers
    let trg_rows = client
        .query(
            "SELECT n.nspname, t.tgname, c.relname, \
                    CASE WHEN (t.tgtype & 2) > 0 THEN 'BEFORE' WHEN (t.tgtype & 64) > 0 THEN 'INSTEAD OF' ELSE 'AFTER' END, \
                    TRIM(BOTH ' ' FROM CONCAT_WS(' OR ', \
                        CASE WHEN (t.tgtype & 4) > 0 THEN 'INSERT' END, \
                        CASE WHEN (t.tgtype & 8) > 0 THEN 'DELETE' END, \
                        CASE WHEN (t.tgtype & 16) > 0 THEN 'UPDATE' END)), \
                    pg_get_triggerdef(t.oid) \
             FROM pg_trigger t \
             JOIN pg_class c ON c.oid = t.tgrelid \
             JOIN pg_namespace n ON n.oid = c.relnamespace \
             WHERE NOT t.tgisinternal AND n.nspname = ANY($1) \
             ORDER BY n.nspname, t.tgname",
            &[&schema_names],
        )
        .await
        .map_err(|e| e.to_string())?;

    for row in trg_rows {
        let sname: String = row.get(0);
        let tname: String = row.get(2);
        let trg = TriggerMeta {
            schema: sname.clone(),
            name: row.get(1),
            table_name: tname.clone(),
            timing: row.get(3),
            event: row.get(4),
            definition: row.get(5),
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

    for so in schemas_map.values_mut() {
        so.tables.sort_by(|a, b| a.name.cmp(&b.name));
        so.views.sort_by(|a, b| a.name.cmp(&b.name));
    }

    Ok(DatabaseMetadata {
        server_version,
        default_schema,
        schemas: schemas_map.into_values().collect(),
    })
}

fn parse_pg_args(args: &str) -> Vec<RoutineParam> {
    if args.trim().is_empty() {
        return vec![];
    }
    args.split(',')
        .map(|part| {
            let tokens: Vec<&str> = part.trim().split_whitespace().collect();
            let mut mode = "IN".to_string();
            let mut idx = 0;
            if let Some(first) = tokens.first() {
                let u = first.to_ascii_uppercase();
                if u == "IN" || u == "OUT" || u == "INOUT" || u == "VARIADIC" {
                    mode = u;
                    idx = 1;
                }
            }
            let rest = &tokens[idx..];
            if rest.len() >= 2 {
                RoutineParam {
                    name: rest[0].to_string(),
                    mode,
                    data_type: rest[1..].join(" "),
                    default_value: None,
                }
            } else {
                RoutineParam {
                    name: String::new(),
                    mode,
                    data_type: rest.join(" "),
                    default_value: None,
                }
            }
        })
        .collect()
}

pub async fn execute_postgres_sql(
    client: &Client,
    sql: &str,
) -> Result<QueryExecutionResult, String> {
    let total_start = Instant::now();
    let statements = split_sql_statements(sql);
    let mut result_sets = Vec::new();
    let mut messages = Vec::new();

    for stmt_sql in statements {
        let st_start = Instant::now();
        let prepared_types: Option<Vec<String>> = match client.prepare(&stmt_sql).await {
            Ok(prepared) => Some(
                prepared
                    .columns()
                    .iter()
                    .map(|c| c.type_().name().to_string())
                    .collect(),
            ),
            Err(_) => None,
        };

        let msgs = client
            .simple_query(&stmt_sql)
            .await
            .map_err(|e| format!("PostgreSQL error: {e}"))?;

        let mut cols: Option<Vec<ResultColumn>> = None;
        let mut rows_out: Vec<Vec<Value>> = Vec::new();
        let mut affected: u64 = 0;

        for msg in msgs {
            match msg {
                SimpleQueryMessage::Row(row) => {
                    if cols.is_none() {
                        cols = Some(
                            row.columns()
                                .iter()
                                .enumerate()
                                .map(|(i, c)| ResultColumn {
                                    name: c.name().to_string(),
                                    data_type: prepared_types
                                        .as_ref()
                                        .and_then(|t| t.get(i))
                                        .cloned()
                                        .unwrap_or_else(|| "text".to_string()),
                                    table_name: None,
                                })
                                .collect(),
                        );
                    }
                    let col_list = cols.as_ref().unwrap();
                    let mut row_vals = Vec::with_capacity(col_list.len());
                    for (i, col_meta) in col_list.iter().enumerate() {
                        let val = match row.get(i) {
                            None => Value::Null,
                            Some(s) => pg_str_to_json(s, &col_meta.data_type),
                        };
                        row_vals.push(val);
                    }
                    rows_out.push(row_vals);
                }
                SimpleQueryMessage::CommandComplete(count) => {
                    affected = count;
                }
                _ => {}
            }
        }

        let dur = st_start.elapsed().as_millis() as u64;
        if let Some(columns) = cols {
            messages.push(format!(
                "Returned {} row(s) in {} ms",
                rows_out.len(),
                dur
            ));
            result_sets.push(ResultSet {
                columns,
                rows: rows_out,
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

fn pg_str_to_json(s: &str, pg_type: &str) -> Value {
    match pg_type {
        "bool" => Value::Bool(s == "t" || s.eq_ignore_ascii_case("true")),
        "int2" | "int4" | "int8" => s
            .parse::<i64>()
            .map(|v| json!(v))
            .unwrap_or_else(|_| Value::String(s.to_string())),
        "float4" | "float8" => s
            .parse::<f64>()
            .map(|v| json!(v))
            .unwrap_or_else(|_| Value::String(s.to_string())),
        "json" | "jsonb" => serde_json::from_str(s).unwrap_or_else(|_| Value::String(s.to_string())),
        _ => Value::String(s.to_string()),
    }
}
