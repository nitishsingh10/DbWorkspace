use crate::models::{
    ColumnMeta, ConnectionProfile, DatabaseMetadata, QueryExecutionResult, ResultColumn, ResultSet,
    SchemaObjects, TableMeta,
};
use redis::aio::MultiplexedConnection;
use serde_json::{json, Value};
use std::time::Instant;
use tokio::sync::Mutex;

pub async fn connect_redis(profile: &ConnectionProfile) -> Result<Mutex<MultiplexedConnection>, String> {
    let url = if let Some(ref uri) = profile.uri {
        if !uri.trim().is_empty() {
            uri.trim().to_string()
        } else {
            build_redis_url(profile)
        }
    } else {
        build_redis_url(profile)
    };

    let client =
        redis::Client::open(url).map_err(|e| format!("Invalid Redis connection URI: {e}"))?;
    let mut conn = client
        .get_multiplexed_async_connection()
        .await
        .map_err(|e| format!("Failed to connect to Redis: {e}"))?;

    let _: String = redis::cmd("PING")
        .query_async(&mut conn)
        .await
        .map_err(|e| format!("Redis PING failed: {e}"))?;

    Ok(Mutex::new(conn))
}

fn build_redis_url(profile: &ConnectionProfile) -> String {
    let host = profile.host.as_deref().unwrap_or("127.0.0.1");
    let port = profile.port.unwrap_or(6379);
    let scheme = if profile.ssl.unwrap_or(false) {
        "rediss"
    } else {
        "redis"
    };
    let db = profile.database.as_deref().unwrap_or("0");
    match (&profile.username, &profile.password) {
        (Some(u), Some(p)) if !u.is_empty() && !p.is_empty() => {
            format!("{scheme}://{u}:{p}@{host}:{port}/{db}")
        }
        (_, Some(p)) if !p.is_empty() => format!("{scheme}://:{p}@{host}:{port}/{db}"),
        _ => format!("{scheme}://{host}:{port}/{db}"),
    }
}

pub async fn introspect_redis(conn_mutex: &Mutex<MultiplexedConnection>) -> Result<DatabaseMetadata, String> {
    let mut conn = conn_mutex.lock().await;
    let dbsize: i64 = redis::cmd("DBSIZE")
        .query_async(&mut *conn)
        .await
        .unwrap_or(0);

    let keys_table = TableMeta {
        schema: "db0".to_string(),
        name: "keys".to_string(),
        columns: vec![
            ColumnMeta {
                name: "key".to_string(),
                data_type: "KEY".to_string(),
                nullable: false,
                is_primary_key: true,
                is_unique: true,
                is_auto_increment: false,
                default_value: None,
                comment: None,
                ordinal_position: 1,
            },
            ColumnMeta {
                name: "type".to_string(),
                data_type: "STRING".to_string(),
                nullable: false,
                is_primary_key: false,
                is_unique: false,
                is_auto_increment: false,
                default_value: None,
                comment: None,
                ordinal_position: 2,
            },
            ColumnMeta {
                name: "ttl".to_string(),
                data_type: "INTEGER".to_string(),
                nullable: true,
                is_primary_key: false,
                is_unique: false,
                is_auto_increment: false,
                default_value: None,
                comment: None,
                ordinal_position: 3,
            },
            ColumnMeta {
                name: "value".to_string(),
                data_type: "ANY".to_string(),
                nullable: true,
                is_primary_key: false,
                is_unique: false,
                is_auto_increment: false,
                default_value: None,
                comment: None,
                ordinal_position: 4,
            },
        ],
        foreign_keys: vec![],
        indexes: vec![],
        triggers: vec![],
        row_count: Some(dbsize),
        comment: Some("Redis Keyspace".to_string()),
    };

    Ok(DatabaseMetadata {
        server_version: "Redis Server".to_string(),
        default_schema: "db0".to_string(),
        schemas: vec![SchemaObjects {
            name: "db0".to_string(),
            tables: vec![keys_table],
            views: vec![],
            functions: vec![],
            procedures: vec![],
            triggers: vec![],
        }],
    })
}

pub async fn execute_redis_commands(
    conn_mutex: &Mutex<MultiplexedConnection>,
    input: &str,
) -> Result<QueryExecutionResult, String> {
    let total_start = Instant::now();
    let mut conn = conn_mutex.lock().await;
    let mut result_sets = Vec::new();
    let mut messages = Vec::new();

    for line in input.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with("//") {
            continue;
        }
        let tokens = shell_split(trimmed);
        if tokens.is_empty() {
            continue;
        }
        let st_start = Instant::now();
        let mut cmd = redis::cmd(&tokens[0]);
        for arg in &tokens[1..] {
            cmd.arg(arg);
        }
        let val: redis::Value = cmd
            .query_async(&mut *conn)
            .await
            .map_err(|e| format!("Redis error ({}): {e}", tokens[0]))?;

        let dur = st_start.elapsed().as_millis() as u64;
        let json_val = redis_val_to_json(val);

        let rows = match json_val {
            Value::Array(arr) => arr.into_iter().map(|v| vec![v]).collect(),
            other => vec![vec![other]],
        };

        messages.push(format!("{} -> {} row(s) in {} ms", tokens[0].to_uppercase(), rows.len(), dur));
        result_sets.push(ResultSet {
            columns: vec![ResultColumn {
                name: "result".to_string(),
                data_type: "REDIS".to_string(),
                table_name: None,
            }],
            rows,
            affected_rows: 0,
            statement: trimmed.to_string(),
            duration_ms: dur,
        });
    }

    Ok(QueryExecutionResult {
        result_sets,
        total_duration_ms: total_start.elapsed().as_millis() as u64,
        messages,
    })
}

fn redis_val_to_json(val: redis::Value) -> Value {
    match val {
        redis::Value::Nil => Value::Null,
        redis::Value::Int(i) => json!(i),
        redis::Value::BulkString(b) => Value::String(String::from_utf8_lossy(&b).to_string()),
        redis::Value::SimpleString(s) => Value::String(s),
        redis::Value::Okay => Value::String("OK".to_string()),
        redis::Value::Double(d) => json!(d),
        redis::Value::Boolean(b) => json!(b),
        redis::Value::Array(items) | redis::Value::Set(items) => {
            Value::Array(items.into_iter().map(redis_val_to_json).collect())
        }
        redis::Value::Map(pairs) => {
            let mut obj = serde_json::Map::new();
            for (k, v) in pairs {
                let key = match redis_val_to_json(k) {
                    Value::String(s) => s,
                    other => other.to_string(),
                };
                obj.insert(key, redis_val_to_json(v));
            }
            Value::Object(obj)
        }
        other => Value::String(format!("{other:?}")),
    }
}

fn shell_split(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in line.chars() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                cur.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch.is_whitespace() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(ch);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}
