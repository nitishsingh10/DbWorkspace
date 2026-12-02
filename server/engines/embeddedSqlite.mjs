import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EMBEDDED_DB_DIR, ensureStorageDirs } from '../storage.mjs';
import { splitSqlStatements } from '../sqlSplit.mjs';

const sessions = new Map();

export function getOrCreateSqlite(profile) {
  const existing = sessions.get(profile.id);
  if (existing) return existing;

  let dbPath = profile.filePath?.trim();
  if (!dbPath) {
    ensureStorageDirs();
    const safeId = profile.id.replace(/[^a-zA-Z0-9_-]/g, '');
    dbPath = path.join(EMBEDDED_DB_DIR, `${safeId}.sqlite`);
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  sessions.set(profile.id, db);
  return db;
}

export function closeSqlite(connectionId) {
  const db = sessions.get(connectionId);
  if (db) {
    try {
      db.close();
    } catch {
      // ignore
    }
    sessions.delete(connectionId);
  }
}

export function introspectSqlite(profile) {
  const db = getOrCreateSqlite(profile);
  const ver = db.prepare('SELECT sqlite_version() AS v').get()?.v ?? '3.x';

  const triggerRows = db
    .prepare("SELECT name, tbl_name, COALESCE(sql, '') AS sql FROM sqlite_master WHERE type='trigger' ORDER BY name")
    .all();

  const allTriggers = triggerRows.map((row) => {
    const upper = String(row.sql).toUpperCase();
    const timing = upper.includes('INSTEAD OF')
      ? 'INSTEAD OF'
      : upper.includes('AFTER')
        ? 'AFTER'
        : 'BEFORE';
    const event = upper.includes(' DELETE ')
      ? 'DELETE'
      : upper.includes(' UPDATE')
        ? 'UPDATE'
        : 'INSERT';
    return {
      schema: 'main',
      name: row.name,
      tableName: row.tbl_name,
      timing,
      event,
      definition: row.sql,
    };
  });

  const tableRows = db
    .prepare(
      "SELECT name, COALESCE(sql, '') AS sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all();

  const tables = tableRows.map((row) => {
    const escaped = String(row.name).replace(/"/g, '""');
    const upperSql = String(row.sql).toUpperCase();
    const pragmaCols = db.prepare(`PRAGMA table_info("${escaped}")`).all();
    const cols = pragmaCols.map((c) => {
      const isPk = Number(c.pk) > 0;
      const dt = c.type || 'TEXT';
      return {
        name: c.name,
        dataType: dt,
        nullable: Number(c.notnull) === 0 && !isPk,
        isPrimaryKey: isPk,
        isUnique: isPk,
        isAutoIncrement: isPk && dt.toUpperCase() === 'INTEGER' && (upperSql.includes('AUTOINCREMENT') || true),
        defaultValue: c.dflt_value ?? null,
        comment: null,
        ordinalPosition: Number(c.cid) + 1,
      };
    });

    const fkRows = db.prepare(`PRAGMA foreign_key_list("${escaped}")`).all();
    const fks = fkRows.map((fk) => ({
      name: `fk_${row.name}_${fk.from}_${fk.id}`,
      columnName: fk.from,
      referencedSchema: 'main',
      referencedTable: fk.table,
      referencedColumn: fk.to || 'id',
      onDelete: fk.on_delete,
      onUpdate: fk.on_update,
    }));

    const idxRows = db.prepare(`PRAGMA index_list("${escaped}")`).all();
    const indexes = idxRows.map((idx) => {
      const escIdx = String(idx.name).replace(/"/g, '""');
      const infoRows = db.prepare(`PRAGMA index_info("${escIdx}")`).all();
      return {
        name: idx.name,
        columns: infoRows.map((i) => i.name).filter(Boolean),
        isUnique: Number(idx.unique) !== 0,
        isPrimary: idx.origin === 'pk',
        indexType: 'BTREE',
      };
    });

    for (const idx of indexes) {
      if (idx.isUnique && idx.columns.length === 1) {
        const col = cols.find((c) => c.name === idx.columns[0]);
        if (col) col.isUnique = true;
      }
    }

    const rowCount = db.prepare(`SELECT COUNT(*) AS cnt FROM "${escaped}"`).get()?.cnt ?? null;

    return {
      schema: 'main',
      name: row.name,
      columns: cols,
      foreignKeys: fks,
      indexes,
      triggers: allTriggers.filter((t) => t.tableName === row.name),
      rowCount: rowCount !== null ? Number(rowCount) : null,
      comment: null,
    };
  });

  const viewRows = db
    .prepare("SELECT name, COALESCE(sql, '') AS sql FROM sqlite_master WHERE type='view' ORDER BY name")
    .all();

  const views = viewRows.map((row) => {
    const escaped = String(row.name).replace(/"/g, '""');
    const pragmaCols = db.prepare(`PRAGMA table_info("${escaped}")`).all();
    return {
      schema: 'main',
      name: row.name,
      definition: row.sql,
      columns: pragmaCols.map((c) => ({
        name: c.name,
        dataType: c.type || 'ANY',
        nullable: true,
        isPrimaryKey: false,
        isUnique: false,
        isAutoIncrement: false,
        defaultValue: null,
        comment: null,
        ordinalPosition: Number(c.cid) + 1,
      })),
    };
  });

  return {
    serverVersion: `SQLite ${ver} (Local System)`,
    defaultSchema: 'main',
    schemas: [
      {
        name: 'main',
        tables,
        views,
        functions: [],
        procedures: [],
        triggers: allTriggers,
      },
    ],
  };
}

export function executeSqlite(profile, sql) {
  const db = getOrCreateSqlite(profile);
  const totalStart = performance.now();
  const statements = splitSqlStatements(sql);
  const resultSets = [];
  const messages = [];

  for (const stmtSql of statements) {
    const stStart = performance.now();
    const stmt = db.prepare(stmtSql);
    const colsMeta = stmt.columns();

    if (colsMeta.length > 0) {
      const rawRows = stmt.all();
      const columns = colsMeta.map((c) => ({
        name: c.name,
        dataType: c.type || 'ANY',
        tableName: c.table || null,
      }));
      const rows = rawRows.map((rowObj) =>
        columns.map((c) => {
          const val = rowObj[c.name];
          if (val instanceof Uint8Array) return '0x' + Buffer.from(val).toString('hex');
          if (typeof val === 'bigint') return Number.isSafeInteger(Number(val)) ? Number(val) : val.toString();
          return val ?? null;
        })
      );
      const dur = Math.round(performance.now() - stStart);
      messages.push(`Returned ${rows.length} row(s) in ${dur} ms`);
      resultSets.push({ columns, rows, affectedRows: 0, statement: stmtSql, durationMs: dur });
    } else {
      const info = stmt.run();
      const affected = Number(info.changes ?? 0);
      const dur = Math.round(performance.now() - stStart);
      messages.push(`Statement executed (${affected} row(s) affected) in ${dur} ms`);
      resultSets.push({ columns: [], rows: [], affectedRows: affected, statement: stmtSql, durationMs: dur });
    }
  }

  return {
    resultSets,
    totalDurationMs: Math.round(performance.now() - totalStart),
    messages,
  };
}
