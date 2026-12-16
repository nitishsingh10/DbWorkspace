import fs from 'node:fs';
import path from 'node:path';
import { MySQL } from 'mysql-wasm';
import { EMBEDDED_DB_DIR, ensureStorageDirs } from '../storage.mjs';
import { splitSqlStatements } from '../sqlSplit.mjs';
import { formatMysqlFieldType } from '../typeNames.mjs';

const sessions = new Map();

function normalizeCell(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'bigint') {
    return Number.isSafeInteger(Number(val)) ? Number(val) : val.toString();
  }
  if (val instanceof Date) return val.toISOString();
  if (val instanceof Uint8Array) {
    return '0x' + Buffer.from(val).toString('hex');
  }
  return val;
}

async function saveSnapshot(db, snapshotPath) {
  const dump = await db.dump();
  ensureStorageDirs();
  const tmpPath = `${snapshotPath}.tmp`;
  fs.writeFileSync(tmpPath, dump);
  fs.renameSync(tmpPath, snapshotPath);
}

function enqueue(session, fn) {
  const next = session.queue.then(fn, fn);
  session.queue = next.catch(() => {});
  return next;
}

function escMysqlStr(val) {
  return String(val ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

async function applyMysqlUserAccount(db, username, password) {
  const user = (username || '').trim();
  const pass = typeof password === 'string' ? password : '';
  if (!user && !pass) return;
  const targetUser = user || 'root';
  const escUser = escMysqlStr(targetUser);
  const escPass = escMysqlStr(pass);
  try {
    if (pass) {
      await db.exec(
        `CREATE USER IF NOT EXISTS '${escUser}'@'%' IDENTIFIED BY '${escPass}';
         ALTER USER '${escUser}'@'%' IDENTIFIED BY '${escPass}';
         GRANT ALL PRIVILEGES ON *.* TO '${escUser}'@'%' WITH GRANT OPTION;`
      );
      if (targetUser === 'root') {
        await db.exec(`ALTER USER 'root'@'localhost' IDENTIFIED BY '${escPass}';`).catch(() => {});
      }
    } else {
      await db.exec(
        `CREATE USER IF NOT EXISTS '${escUser}'@'%';
         GRANT ALL PRIVILEGES ON *.* TO '${escUser}'@'%' WITH GRANT OPTION;`
      );
    }
  } catch {
    // non-fatal if account syntax is unsupported in older snapshots
  }
}

export async function syncMysqlUserAccountIfOpen(profile) {
  const s = sessions.get(profile.id);
  if (!s) return;
  await enqueue(s, async () => {
    await applyMysqlUserAccount(s.db, profile.username, profile.password);
    await saveSnapshot(s.db, s.snapshotPath).catch(() => {});
  });
}

export async function getOrCreateEmbeddedMysql(profile) {
  const existing = sessions.get(profile.id);
  if (existing) return existing;

  ensureStorageDirs();
  const safeId = profile.id.replace(/[^a-zA-Z0-9_-]/g, '');
  const snapshotPath = path.join(EMBEDDED_DB_DIR, `${safeId}.mysql.gz`);
  const statePath = path.join(EMBEDDED_DB_DIR, `${safeId}.mysql-state.json`);
  const existingBytes = fs.existsSync(snapshotPath)
    ? new Uint8Array(fs.readFileSync(snapshotPath))
    : undefined;

  const fallbackDb = (profile.database || 'local_db').replace(/[^a-zA-Z0-9_]/g, '_') || 'local_db';
  const db = await MySQL.create(existingBytes ? { load: existingBytes } : {});
  await db.exec(`CREATE DATABASE IF NOT EXISTS \`${fallbackDb}\`; USE \`${fallbackDb}\`;`);

  let activeDb = fallbackDb;
  try {
    if (fs.existsSync(statePath)) {
      const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      const savedDb = String(saved?.currentDb || '').replace(/[^a-zA-Z0-9_]/g, '_');
      if (savedDb) {
        const chk = await db.query(
          'SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
          [savedDb]
        );
        if (chk.rows.length > 0) activeDb = savedDb;
      }
    }
    // If default database is empty while another user database (e.g. FreshMart) has tables, switch to it
    const curCountRes = await db.query(
      'SELECT COUNT(*) AS cnt FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
      [activeDb]
    );
    const curCount = Number(curCountRes.rows[0]?.cnt ?? 0);
    if (curCount === 0) {
      const popRes = await db.query(
        `SELECT TABLE_SCHEMA FROM information_schema.TABLES
         WHERE TABLE_SCHEMA NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys', 'test')
         GROUP BY TABLE_SCHEMA ORDER BY COUNT(*) DESC, TABLE_SCHEMA ASC LIMIT 1`
      );
      const populatedDb = popRes.rows[0]?.TABLE_SCHEMA;
      if (populatedDb) activeDb = String(populatedDb);
    }
    if (activeDb !== fallbackDb) {
      await db.exec(`USE \`${activeDb}\`;`);
    }
  } catch {
    activeDb = fallbackDb;
  }

  if (profile.username?.trim() || profile.password) {
    await applyMysqlUserAccount(db, profile.username, profile.password);
  }

  const session = {
    db,
    snapshotPath,
    statePath,
    defaultDb: activeDb,
    queue: Promise.resolve(),
  };
  sessions.set(profile.id, session);
  return session;
}

export async function withEmbeddedMysqlSession(profile, fn) {
  const s = await getOrCreateEmbeddedMysql(profile);
  return enqueue(s, () => fn(s, { saveSnapshot: () => saveSnapshot(s.db, s.snapshotPath) }));
}

export async function closeEmbeddedMysql(connectionId) {
  const s = sessions.get(connectionId);
  if (!s) return;
  sessions.delete(connectionId);
  await enqueue(s, async () => {
    await saveSnapshot(s.db, s.snapshotPath).catch(() => {});
    await s.db.close().catch(() => {});
  });
}

export async function introspectEmbeddedMysql(profile) {
  const s = await getOrCreateEmbeddedMysql(profile);
  return enqueue(s, async () => {
    const { db } = s;
    const verRes = await db.query('SELECT VERSION() AS v');
    const version = String(verRes.rows[0]?.v ?? '9.7');

    const curRes = await db.query('SELECT DATABASE() AS d');
    const currentDb = curRes.rows[0]?.d ?? s.defaultDb;

    const schemaRes = await db.query(
      `SELECT SCHEMA_NAME FROM information_schema.SCHEMATA
       WHERE SCHEMA_NAME NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
       ORDER BY SCHEMA_NAME`
    );
    const schemaNames = schemaRes.rows.map((r) => r.SCHEMA_NAME);
    if (!schemaNames.includes(currentDb)) schemaNames.unshift(currentDb);

    const schemas = [];
    for (const schemaName of schemaNames) {
      if (schemaName === 'test' && currentDb !== 'test') continue;

      const tblRes = await db.query(
        `SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS, TABLE_COMMENT
         FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`,
        [schemaName]
      );

      const tablesMap = new Map();
      const viewsMap = new Map();
      for (const r of tblRes.rows) {
        if (String(r.TABLE_TYPE).toUpperCase() === 'VIEW') {
          viewsMap.set(r.TABLE_NAME, {
            schema: schemaName,
            name: r.TABLE_NAME,
            definition: '',
            columns: [],
          });
        } else {
          tablesMap.set(r.TABLE_NAME, {
            schema: schemaName,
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

      const colRes = await db.query(
        `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, EXTRA,
                COLUMN_DEFAULT, COLUMN_COMMENT, ORDINAL_POSITION
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME, ORDINAL_POSITION`,
        [schemaName]
      );

      for (const r of colRes.rows) {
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

      const fkRes = await db.query(
        `SELECT kcu.TABLE_NAME, kcu.CONSTRAINT_NAME, kcu.COLUMN_NAME,
                kcu.REFERENCED_TABLE_SCHEMA, kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME,
                rc.DELETE_RULE, rc.UPDATE_RULE
         FROM information_schema.KEY_COLUMN_USAGE kcu
         LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
           ON rc.CONSTRAINT_SCHEMA = kcu.TABLE_SCHEMA
          AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
          AND rc.TABLE_NAME = kcu.TABLE_NAME
         WHERE kcu.TABLE_SCHEMA = ? AND kcu.REFERENCED_TABLE_NAME IS NOT NULL
         ORDER BY kcu.TABLE_NAME, kcu.ORDINAL_POSITION`,
        [schemaName]
      );
      for (const r of fkRes.rows) {
        tablesMap.get(r.TABLE_NAME)?.foreignKeys.push({
          name: r.CONSTRAINT_NAME,
          columnName: r.COLUMN_NAME,
          referencedSchema: r.REFERENCED_TABLE_SCHEMA || schemaName,
          referencedTable: r.REFERENCED_TABLE_NAME,
          referencedColumn: r.REFERENCED_COLUMN_NAME,
          onDelete: r.DELETE_RULE,
          onUpdate: r.UPDATE_RULE,
        });
      }

      const idxRes = await db.query(
        `SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME, INDEX_TYPE
         FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
        [schemaName]
      );
      const idxBuilder = new Map();
      for (const r of idxRes.rows) {
        const key = `${r.TABLE_NAME}::${r.INDEX_NAME}`;
        let entry = idxBuilder.get(key);
        if (!entry) {
          entry = {
            name: r.INDEX_NAME,
            columns: [],
            isUnique: Number(r.NON_UNIQUE) === 0,
            isPrimary: r.INDEX_NAME === 'PRIMARY',
            indexType: r.INDEX_TYPE,
          };
          idxBuilder.set(key, entry);
        }
        entry.columns.push(r.COLUMN_NAME);
      }
      for (const [key, idx] of idxBuilder.entries()) {
        tablesMap.get(key.split('::')[0])?.indexes.push(idx);
      }

      const viewDefRes = await db.query(
        `SELECT TABLE_NAME, VIEW_DEFINITION FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?`,
        [schemaName]
      );
      for (const r of viewDefRes.rows) {
        const vw = viewsMap.get(r.TABLE_NAME);
        if (vw) vw.definition = r.VIEW_DEFINITION ?? '';
      }

      const paramRes = await db.query(
        `SELECT SPECIFIC_NAME, PARAMETER_NAME, PARAMETER_MODE, DTD_IDENTIFIER
         FROM information_schema.PARAMETERS
         WHERE SPECIFIC_SCHEMA = ? AND ORDINAL_POSITION > 0
         ORDER BY SPECIFIC_NAME, ORDINAL_POSITION`,
        [schemaName]
      );
      const paramsMap = new Map();
      for (const r of paramRes.rows) {
        const list = paramsMap.get(r.SPECIFIC_NAME) ?? [];
        list.push({
          name: r.PARAMETER_NAME || '',
          mode: r.PARAMETER_MODE || 'IN',
          dataType: r.DTD_IDENTIFIER,
          defaultValue: null,
        });
        paramsMap.set(r.SPECIFIC_NAME, list);
      }

      const routineRes = await db.query(
        `SELECT ROUTINE_NAME, ROUTINE_TYPE, DTD_IDENTIFIER, ROUTINE_DEFINITION, ROUTINE_COMMENT
         FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME`,
        [schemaName]
      );
      const functions = [];
      const procedures = [];
      for (const r of routineRes.rows) {
        const isFn = String(r.ROUTINE_TYPE).toUpperCase() === 'FUNCTION';
        const meta = {
          schema: schemaName,
          name: r.ROUTINE_NAME,
          kind: isFn ? 'function' : 'procedure',
          returnType: isFn ? r.DTD_IDENTIFIER : null,
          language: 'SQL',
          definition: r.ROUTINE_DEFINITION || '',
          parameters: paramsMap.get(r.ROUTINE_NAME) ?? [],
          comment: r.ROUTINE_COMMENT || null,
        };
        if (isFn) functions.push(meta);
        else procedures.push(meta);
      }

      const trgRes = await db.query(
        `SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, ACTION_STATEMENT
         FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME`,
        [schemaName]
      );
      const triggers = [];
      for (const r of trgRes.rows) {
        const trg = {
          schema: schemaName,
          name: r.TRIGGER_NAME,
          tableName: r.EVENT_OBJECT_TABLE,
          timing: r.ACTION_TIMING,
          event: r.EVENT_MANIPULATION,
          definition: r.ACTION_STATEMENT,
        };
        tablesMap.get(trg.tableName)?.triggers.push(trg);
        triggers.push(trg);
      }

      schemas.push({
        name: schemaName,
        tables: Array.from(tablesMap.values()),
        views: Array.from(viewsMap.values()),
        functions,
        procedures,
        triggers,
      });
    }

    return {
      serverVersion: `MySQL ${version} (Local System)`,
      defaultSchema: currentDb,
      schemas,
    };
  });
}

export async function executeEmbeddedMysql(profile, sql, targetSchema) {
  const s = await getOrCreateEmbeddedMysql(profile);
  return enqueue(s, async () => {
    const totalStart = performance.now();
    if (
      targetSchema &&
      !/^\s*(?:--[^\n]*\n|\s)*(?:USE|CREATE\s+DATABASE|DROP\s+DATABASE)\b/i.test(sql)
    ) {
      const safeTarget = String(targetSchema).replace(/[^a-zA-Z0-9_]/g, '_');
      if (safeTarget && safeTarget !== s.defaultDb) {
        await s.db.query(`USE \`${safeTarget}\``).catch(() => {});
        s.defaultDb = safeTarget;
        try {
          fs.writeFileSync(s.statePath, JSON.stringify({ currentDb: safeTarget }), 'utf8');
        } catch {
          // non-fatal
        }
      }
    }

    const statements = splitSqlStatements(sql);
    const resultSets = [];
    const messages = [];
    let mutated = false;

    for (const stmt of statements) {
      const stStart = performance.now();
      const res = await s.db.query(stmt, undefined, { rowMode: 'array' });
      const dur = Math.round(performance.now() - stStart);

      const useMatch = /^\s*USE\s+`?([a-zA-Z0-9_]+)`?/i.exec(stmt);
      if (useMatch) {
        s.defaultDb = useMatch[1];
        try {
          fs.writeFileSync(s.statePath, JSON.stringify({ currentDb: s.defaultDb }), 'utf8');
        } catch {
          // non-fatal
        }
      }

      if (/^\s*(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|RENAME|REPLACE|CALL)\b/i.test(stmt)) {
        mutated = true;
      }

      const columns = (res.fields ?? []).map((f) => ({
        name: f.name,
        dataType: formatMysqlFieldType(f.type, f.charset),
        tableName: null,
      }));
      const rows = Array.isArray(res.rows)
        ? res.rows.map((row) => row.map(normalizeCell))
        : [];
      const affected = Number(res.affectedRows ?? 0);

      if (columns.length > 0) {
        messages.push(`Returned ${rows.length} row(s) in ${dur} ms`);
      } else {
        messages.push(`Statement executed (${affected} row(s) affected) in ${dur} ms`);
      }

      resultSets.push({
        columns,
        rows,
        affectedRows: affected,
        statement: stmt,
        durationMs: dur,
      });
    }

    if (mutated) {
      await saveSnapshot(s.db, s.snapshotPath).catch(() => {});
    }

    return {
      resultSets,
      totalDurationMs: Math.round(performance.now() - totalStart),
      messages,
    };
  });
}
