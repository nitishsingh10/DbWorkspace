use crate::models::{
    ColumnMeta, ConnectionProfile, DatabaseMetadata, IndexMeta, QueryExecutionResult,
    ResultColumn, ResultSet, SchemaObjects, TableMeta,
};
use futures_util::stream::TryStreamExt;
use mongodb::bson::{doc, oid::ObjectId, Bson, Document};
use mongodb::{Client, Collection};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::str::FromStr;
use std::time::Instant;

pub struct MongoSession {
    pub client: Client,
    pub default_db: String,
}

pub async fn connect_mongo(profile: &ConnectionProfile) -> Result<MongoSession, String> {
    let uri = if let Some(ref u) = profile.uri {
        if !u.trim().is_empty() {
            u.trim().to_string()
        } else {
            build_mongo_uri(profile)
        }
    } else {
        build_mongo_uri(profile)
    };

    let client = Client::with_uri_str(&uri)
        .await
        .map_err(|e| format!("Failed to parse/open MongoDB URI: {e}"))?;

    let default_db = profile
        .database
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("test")
        .to_string();

    client
        .database(&default_db)
        .run_command(doc! { "ping": 1 })
        .await
        .map_err(|e| format!("MongoDB connection failed: {e}"))?;

    Ok(MongoSession { client, default_db })
}

fn build_mongo_uri(profile: &ConnectionProfile) -> String {
    let host = profile.host.as_deref().unwrap_or("127.0.0.1");
    let port = profile.port.unwrap_or(27017);
    let db = profile.database.as_deref().unwrap_or("test");
    let tls_param = if profile.ssl.unwrap_or(false) {
        "?tls=true"
    } else {
        ""
    };
    match (&profile.username, &profile.password) {
        (Some(u), Some(p)) if !u.is_empty() => {
            format!("mongodb://{u}:{p}@{host}:{port}/{db}{tls_param}")
        }
        _ => format!("mongodb://{host}:{port}/{db}{tls_param}"),
    }
}

pub async fn introspect_mongo(
    session: &MongoSession,
    target_db: Option<&str>,
) -> Result<DatabaseMetadata, String> {
    let db_name = target_db
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&session.default_db);

    let db = session.client.database(db_name);
    let coll_names = db
        .list_collection_names()
        .await
        .map_err(|e| format!("Failed to list MongoDB collections: {e}"))?;

    let mut tables = Vec::new();
    for cname in coll_names {
        let coll: Collection<Document> = db.collection(&cname);
        let count = coll.estimated_document_count().await.ok().map(|v| v as i64);
        let mut cursor = coll.find(doc! {}).limit(20).await.map_err(|e| e.to_string())?;
        let mut keys = BTreeSet::new();
        keys.insert("_id".to_string());
        while let Some(d) = cursor.try_next().await.map_err(|e| e.to_string())? {
            for k in d.keys() {
                keys.insert(k.clone());
            }
        }
        let columns = keys
            .into_iter()
            .enumerate()
            .map(|(i, k)| ColumnMeta {
                name: k.clone(),
                data_type: "BSON".to_string(),
                nullable: k != "_id",
                is_primary_key: k == "_id",
                is_unique: k == "_id",
                is_auto_increment: false,
                default_value: None,
                comment: None,
                ordinal_position: (i + 1) as i32,
            })
            .collect();

        tables.push(TableMeta {
            schema: db_name.to_string(),
            name: cname,
            columns,
            foreign_keys: vec![],
            indexes: vec![IndexMeta {
                name: "_id_".to_string(),
                columns: vec!["_id".to_string()],
                is_unique: true,
                is_primary: true,
                index_type: Some("BTREE".to_string()),
            }],
            triggers: vec![],
            row_count: count,
            comment: Some("MongoDB Collection".to_string()),
        });
    }

    Ok(DatabaseMetadata {
        server_version: "MongoDB Server".to_string(),
        default_schema: db_name.to_string(),
        schemas: vec![SchemaObjects {
            name: db_name.to_string(),
            tables,
            views: vec![],
            functions: vec![],
            procedures: vec![],
            triggers: vec![],
        }],
    })
}

pub async fn list_mongo_documents(
    session: &MongoSession,
    database: &str,
    collection: &str,
) -> Result<Vec<Value>, String> {
    let db_name = if database.trim().is_empty() {
        &session.default_db
    } else {
        database
    };
    let coll: Collection<Document> = session.client.database(db_name).collection(collection);
    let mut cursor = coll
        .find(doc! {})
        .limit(200)
        .await
        .map_err(|e| format!("MongoDB find failed: {e}"))?;
    let mut docs = Vec::new();
    while let Some(d) = cursor.try_next().await.map_err(|e| e.to_string())? {
        docs.push(bson_doc_to_json(&d));
    }
    Ok(docs)
}

pub async fn upsert_mongo_document(
    session: &MongoSession,
    database: &str,
    collection: &str,
    raw_doc: Value,
) -> Result<Value, String> {
    let db_name = if database.trim().is_empty() {
        &session.default_db
    } else {
        database
    };
    let coll: Collection<Document> = session.client.database(db_name).collection(collection);
    let mut doc = json_to_bson_doc(&raw_doc)?;

    if let Some(id_val) = doc.get("_id").cloned() {
        let filter = doc! { "_id": id_val.clone() };
        coll.replace_one(filter, &doc)
            .upsert(true)
            .await
            .map_err(|e| format!("MongoDB upsert failed: {e}"))?;
    } else {
        let oid = ObjectId::new();
        doc.insert("_id", oid);
        coll.insert_one(&doc)
            .await
            .map_err(|e| format!("MongoDB insert failed: {e}"))?;
    }
    Ok(bson_doc_to_json(&doc))
}

pub async fn delete_mongo_document(
    session: &MongoSession,
    database: &str,
    collection: &str,
    id_str: &str,
) -> Result<(), String> {
    let db_name = if database.trim().is_empty() {
        &session.default_db
    } else {
        database
    };
    let coll: Collection<Document> = session.client.database(db_name).collection(collection);
    let filter = if let Ok(oid) = ObjectId::from_str(id_str) {
        doc! { "_id": oid }
    } else {
        doc! { "_id": id_str }
    };
    coll.delete_one(filter)
        .await
        .map_err(|e| format!("MongoDB delete failed: {e}"))?;
    Ok(())
}

pub async fn execute_mongo_query(
    session: &MongoSession,
    script: &str,
) -> Result<QueryExecutionResult, String> {
    let total_start = Instant::now();
    let db = session.client.database(&session.default_db);
    let mut result_sets = Vec::new();
    let mut messages = Vec::new();

    for raw in script.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        let st_start = Instant::now();
        let lower = raw.to_ascii_lowercase();
        if lower == "show dbs" || lower == "show databases" {
            let dbs = session
                .client
                .list_database_names()
                .await
                .map_err(|e| e.to_string())?;
            let rows = dbs.into_iter().map(|n| vec![Value::String(n)]).collect::<Vec<_>>();
            messages.push(format!("Found {} database(s)", rows.len()));
            result_sets.push(ResultSet {
                columns: vec![ResultColumn {
                    name: "database".to_string(),
                    data_type: "STRING".to_string(),
                    table_name: None,
                }],
                rows,
                affected_rows: 0,
                statement: raw.to_string(),
                duration_ms: st_start.elapsed().as_millis() as u64,
            });
            continue;
        }
        if lower == "show collections" {
            let cols = db
                .list_collection_names()
                .await
                .map_err(|e| e.to_string())?;
            let rows = cols.into_iter().map(|n| vec![Value::String(n)]).collect::<Vec<_>>();
            messages.push(format!("Found {} collection(s)", rows.len()));
            result_sets.push(ResultSet {
                columns: vec![ResultColumn {
                    name: "collection".to_string(),
                    data_type: "STRING".to_string(),
                    table_name: None,
                }],
                rows,
                affected_rows: 0,
                statement: raw.to_string(),
                duration_ms: st_start.elapsed().as_millis() as u64,
            });
            continue;
        }

        // Parse db.<collection>.<op>(...)
        let rest = raw
            .strip_prefix("db.")
            .ok_or_else(|| format!("Unsupported MongoDB statement: `{raw}`"))?;
        let dot_pos = rest
            .find('.')
            .ok_or_else(|| format!("Expected db.<collection>.<operation>(...) in `{raw}`"))?;
        let coll_name = &rest[..dot_pos];
        let op_part = &rest[dot_pos + 1..];
        let paren_start = op_part
            .find('(')
            .ok_or_else(|| format!("Missing `(` in `{raw}`"))?;
        let paren_end = op_part
            .rfind(')')
            .ok_or_else(|| format!("Missing `)` in `{raw}`"))?;
        let op = op_part[..paren_start].trim();
        let args_str = op_part[paren_start + 1..paren_end].trim();
        let args = parse_mongo_args(args_str)?;
        let coll: Collection<Document> = db.collection(coll_name);

        match op {
            "find" => {
                let filter = args
                    .first()
                    .map(json_to_bson_doc)
                    .transpose()?
                    .unwrap_or_default();
                let mut cursor = coll.find(filter).limit(200).await.map_err(|e| e.to_string())?;
                let mut docs = Vec::new();
                while let Some(d) = cursor.try_next().await.map_err(|e| e.to_string())? {
                    docs.push(bson_doc_to_json(&d));
                }
                let mut keys = BTreeSet::new();
                for d in &docs {
                    if let Value::Object(map) = d {
                        for k in map.keys() {
                            keys.insert(k.clone());
                        }
                    }
                }
                let cols: Vec<String> = keys.into_iter().collect();
                let rows = docs
                    .into_iter()
                    .map(|d| {
                        cols.iter()
                            .map(|c| d.get(c).cloned().unwrap_or(Value::Null))
                            .collect()
                    })
                    .collect::<Vec<Vec<Value>>>();
                let dur = st_start.elapsed().as_millis() as u64;
                messages.push(format!("Returned {} document(s) in {} ms", rows.len(), dur));
                result_sets.push(ResultSet {
                    columns: cols
                        .into_iter()
                        .map(|c| ResultColumn {
                            name: c,
                            data_type: "JSON".to_string(),
                            table_name: Some(coll_name.to_string()),
                        })
                        .collect(),
                    rows,
                    affected_rows: 0,
                    statement: raw.to_string(),
                    duration_ms: dur,
                });
            }
            "countDocuments" => {
                let filter = args
                    .first()
                    .map(json_to_bson_doc)
                    .transpose()?
                    .unwrap_or_default();
                let cnt = coll
                    .count_documents(filter)
                    .await
                    .map_err(|e| e.to_string())?;
                result_sets.push(ResultSet {
                    columns: vec![ResultColumn {
                        name: "count".to_string(),
                        data_type: "INTEGER".to_string(),
                        table_name: Some(coll_name.to_string()),
                    }],
                    rows: vec![vec![json!(cnt)]],
                    affected_rows: 0,
                    statement: raw.to_string(),
                    duration_ms: st_start.elapsed().as_millis() as u64,
                });
            }
            "insertOne" => {
                let doc_val = args.first().ok_or("insertOne requires a document")?;
                let doc = json_to_bson_doc(doc_val)?;
                let res = coll.insert_one(doc).await.map_err(|e| e.to_string())?;
                messages.push("Inserted 1 document".to_string());
                result_sets.push(ResultSet {
                    columns: vec![ResultColumn {
                        name: "insertedId".to_string(),
                        data_type: "STRING".to_string(),
                        table_name: Some(coll_name.to_string()),
                    }],
                    rows: vec![vec![bson_to_json(&res.inserted_id)]],
                    affected_rows: 1,
                    statement: raw.to_string(),
                    duration_ms: st_start.elapsed().as_millis() as u64,
                });
            }
            "updateMany" => {
                let filter = args
                    .first()
                    .map(json_to_bson_doc)
                    .transpose()?
                    .unwrap_or_default();
                let update = args
                    .get(1)
                    .map(json_to_bson_doc)
                    .transpose()?
                    .unwrap_or_default();
                let res = coll
                    .update_many(filter, update)
                    .await
                    .map_err(|e| e.to_string())?;
                messages.push(format!("Modified {} document(s)", res.modified_count));
                result_sets.push(ResultSet {
                    columns: vec![],
                    rows: vec![],
                    affected_rows: res.modified_count,
                    statement: raw.to_string(),
                    duration_ms: st_start.elapsed().as_millis() as u64,
                });
            }
            "deleteMany" => {
                let filter = args
                    .first()
                    .map(json_to_bson_doc)
                    .transpose()?
                    .unwrap_or_default();
                let res = coll.delete_many(filter).await.map_err(|e| e.to_string())?;
                messages.push(format!("Deleted {} document(s)", res.deleted_count));
                result_sets.push(ResultSet {
                    columns: vec![],
                    rows: vec![],
                    affected_rows: res.deleted_count,
                    statement: raw.to_string(),
                    duration_ms: st_start.elapsed().as_millis() as u64,
                });
            }
            other => {
                return Err(format!("Unsupported MongoDB operation `{other}`"));
            }
        }
    }

    Ok(QueryExecutionResult {
        result_sets,
        total_duration_ms: total_start.elapsed().as_millis() as u64,
        messages,
    })
}

fn parse_mongo_args(raw: &str) -> Result<Vec<Value>, String> {
    if raw.is_empty() {
        return Ok(vec![]);
    }
    serde_json::from_str::<Vec<Value>>(&format!("[{raw}]"))
        .map_err(|e| format!("Invalid JSON arguments in Mongo query (use double-quoted JSON keys): {e}"))
}

fn json_to_bson_doc(val: &Value) -> Result<Document, String> {
    let b = mongodb::bson::to_bson(val)
        .map_err(|e| format!("Failed to convert JSON to BSON: {e}"))?;
    match b {
        Bson::Document(d) => Ok(d),
        _ => Err("Expected JSON object".to_string()),
    }
}

fn bson_doc_to_json(doc: &Document) -> Value {
    let mut map = serde_json::Map::new();
    for (k, v) in doc {
        map.insert(k.clone(), bson_to_json(v));
    }
    Value::Object(map)
}

fn bson_to_json(b: &Bson) -> Value {
    match b {
        Bson::Null => Value::Null,
        Bson::Boolean(v) => json!(v),
        Bson::Int32(v) => json!(v),
        Bson::Int64(v) => json!(v),
        Bson::Double(v) => json!(v),
        Bson::String(s) => Value::String(s.clone()),
        Bson::ObjectId(oid) => Value::String(oid.to_hex()),
        Bson::DateTime(dt) => Value::String(dt.try_to_rfc3339_string().unwrap_or_default()),
        Bson::Array(arr) => Value::Array(arr.iter().map(bson_to_json).collect()),
        Bson::Document(d) => bson_doc_to_json(d),
        other => Value::String(format!("{other}")),
    }
}
