import mysql from 'mysql2/promise';
import pg from 'pg';
import { MongoClient, ObjectId } from 'mongodb';
import mssql from 'mssql';
import Redis from 'ioredis';
import { splitSqlStatements } from '../sqlSplit.mjs';
import { formatMysqlFieldType, formatPgTypeOid } from '../typeNames.mjs';

const pools = new Map();

function normalizeVal(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return '0x' + Buffer.from(v).toString('hex');
  return v;
}

function resolveConnectionParts(profile, defaultPort, defaultDatabase) {
  const rawUri = profile.uri?.trim();
  if (!rawUri) {
    return {
      host: profile.host || '127.0.0.1',
      port: Number(profile.port) || defaultPort,
      username: profile.username || '',
      password: profile.password || '',
      database: profile.database || defaultDatabase,
      ssl: Boolean(profile.ssl),
      parsedUrl: null,
    };
  }
  const parsed = new URL(rawUri);
  const sslParam = parsed.searchParams.get('sslmode') || parsed.searchParams.get('ssl');
  const uriDb =
    parsed.pathname && parsed.pathname !== '/'
      ? decodeURIComponent(parsed.pathname.slice(1))
      : '';
  return {
    host: profile.host?.trim() || parsed.hostname || '127.0.0.1',
    port: Number(profile.port) || (parsed.port ? Number(parsed.port) : defaultPort),
    username:
      profile.username !== undefined && profile.username !== ''
        ? profile.username
        : parsed.username
          ? decodeURIComponent(parsed.username)
          : '',
    password:
      profile.password !== undefined && profile.password !== ''
        ? profile.password
        : parsed.password
          ? decodeURIComponent(parsed.password)
          : '',
    database: profile.database?.trim() || uriDb || defaultDatabase,
    ssl:
      Boolean(profile.ssl) ||
      sslParam === 'require' ||
      sslParam === 'true' ||
      parsed.protocol === 'rediss:',
    parsedUrl: parsed,
  };
}

// ==================== MYSQL / MARIADB ====================
async function connectMysql(profile) {
  const connInfo = resolveConnectionParts(profile, 3306, undefined);
  const opts = {
    host: connInfo.host,
    port: connInfo.port,
    user: connInfo.username || 'root',
    password: connInfo.password || '',
    database: connInfo.database || undefined,
    ssl: connInfo.ssl ? { rejectUnauthorized: false } : undefined,
    allowPublicKeyRetrieval: true,
    connectTimeout: 8000,
  };
  const pool = mysql.createPool(opts);
  const conn = await pool.getConnection();
  try {
    await conn.query('SELECT 1');
  } finally {
    conn.release();
  }
  return { kind: 'mysql', pool };
}

async function introspectMysql(session, targetDb) {
  const { pool } = session;
  const [[verRow]] = await pool.query('SELECT VERSION() AS v');
  const [[curRow]] = await pool.query('SELECT DATABASE() AS d');
  const [schemaRows] = await pool.query(
    `SELECT SCHEMA_NAME FROM information_schema.SCHEMATA
     WHERE SCHEMA_NAME NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
     ORDER BY SCHEMA_NAME`
  );

  const list = targetDb
    ? [targetDb]
    : curRow?.d
      ? [curRow.d, ...schemaRows.map((r) => r.SCHEMA_NAME).filter((s) => s !== curRow.d)]
      : schemaRows.map((r) => r.SCHEMA_NAME);

  const schemas = [];
  for (const sname of list) {
    const [tblRows] = await pool.query(
      `SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`,
      [sname]
    );
    const tablesMap = new Map();
    const viewsMap = new Map();
    for (const r of tblRows) {
      if (String(r.TABLE_TYPE).toUpperCase() === 'VIEW') {
        viewsMap.set(r.TABLE_NAME, { schema: sname, name: r.TABLE_NAME, definition: '', columns: [] });
      } else {
        tablesMap.set(r.TABLE_NAME, {
          schema: sname,
          name: r.TABLE_NAME,
          columns: [],
          foreignKeys: [],
          indexes: [],
          triggers: [],
          rowCount: r.TABLE_ROWS !== null ? Number(r.TABLE_ROWS) : null,
          comment: r.TABLE_COMMENT || null,
        });
      }
    }

    const [colRows] = await pool.query(
      `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, EXTRA, COLUMN_DEFAULT, COLUMN_COMMENT, ORDINAL_POSITION
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION`,
      [sname]
    );
    for (const r of colRows) {
      const col = {
        name: r.COLUMN_NAME,
        dataType: String(r.COLUMN_TYPE),
        nullable: r.IS_NULLABLE === 'YES',
        isPrimaryKey: r.COLUMN_KEY === 'PRI',
        isUnique: r.COLUMN_KEY === 'PRI' || r.COLUMN_KEY === 'UNI',
        isAutoIncrement: String(r.EXTRA).toLowerCase().includes('auto_increment'),
        defaultValue: r.COLUMN_DEFAULT !== null ? String(r.COLUMN_DEFAULT) : null,
        comment: r.COLUMN_COMMENT || null,
        ordinalPosition: Number(r.ORDINAL_POSITION),
      };
      tablesMap.get(r.TABLE_NAME)?.columns.push(col);
      viewsMap.get(r.TABLE_NAME)?.columns.push(col);
    }

    const [fkRows] = await pool.query(
      `SELECT kcu.TABLE_NAME, kcu.CONSTRAINT_NAME, kcu.COLUMN_NAME, kcu.REFERENCED_TABLE_SCHEMA, kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME, rc.DELETE_RULE, rc.UPDATE_RULE
       FROM information_schema.KEY_COLUMN_USAGE kcu
       LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
         ON rc.CONSTRAINT_SCHEMA = kcu.TABLE_SCHEMA AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND rc.TABLE_NAME = kcu.TABLE_NAME
       WHERE kcu.TABLE_SCHEMA = ? AND kcu.REFERENCED_TABLE_NAME IS NOT NULL`,
      [sname]
    );
    for (const r of fkRows) {
      tablesMap.get(r.TABLE_NAME)?.foreignKeys.push({
        name: r.CONSTRAINT_NAME,
        columnName: r.COLUMN_NAME,
        referencedSchema: r.REFERENCED_TABLE_SCHEMA || sname,
        referencedTable: r.REFERENCED_TABLE_NAME,
        referencedColumn: r.REFERENCED_COLUMN_NAME,
        onDelete: r.DELETE_RULE,
        onUpdate: r.UPDATE_RULE,
      });
    }

    const [idxRows] = await pool.query(
      `SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME, INDEX_TYPE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
      [sname]
    );
    const idxMap = new Map();
    for (const r of idxRows) {
      const key = `${r.TABLE_NAME}::${r.INDEX_NAME}`;
      if (!idxMap.has(key)) {
        idxMap.set(key, {
          name: r.INDEX_NAME,
          columns: [],
          isUnique: Number(r.NON_UNIQUE) === 0,
          isPrimary: r.INDEX_NAME === 'PRIMARY',
          indexType: r.INDEX_TYPE,
        });
      }
      idxMap.get(key).columns.push(r.COLUMN_NAME);
    }
    for (const [key, idx] of idxMap.entries()) tablesMap.get(key.split('::')[0])?.indexes.push(idx);

    const [vRows] = await pool.query(`SELECT TABLE_NAME, VIEW_DEFINITION FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?`, [sname]);
    for (const r of vRows) {
      const v = viewsMap.get(r.TABLE_NAME);
      if (v) v.definition = r.VIEW_DEFINITION ?? '';
    }

    const [pRows] = await pool.query(
      `SELECT SPECIFIC_NAME, PARAMETER_NAME, PARAMETER_MODE, DTD_IDENTIFIER FROM information_schema.PARAMETERS WHERE SPECIFIC_SCHEMA = ? AND ORDINAL_POSITION > 0 ORDER BY SPECIFIC_NAME, ORDINAL_POSITION`,
      [sname]
    );
    const pMap = new Map();
    for (const r of pRows) {
      const arr = pMap.get(r.SPECIFIC_NAME) ?? [];
      arr.push({ name: r.PARAMETER_NAME || '', mode: r.PARAMETER_MODE || 'IN', dataType: r.DTD_IDENTIFIER, defaultValue: null });
      pMap.set(r.SPECIFIC_NAME, arr);
    }

    const [rRows] = await pool.query(
      `SELECT ROUTINE_NAME, ROUTINE_TYPE, DTD_IDENTIFIER, ROUTINE_DEFINITION, ROUTINE_COMMENT FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ?`,
      [sname]
    );
    const functions = [];
    const procedures = [];
    for (const r of rRows) {
      const isFn = String(r.ROUTINE_TYPE).toUpperCase() === 'FUNCTION';
      const item = {
        schema: sname,
        name: r.ROUTINE_NAME,
        kind: isFn ? 'function' : 'procedure',
        returnType: isFn ? r.DTD_IDENTIFIER : null,
        language: 'SQL',
        definition: r.ROUTINE_DEFINITION || '',
        parameters: pMap.get(r.ROUTINE_NAME) ?? [],
        comment: r.ROUTINE_COMMENT || null,
      };
      if (isFn) functions.push(item);
      else procedures.push(item);
    }

    const [tRows] = await pool.query(
      `SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?`,
      [sname]
    );
    const triggers = tRows.map((r) => ({
      schema: sname,
      name: r.TRIGGER_NAME,
      tableName: r.EVENT_OBJECT_TABLE,
      timing: r.ACTION_TIMING,
      event: r.EVENT_MANIPULATION,
      definition: r.ACTION_STATEMENT,
    }));
    for (const tr of triggers) tablesMap.get(tr.tableName)?.triggers.push(tr);

    schemas.push({
      name: sname,
      tables: Array.from(tablesMap.values()),
      views: Array.from(viewsMap.values()),
      functions,
      procedures,
      triggers,
    });
  }

  return {
    serverVersion: verRow?.v ?? 'MySQL',
    defaultSchema: curRow?.d ?? list[0] ?? 'default',
    schemas,
  };
}

async function executeMysql(session, sql, targetSchema) {
  const totalStart = performance.now();
  const statements = splitSqlStatements(sql);
  const resultSets = [];
  const messages = [];

  const conn = await session.pool.getConnection();
  try {
    if (targetSchema) {
      await conn.query(`USE \`${String(targetSchema).replace(/`/g, '``')}\``).catch(() => {});
    }
    for (const stmt of statements) {
      const stStart = performance.now();
      const [rowsOrHeader, fields] = await conn.query({ sql: stmt, rowsAsArray: true });
      const dur = Math.round(performance.now() - stStart);

      if (Array.isArray(fields) && fields.length > 0 && Array.isArray(rowsOrHeader)) {
        const columns = fields.map((f) => ({
          name: f.name,
          dataType: formatMysqlFieldType(f.columnType, f.encoding),
          tableName: f.table || null,
        }));
        const rows = rowsOrHeader.map((r) => r.map(normalizeVal));
        messages.push(`Returned ${rows.length} row(s) in ${dur} ms`);
        resultSets.push({ columns, rows, affectedRows: 0, statement: stmt, durationMs: dur });
      } else {
        const affected = Number(rowsOrHeader?.affectedRows ?? 0);
        messages.push(`Statement executed (${affected} row(s) affected) in ${dur} ms`);
        resultSets.push({ columns: [], rows: [], affectedRows: affected, statement: stmt, durationMs: dur });
      }
    }
  } finally {
    conn.release();
  }
  return { resultSets, totalDurationMs: Math.round(performance.now() - totalStart), messages };
}

// ==================== POSTGRESQL ====================
async function connectPostgres(profile) {
  const connInfo = resolveConnectionParts(profile, 5432, 'postgres');
  const cfg = {
    host: connInfo.host,
    port: connInfo.port,
    user: connInfo.username || 'postgres',
    password: connInfo.password || '',
    database: connInfo.database || 'postgres',
    ssl: connInfo.ssl ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: 8000,
  };
  const pool = new pg.Pool(cfg);
  const client = await pool.connect();
  try {
    await client.query('SELECT 1');
  } finally {
    client.release();
  }
  return { kind: 'postgres', pool };
}

async function introspectPostgres(session) {
  const { pool } = session;
  const verRes = await pool.query('SELECT version()');
  const serverVersion = (verRes.rows[0]?.version ?? 'PostgreSQL').split(' on ')[0];
  const curRes = await pool.query('SELECT current_schema() AS s');
  const defaultSchema = curRes.rows[0]?.s ?? 'public';

  const schemaRes = await pool.query(`
    SELECT nspname FROM pg_namespace
    WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
      AND nspname NOT LIKE 'pg_temp_%' AND nspname NOT LIKE 'pg_toast_temp_%'
    ORDER BY CASE WHEN nspname = 'public' THEN 0 ELSE 1 END, nspname
  `);
  const schemaNames = schemaRes.rows.map((r) => r.nspname);
  const schemasMap = new Map(schemaNames.map((n) => [n, { name: n, tables: [], views: [], functions: [], procedures: [], triggers: [] }]));
  const tableLookup = new Map();
  const viewLookup = new Map();

  const objRes = await pool.query(
    `SELECT n.nspname, c.relname, c.relkind::text, CASE WHEN c.reltuples >= 0 THEN c.reltuples::int ELSE NULL END AS reltuples
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = ANY($1) AND c.relkind IN ('r', 'p', 'v', 'm') ORDER BY n.nspname, c.relname`,
    [schemaNames]
  );
  for (const r of objRes.rows) {
    const key = `${r.nspname}.${r.relname}`;
    if (r.relkind === 'v' || r.relkind === 'm') {
      viewLookup.set(key, { schema: r.nspname, name: r.relname, definition: '', columns: [] });
    } else {
      tableLookup.set(key, { schema: r.nspname, name: r.relname, columns: [], foreignKeys: [], indexes: [], triggers: [], rowCount: r.reltuples, comment: null });
    }
  }

  const colRes = await pool.query(
    `SELECT c.table_schema, c.table_name, c.column_name, COALESCE(pg_catalog.format_type(a.atttypid, a.atttypmod), c.data_type) AS data_type,
            (c.is_nullable = 'YES') AS nullable, c.column_default, c.ordinal_position::int,
            EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conrelid = cls.oid AND con.contype = 'p' AND a.attnum = ANY(con.conkey)) AS is_pk,
            EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conrelid = cls.oid AND con.contype IN ('p', 'u') AND array_length(con.conkey, 1) = 1 AND a.attnum = ANY(con.conkey)) AS is_uq,
            (c.is_identity = 'YES' OR COALESCE(c.column_default, '') LIKE 'nextval(%') AS is_ai
     FROM information_schema.columns c
     JOIN pg_namespace n ON n.nspname = c.table_schema
     JOIN pg_class cls ON cls.relnamespace = n.oid AND cls.relname = c.table_name
     JOIN pg_attribute a ON a.attrelid = cls.oid AND a.attname = c.column_name
     WHERE c.table_schema = ANY($1) ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
    [schemaNames]
  );
  for (const r of colRes.rows) {
    const col = {
      name: r.column_name,
      dataType: r.data_type,
      nullable: r.nullable,
      defaultValue: r.column_default,
      ordinalPosition: r.ordinal_position,
      isPrimaryKey: r.is_pk,
      isUnique: r.is_uq,
      isAutoIncrement: r.is_ai,
      comment: null,
    };
    const key = `${r.table_schema}.${r.table_name}`;
    tableLookup.get(key)?.columns.push(col);
    viewLookup.get(key)?.columns.push(col);
  }

  const fkRes = await pool.query(
    `SELECT tc.table_schema, tc.table_name, tc.constraint_name, kcu.column_name, ccu.table_schema AS ref_schema, ccu.table_name AS ref_table, ccu.column_name AS ref_column, rc.delete_rule, rc.update_rule
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.constraint_schema = kcu.constraint_schema
     JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.constraint_schema
     JOIN information_schema.referential_constraints rc ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.constraint_schema
     WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = ANY($1)`,
    [schemaNames]
  );
  for (const r of fkRes.rows) {
    tableLookup.get(`${r.table_schema}.${r.table_name}`)?.foreignKeys.push({
      name: r.constraint_name,
      columnName: r.column_name,
      referencedSchema: r.ref_schema,
      referencedTable: r.ref_table,
      referencedColumn: r.ref_column,
      onDelete: r.delete_rule,
      onUpdate: r.update_rule,
    });
  }

  const viewDefRes = await pool.query(`SELECT schemaname, viewname, COALESCE(definition, '') AS def FROM pg_views WHERE schemaname = ANY($1)`, [schemaNames]);
  for (const r of viewDefRes.rows) {
    const v = viewLookup.get(`${r.schemaname}.${r.viewname}`);
    if (v) v.definition = r.def;
  }

  const routineRes = await pool.query(
    `SELECT n.nspname, p.proname, p.prokind::text, pg_catalog.pg_get_function_result(p.oid) AS ret, l.lanname, COALESCE(pg_catalog.pg_get_functiondef(p.oid), p.prosrc) AS def
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
     WHERE n.nspname = ANY($1) AND p.prokind IN ('f', 'p')`,
    [schemaNames]
  );
  for (const r of routineRes.rows) {
    const so = schemasMap.get(r.nspname);
    if (!so) continue;
    const item = { schema: r.nspname, name: r.proname, kind: r.prokind === 'p' ? 'procedure' : 'function', returnType: r.prokind === 'p' ? null : r.ret, language: r.lanname, definition: r.def, parameters: [], comment: null };
    if (item.kind === 'procedure') so.procedures.push(item);
    else so.functions.push(item);
  }

  for (const t of tableLookup.values()) schemasMap.get(t.schema)?.tables.push(t);
  for (const v of viewLookup.values()) schemasMap.get(v.schema)?.views.push(v);

  return { serverVersion, defaultSchema, schemas: Array.from(schemasMap.values()) };
}

async function executePostgres(session, sql) {
  const totalStart = performance.now();
  const statements = splitSqlStatements(sql);
  const resultSets = [];
  const messages = [];

  for (const stmt of statements) {
    const stStart = performance.now();
    const res = await session.pool.query({ text: stmt, rowMode: 'array' });
    const dur = Math.round(performance.now() - stStart);
    const items = Array.isArray(res) ? res : [res];
    for (const r of items) {
      const columns = (r.fields ?? []).map((f) => ({ name: f.name, dataType: formatPgTypeOid(f.dataTypeID), tableName: null }));
      const rows = (r.rows ?? []).map((row) => row.map(normalizeVal));
      const affected = Number(r.rowCount ?? 0);
      if (columns.length > 0) messages.push(`Returned ${rows.length} row(s) in ${dur} ms`);
      else messages.push(`${r.command || 'OK'} (${affected} row(s) affected) in ${dur} ms`);
      resultSets.push({ columns, rows, affectedRows: affected, statement: stmt, durationMs: dur });
    }
  }
  return { resultSets, totalDurationMs: Math.round(performance.now() - totalStart), messages };
}

// ==================== MONGODB ====================
async function connectMongo(profile) {
  let uri = profile.uri?.trim();
  let defaultDb = profile.database?.trim() || 'test';
  if (uri) {
    try {
      const parsed = new URL(uri);
      if (profile.username !== undefined && profile.username !== '') {
        parsed.username = profile.username;
      }
      if (profile.password !== undefined && profile.password !== '') {
        parsed.password = profile.password;
      }
      const pathDb =
        parsed.pathname && parsed.pathname !== '/'
          ? decodeURIComponent(parsed.pathname.slice(1))
          : '';
      if (!profile.database?.trim() && pathDb) {
        defaultDb = pathDb;
      } else if (profile.database?.trim() && !pathDb) {
        parsed.pathname = `/${encodeURIComponent(profile.database.trim())}`;
      }
      uri = parsed.toString();
    } catch {
      // pass raw mongodb/mongodb+srv URI directly if custom syntax
    }
  } else {
    const host = profile.host || '127.0.0.1';
    const port = profile.port || 27017;
    uri =
      profile.username && profile.password
        ? `mongodb://${encodeURIComponent(profile.username)}:${encodeURIComponent(profile.password)}@${host}:${port}/${defaultDb}`
        : `mongodb://${host}:${port}/${defaultDb}`;
  }
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 6000,
    connectTimeoutMS: 6000,
  });
  await client.connect();
  await client.db(defaultDb).command({ ping: 1 });
  return { kind: 'mongo', client, defaultDb };
}

async function introspectMongo(session, targetDb) {
  const { client, defaultDb } = session;
  const dbName = targetDb || defaultDb;
  const db = client.db(dbName);
  const cols = await db.listCollections({}, { nameOnly: true }).toArray();
  const tables = [];

  for (const colInfo of cols) {
    const c = db.collection(colInfo.name);
    const sample = await c.find({}).limit(20).toArray();
    const keySet = new Set(['_id']);
    for (const doc of sample) Object.keys(doc).forEach((k) => keySet.add(k));
    const count = await c.estimatedDocumentCount().catch(() => null);
    tables.push({
      schema: dbName,
      name: colInfo.name,
      columns: Array.from(keySet).map((k, idx) => ({
        name: k,
        dataType: 'BSON',
        nullable: k !== '_id',
        isPrimaryKey: k === '_id',
        isUnique: k === '_id',
        isAutoIncrement: false,
        ordinalPosition: idx + 1,
      })),
      foreignKeys: [],
      indexes: [{ name: '_id_', columns: ['_id'], isUnique: true, isPrimary: true, indexType: 'BTREE' }],
      triggers: [],
      rowCount: count,
      comment: 'MongoDB Collection',
    });
  }

  return {
    serverVersion: 'MongoDB Server',
    defaultSchema: dbName,
    schemas: [{ name: dbName, tables, views: [], functions: [], procedures: [], triggers: [] }],
  };
}

async function executeMongo(session, script) {
  const start = performance.now();
  const db = session.client.db(session.defaultDb);
  const resultSets = [];
  const messages = [];

  const stmts = script.split(/;\s*\n|;\s*$/).map((s) => s.trim()).filter(Boolean);
  for (const stmt of stmts) {
    const stStart = performance.now();
    if (/^show\s+collections$/i.test(stmt)) {
      const cols = await db.listCollections({}, { nameOnly: true }).toArray();
      resultSets.push({
        columns: [{ name: 'collection', dataType: 'STRING', tableName: null }],
        rows: cols.map((c) => [c.name]),
        affectedRows: 0,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Listed ${cols.length} collection(s)`);
      continue;
    }

    const createCol = stmt.match(/^db\.createCollection\(["']([^"']+)["']\)$/i);
    if (createCol) {
      await db.createCollection(createCol[1]);
      resultSets.push({ columns: [{ name: 'ok', dataType: 'INT', tableName: null }], rows: [[1]], affectedRows: 0, statement: stmt, durationMs: Math.round(performance.now() - stStart) });
      messages.push(`Created collection "${createCol[1]}"`);
      continue;
    }

    const m = stmt.match(/^db\.([a-zA-Z0-9_]+)\.(find|insertOne|updateMany|deleteMany|countDocuments)\(([\s\S]*)\)$/);
    if (!m) throw new Error(`Unsupported Mongo syntax: ${stmt}`);
    const [, colName, op, argsRaw] = m;
    const args = argsRaw.trim()
      ? JSON.parse(`[${argsRaw.replace(/([{,]\s*)([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/g, '$1"$2":').replace(/'/g, '"')}]`)
      : [];
    const col = db.collection(colName);

    if (op === 'find') {
      const docs = await col.find(args[0] ?? {}).limit(200).toArray();
      const keySet = new Set(['_id']);
      for (const d of docs) Object.keys(d).forEach((k) => keySet.add(k));
      const keys = Array.from(keySet);
      resultSets.push({
        columns: keys.map((k) => ({ name: k, dataType: 'BSON', tableName: colName })),
        rows: docs.map((d) => keys.map((k) => (k === '_id' && d[k] ? String(d[k]) : d[k] ?? null))),
        affectedRows: 0,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Found ${docs.length} document(s)`);
    } else if (op === 'insertOne') {
      const ins = await col.insertOne(args[0] ?? {});
      resultSets.push({
        columns: [{ name: 'insertedId', dataType: 'STRING', tableName: colName }],
        rows: [[String(ins.insertedId)]],
        affectedRows: 1,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Inserted 1 document`);
    } else if (op === 'updateMany') {
      const upd = await col.updateMany(args[0] ?? {}, args[1] ?? {});
      resultSets.push({ columns: [], rows: [], affectedRows: upd.modifiedCount, statement: stmt, durationMs: Math.round(performance.now() - stStart) });
      messages.push(`Modified ${upd.modifiedCount} document(s)`);
    } else if (op === 'deleteMany') {
      const del = await col.deleteMany(args[0] ?? {});
      resultSets.push({ columns: [], rows: [], affectedRows: del.deletedCount, statement: stmt, durationMs: Math.round(performance.now() - stStart) });
      messages.push(`Deleted ${del.deletedCount} document(s)`);
    } else if (op === 'countDocuments') {
      const cnt = await col.countDocuments(args[0] ?? {});
      resultSets.push({ columns: [{ name: 'count', dataType: 'INT', tableName: colName }], rows: [[cnt]], affectedRows: 0, statement: stmt, durationMs: Math.round(performance.now() - stStart) });
      messages.push(`Counted ${cnt}`);
    }
  }
  return { resultSets, totalDurationMs: Math.round(performance.now() - start), messages };
}

export async function mongoListDocs(connectionId, dbName, collection) {
  const s = pools.get(connectionId);
  if (!s || s.kind !== 'mongo') throw new Error('MongoDB connection not open');
  const docs = await s.client.db(dbName || s.defaultDb).collection(collection).find({}).limit(200).toArray();
  return docs.map((d) => ({ ...d, _id: d._id ? String(d._id) : undefined }));
}

export async function mongoUpsertDoc(connectionId, dbName, collection, doc) {
  const s = pools.get(connectionId);
  if (!s || s.kind !== 'mongo') throw new Error('MongoDB connection not open');
  const col = s.client.db(dbName || s.defaultDb).collection(collection);
  if (doc._id) {
    const rawId = String(doc._id);
    const idVal = ObjectId.isValid(rawId) ? new ObjectId(rawId) : rawId;
    const copy = { ...doc };
    delete copy._id;
    await col.replaceOne({ _id: idVal }, copy, { upsert: true });
  } else {
    await col.insertOne(doc);
  }
}

export async function mongoDeleteDoc(connectionId, dbName, collection, id) {
  const s = pools.get(connectionId);
  if (!s || s.kind !== 'mongo') throw new Error('MongoDB connection not open');
  const idVal = ObjectId.isValid(id) ? new ObjectId(id) : id;
  await s.client.db(dbName || s.defaultDb).collection(collection).deleteOne({ _id: idVal });
}

// ==================== MSSQL ====================
async function connectMssql(profile) {
  const connInfo = resolveConnectionParts(profile, 1433, 'master');
  const pool = new mssql.ConnectionPool({
    server: connInfo.host,
    port: connInfo.port,
    user: connInfo.username || 'sa',
    password: connInfo.password || '',
    database: connInfo.database || 'master',
    options: { encrypt: connInfo.ssl, trustServerCertificate: true },
    connectionTimeout: 8000,
    requestTimeout: 15000,
  });
  await pool.connect();
  return { kind: 'mssql', pool };
}

async function introspectMssql(session) {
  const verRes = await session.pool.request().query('SELECT CAST(@@VERSION AS NVARCHAR(256)) AS v');
  const serverVersion = String(verRes.recordset[0]?.v ?? 'SQL Server').split('\n')[0];
  const objRes = await session.pool.request().query(`
    SELECT s.name AS sname, o.name AS oname, o.type_desc
    FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
    WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 ORDER BY s.name, o.name
  `);
  const schemasMap = new Map();
  const ensure = (n) => {
    if (!schemasMap.has(n)) schemasMap.set(n, { name: n, tables: [], views: [], functions: [], procedures: [], triggers: [] });
    return schemasMap.get(n);
  };
  for (const r of objRes.recordset) {
    const so = ensure(r.sname);
    if (r.type_desc === 'VIEW') so.views.push({ schema: r.sname, name: r.oname, definition: '', columns: [] });
    else so.tables.push({ schema: r.sname, name: r.oname, columns: [], foreignKeys: [], indexes: [], triggers: [], rowCount: null });
  }
  return { serverVersion, defaultSchema: 'dbo', schemas: Array.from(schemasMap.values()) };
}

async function executeMssql(session, sql) {
  const totalStart = performance.now();
  const statements = splitSqlStatements(sql);
  const resultSets = [];
  const messages = [];
  for (const stmt of statements) {
    const stStart = performance.now();
    const res = await session.pool.request().query(stmt);
    const dur = Math.round(performance.now() - stStart);
    const recordset = res.recordset;
    if (recordset && recordset.columns) {
      const columns = Object.values(recordset.columns).map((c) => ({ name: c.name, dataType: c.type?.name || 'SQL', tableName: null }));
      const rows = recordset.map((rowObj) => columns.map((c) => normalizeVal(rowObj[c.name])));
      messages.push(`Returned ${rows.length} row(s) in ${dur} ms`);
      resultSets.push({ columns, rows, affectedRows: 0, statement: stmt, durationMs: dur });
    } else {
      const affected = res.rowsAffected?.[0] ?? 0;
      messages.push(`Executed (${affected} row(s) affected) in ${dur} ms`);
      resultSets.push({ columns: [], rows: [], affectedRows: affected, statement: stmt, durationMs: dur });
    }
  }
  return { resultSets, totalDurationMs: Math.round(performance.now() - totalStart), messages };
}

// ==================== REDIS ====================
async function connectRedis(profile) {
  const connInfo = resolveConnectionParts(profile, 6379, '0');
  const client = new Redis({
    host: connInfo.host,
    port: connInfo.port,
    username: connInfo.username || undefined,
    password: connInfo.password || undefined,
    db: Number(connInfo.database || 0) || 0,
    tls: connInfo.ssl ? { rejectUnauthorized: false } : undefined,
    connectTimeout: 5000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
    lazyConnect: true,
  });
  await client.connect();
  await client.ping();
  return { kind: 'redis', client };
}

async function introspectRedis(session) {
  const dbsize = await session.client.dbsize().catch(() => 0);
  return {
    serverVersion: 'Redis Server',
    defaultSchema: 'db0',
    schemas: [{
      name: 'db0',
      tables: [{
        schema: 'db0',
        name: 'keys',
        columns: [
          { name: 'key', dataType: 'KEY', nullable: false, isPrimaryKey: true, isUnique: true, isAutoIncrement: false, ordinalPosition: 1 },
          { name: 'type', dataType: 'STRING', nullable: false, isPrimaryKey: false, isUnique: false, isAutoIncrement: false, ordinalPosition: 2 },
          { name: 'value', dataType: 'ANY', nullable: true, isPrimaryKey: false, isUnique: false, isAutoIncrement: false, ordinalPosition: 3 },
        ],
        foreignKeys: [],
        indexes: [],
        triggers: [],
        rowCount: dbsize,
      }],
      views: [],
      functions: [],
      procedures: [],
      triggers: [],
    }],
  };
}

async function executeRedis(session, input) {
  const totalStart = performance.now();
  const resultSets = [];
  const messages = [];
  for (const raw of input.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)?.map((t) => t.replace(/^["']|["']$/g, '')) ?? [];
    if (!parts.length) continue;
    const stStart = performance.now();
    const res = await session.client.call(parts[0], ...parts.slice(1));
    const dur = Math.round(performance.now() - stStart);
    const rows = Array.isArray(res) ? res.map((x) => [x]) : [[res]];
    messages.push(`${parts[0].toUpperCase()} -> ${dur} ms`);
    resultSets.push({ columns: [{ name: 'result', dataType: 'REDIS', tableName: null }], rows, affectedRows: 0, statement: line, durationMs: dur });
  }
  return { resultSets, totalDurationMs: Math.round(performance.now() - totalStart), messages };
}

// ==================== DISPATCHER ====================
export async function connectExternal(profile) {
  let session;
  if (profile.engine === 'mysql' || profile.engine === 'mariadb') session = await connectMysql(profile);
  else if (profile.engine === 'postgres') session = await connectPostgres(profile);
  else if (profile.engine === 'mongo') session = await connectMongo(profile);
  else if (profile.engine === 'mssql') session = await connectMssql(profile);
  else if (profile.engine === 'redis') session = await connectRedis(profile);
  else throw new Error(`Unsupported external engine: ${profile.engine}`);

  await disconnectExternal(profile.id);
  pools.set(profile.id, session);
  return introspectExternal(profile);
}

export async function disconnectExternal(connectionId) {
  const s = pools.get(connectionId);
  if (!s) return;
  pools.delete(connectionId);
  try {
    if (s.kind === 'mysql' || s.kind === 'postgres') await s.pool.end();
    else if (s.kind === 'mongo' || s.kind === 'mssql') await s.client?.close?.() || s.pool?.close?.();
    else if (s.kind === 'redis') s.client.disconnect();
  } catch {
    // ignore
  }
}

export async function introspectExternal(profile, targetDb) {
  const s = pools.get(profile.id);
  if (!s) throw new Error('Connection is not open');
  if (s.kind === 'mysql') return introspectMysql(s, targetDb || profile.database);
  if (s.kind === 'postgres') return introspectPostgres(s);
  if (s.kind === 'mongo') return introspectMongo(s, targetDb || profile.database);
  if (s.kind === 'mssql') return introspectMssql(s);
  if (s.kind === 'redis') return introspectRedis(s);
}

export async function executeExternal(profile, sql, targetSchema) {
  const s = pools.get(profile.id);
  if (!s) throw new Error('Connection is not open');
  if (s.kind === 'mysql') return executeMysql(s, sql, targetSchema);
  if (s.kind === 'postgres') return executePostgres(s, sql);
  if (s.kind === 'mongo') return executeMongo(s, sql);
  if (s.kind === 'mssql') return executeMssql(s, sql);
  if (s.kind === 'redis') return executeRedis(s, sql);
}

export async function testExternal(profile) {
  const start = performance.now();
  let tempSession;
  try {
    if (profile.engine === 'mysql' || profile.engine === 'mariadb') tempSession = await connectMysql(profile);
    else if (profile.engine === 'postgres') tempSession = await connectPostgres(profile);
    else if (profile.engine === 'mongo') tempSession = await connectMongo(profile);
    else if (profile.engine === 'mssql') tempSession = await connectMssql(profile);
    else if (profile.engine === 'redis') tempSession = await connectRedis(profile);

    let version = 'Connected';
    if (tempSession.kind === 'mysql') {
      const [[r]] = await tempSession.pool.query('SELECT VERSION() AS v');
      version = r?.v ?? 'MySQL';
      await tempSession.pool.end();
    } else if (tempSession.kind === 'postgres') {
      const r = await tempSession.pool.query('SELECT version()');
      version = (r.rows[0]?.version ?? 'PostgreSQL').split(' on ')[0];
      await tempSession.pool.end();
    } else if (tempSession.kind === 'mongo') {
      version = 'MongoDB Server';
      await tempSession.client.close();
    } else if (tempSession.kind === 'mssql') {
      version = 'Microsoft SQL Server';
      await tempSession.pool.close();
    } else if (tempSession.kind === 'redis') {
      version = 'Redis Server';
      tempSession.client.disconnect();
    }

    return { ok: true, message: `Connected: ${version}`, serverVersion: version, latencyMs: Math.round(performance.now() - start) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e), serverVersion: null, latencyMs: Math.round(performance.now() - start) };
  }
}
