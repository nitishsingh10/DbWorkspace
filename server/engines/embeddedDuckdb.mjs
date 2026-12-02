import path from 'node:path';
import { DuckDBInstance } from '@duckdb/node-api';
import { EMBEDDED_DB_DIR, ensureStorageDirs } from '../storage.mjs';
import { splitSqlStatements } from '../sqlSplit.mjs';

const sessions = new Map();

function normalizeDuckCell(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'bigint') {
    return Number.isSafeInteger(Number(val)) ? Number(val) : val.toString();
  }
  if (val instanceof Date) return val.toISOString();
  if (val instanceof Uint8Array) return '0x' + Buffer.from(val).toString('hex');
  if (typeof val === 'object') {
    if (typeof val.toString === 'function' && val.toString !== Object.prototype.toString) {
      return val.toString();
    }
    return JSON.stringify(val);
  }
  return val;
}

export async function getOrCreateEmbeddedDuckdb(profile) {
  const existing = sessions.get(profile.id);
  if (existing) return existing;

  ensureStorageDirs();
  const safeId = profile.id.replace(/[^a-zA-Z0-9_-]/g, '');
  const dbPath = path.join(EMBEDDED_DB_DIR, `${safeId}.duckdb`);
  const instance = await DuckDBInstance.create(dbPath);
  const conn = await instance.connect();
  const session = { instance, conn, dbPath };
  sessions.set(profile.id, session);
  return session;
}

export async function closeEmbeddedDuckdb(connectionId) {
  const s = sessions.get(connectionId);
  if (!s) return;
  sessions.delete(connectionId);
  try {
    s.conn.closeSync();
    s.instance.closeSync();
  } catch {
    // ignore
  }
}

export async function introspectEmbeddedDuckdb(profile) {
  const { conn } = await getOrCreateEmbeddedDuckdb(profile);

  const verReader = await conn.runAndReadAll('SELECT version() AS v');
  const verVal = verReader.getRows()[0]?.[0] ?? 'DuckDB';
  const serverVersion = `DuckDB ${verVal} (Local System)`;

  const schemasMap = new Map();
  const ensureSchema = (name) => {
    let obj = schemasMap.get(name);
    if (!obj) {
      obj = { name, tables: [], views: [], functions: [], procedures: [], triggers: [] };
      schemasMap.set(name, obj);
    }
    return obj;
  };
  ensureSchema('main');

  const tableLookup = new Map();
  const viewLookup = new Map();

  const tblReader = await conn.runAndReadAll(`
    SELECT table_schema, table_name, table_type
    FROM information_schema.tables
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY table_schema, table_name
  `);
  for (const r of tblReader.getRows()) {
    const schema = String(r[0] ?? 'main');
    const name = String(r[1] ?? '');
    const ttype = String(r[2] ?? 'BASE TABLE').toUpperCase();
    ensureSchema(schema);
    if (ttype.includes('VIEW')) {
      viewLookup.set(`${schema}.${name}`, { schema, name, definition: '', columns: [] });
    } else {
      tableLookup.set(`${schema}.${name}`, {
        schema,
        name,
        columns: [],
        foreignKeys: [],
        indexes: [],
        triggers: [],
        rowCount: null,
        comment: null,
      });
    }
  }

  const colReader = await conn.runAndReadAll(`
    SELECT table_schema, table_name, column_name, data_type, is_nullable, column_default, ordinal_position
    FROM information_schema.columns
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY table_schema, table_name, ordinal_position
  `);
  for (const r of colReader.getRows()) {
    const schema = String(r[0] ?? 'main');
    const tname = String(r[1] ?? '');
    const col = {
      name: String(r[2]),
      dataType: String(r[3]),
      nullable: String(r[4]).toUpperCase() === 'YES',
      defaultValue: r[5] !== null ? String(r[5]) : null,
      ordinalPosition: Number(r[6] ?? 1),
      isPrimaryKey: false,
      isUnique: false,
      isAutoIncrement: false,
      comment: null,
    };
    const key = `${schema}.${tname}`;
    tableLookup.get(key)?.columns.push(col);
    viewLookup.get(key)?.columns.push(col);
  }

  try {
    const conReader = await conn.runAndReadAll(
      `SELECT schema_name, table_name, constraint_type, constraint_column_names FROM duckdb_constraints()`
    );
    for (const r of conReader.getRows()) {
      const sname = String(r[0] ?? 'main');
      const tname = String(r[1] ?? '');
      const ctype = String(r[2] ?? '').toUpperCase();
      const rawCols = r[3];
      const colNames = Array.isArray(rawCols?.items)
        ? rawCols.items.map(String)
        : String(rawCols ?? '')
            .replace(/[\[\]"']/g, '')
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);
      const tbl = tableLookup.get(`${sname}.${tname}`);
      if (!tbl) continue;
      if (ctype.includes('PRIMARY')) {
        for (const c of tbl.columns) {
          if (colNames.includes(c.name)) {
            c.isPrimaryKey = true;
            c.isUnique = true;
          }
        }
      } else if (ctype.includes('UNIQUE') && colNames.length === 1) {
        const c = tbl.columns.find((col) => col.name === colNames[0]);
        if (c) c.isUnique = true;
      }
    }
  } catch {
    // ignore
  }

  try {
    const vReader = await conn.runAndReadAll(`SELECT schema_name, view_name, sql FROM duckdb_views() WHERE NOT internal`);
    for (const r of vReader.getRows()) {
      const vw = viewLookup.get(`${r[0]}.${r[1]}`);
      if (vw) vw.definition = String(r[2] ?? '');
    }
  } catch {
    // ignore
  }

  try {
    const fReader = await conn.runAndReadAll(
      `SELECT schema_name, function_name, parameters, macro_definition FROM duckdb_functions() WHERE NOT internal AND function_type IN ('macro', 'table_macro')`
    );
    for (const r of fReader.getRows()) {
      const sname = String(r[0] ?? 'main');
      const fname = String(r[1] ?? '');
      const paramsRaw = String(r[2] ?? '').replace(/[\[\]]/g, '');
      const parameters = paramsRaw
        ? paramsRaw.split(',').map((p) => ({ name: p.trim(), mode: 'IN', dataType: 'ANY', defaultValue: null }))
        : [];
      ensureSchema(sname).functions.push({
        schema: sname,
        name: fname,
        kind: 'function',
        returnType: 'ANY',
        language: 'DuckDB Macro',
        definition: String(r[3] ?? ''),
        parameters,
        comment: null,
      });
    }
  } catch {
    // ignore
  }

  for (const tbl of tableLookup.values()) ensureSchema(tbl.schema).tables.push(tbl);
  for (const vw of viewLookup.values()) ensureSchema(vw.schema).views.push(vw);

  return {
    serverVersion,
    defaultSchema: 'main',
    schemas: Array.from(schemasMap.values()),
  };
}

export async function executeEmbeddedDuckdb(profile, sql) {
  const { conn } = await getOrCreateEmbeddedDuckdb(profile);
  const totalStart = performance.now();
  const statements = splitSqlStatements(sql);
  const resultSets = [];
  const messages = [];

  for (const stmt of statements) {
    const stStart = performance.now();
    const reader = await conn.runAndReadAll(stmt);
    const dur = Math.round(performance.now() - stStart);

    const names = reader.columnNames();
    const types = reader.columnTypes().map((t) => t.toString());
    const columns = names.map((name, idx) => ({
      name,
      dataType: types[idx] || 'ANY',
      tableName: null,
    }));
    const rows = reader.getRows().map((r) => r.map(normalizeDuckCell));

    if (columns.length > 0) {
      messages.push(`Returned ${rows.length} row(s) in ${dur} ms`);
    } else {
      messages.push(`Statement executed in ${dur} ms`);
    }

    resultSets.push({
      columns,
      rows,
      affectedRows: 0,
      statement: stmt,
      durationMs: dur,
    });
  }

  return {
    resultSets,
    totalDurationMs: Math.round(performance.now() - totalStart),
    messages,
  };
}
