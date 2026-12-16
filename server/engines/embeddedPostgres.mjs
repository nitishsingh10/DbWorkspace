import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { EMBEDDED_DB_DIR, ensureStorageDirs } from '../storage.mjs';
import { splitSqlStatements } from '../sqlSplit.mjs';
import { formatPgTypeOid } from '../typeNames.mjs';

const sessions = new Map();

function normalizeCell(val) {
  if (val instanceof Date) return val.toISOString();
  if (val instanceof Uint8Array) return '0x' + Buffer.from(val).toString('hex');
  if (typeof val === 'bigint') {
    return Number.isSafeInteger(Number(val)) ? Number(val) : val.toString();
  }
  return val;
}

function enqueue(session, fn) {
  const next = session.queue.then(fn, fn);
  session.queue = next.catch(() => {});
  return next;
}

function escPgIdent(name) {
  return `"${String(name || '').replace(/"/g, '""')}"`;
}

function escPgLiteral(val) {
  return `'${String(val ?? '').replace(/'/g, "''")}'`;
}

async function applyPostgresRole(db, username, password) {
  const user = (username || '').trim();
  const pass = typeof password === 'string' ? password : '';
  if (!user && !pass) return;
  const roleName = user || 'postgres';
  const ident = escPgIdent(roleName);
  const pwdClause = pass ? `PASSWORD ${escPgLiteral(pass)}` : '';
  try {
    await db.exec(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${escPgLiteral(roleName)}) THEN
          CREATE ROLE ${ident} WITH LOGIN SUPERUSER ${pwdClause};
        ${pass ? `ELSE\n          ALTER ROLE ${ident} WITH ${pwdClause};` : ''}
        END IF;
      END
      $$;
    `);
  } catch {
    // non-fatal role sync
  }
}

export async function syncPostgresRoleIfOpen(profile) {
  const s = sessions.get(profile.id);
  if (!s) return;
  await enqueue(s, async () => {
    await applyPostgresRole(s.db, profile.username, profile.password);
  });
}

export async function getOrCreateEmbeddedPostgres(profile) {
  const existing = sessions.get(profile.id);
  if (existing) return existing;

  ensureStorageDirs();
  const safeId = profile.id.replace(/[^a-zA-Z0-9_-]/g, '');
  const dataDir = path.join(EMBEDDED_DB_DIR, `pg_${safeId}`);
  fs.mkdirSync(dataDir, { recursive: true });

  const db = new PGlite(dataDir);
  await db.waitReady;
  if (profile.username?.trim() || profile.password) {
    await applyPostgresRole(db, profile.username, profile.password);
  }

  const session = { db, dataDir, queue: Promise.resolve() };
  sessions.set(profile.id, session);
  return session;
}

export async function withEmbeddedPostgresSession(profile, fn) {
  const s = await getOrCreateEmbeddedPostgres(profile);
  return enqueue(s, () => fn(s));
}

export async function closeEmbeddedPostgres(connectionId) {
  const s = sessions.get(connectionId);
  if (!s) return;
  sessions.delete(connectionId);
  await enqueue(s, async () => {
    await s.db.close().catch(() => {});
  });
}

function parsePgArgs(args) {
  if (!args || !args.trim()) return [];
  return args.split(',').map((part) => {
    const tokens = part.trim().split(/\s+/);
    let mode = 'IN';
    let idx = 0;
    if (tokens[0] && ['IN', 'OUT', 'INOUT', 'VARIADIC'].includes(tokens[0].toUpperCase())) {
      mode = tokens[0].toUpperCase();
      idx = 1;
    }
    const rest = tokens.slice(idx);
    if (rest.length >= 2) {
      return { name: rest[0], mode, dataType: rest.slice(1).join(' '), defaultValue: null };
    }
    return { name: '', mode, dataType: rest.join(' '), defaultValue: null };
  });
}

export async function introspectEmbeddedPostgres(profile) {
  const s = await getOrCreateEmbeddedPostgres(profile);
  return enqueue(s, async () => {
    const { db } = s;

    const verRes = await db.query('SELECT version()');
    const rawVer = verRes.rows[0]?.version ?? 'PostgreSQL';
    const serverVersion = rawVer.split(' on ')[0] || 'PostgreSQL (Local System)';

    const schemaRes = await db.query(`
      SELECT nspname FROM pg_namespace
      WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
        AND nspname NOT LIKE 'pg_temp_%' AND nspname NOT LIKE 'pg_toast_temp_%'
      ORDER BY CASE WHEN nspname = 'public' THEN 0 ELSE 1 END, nspname
    `);
    const schemaNames = schemaRes.rows.map((r) => r.nspname);

    const schemasMap = new Map();
    for (const name of schemaNames) {
      schemasMap.set(name, {
        name,
        tables: [],
        views: [],
        functions: [],
        procedures: [],
        triggers: [],
      });
    }

    const tableLookup = new Map();
    const viewLookup = new Map();

    const objRes = await db.query(
      `SELECT n.nspname, c.relname, c.relkind::text,
              CASE WHEN c.reltuples >= 0 THEN c.reltuples::int ELSE NULL END AS reltuples,
              obj_description(c.oid, 'pg_class') AS comment
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = ANY($1) AND c.relkind IN ('r', 'p', 'v', 'm')
       ORDER BY n.nspname, c.relname`,
      [schemaNames]
    );

    for (const r of objRes.rows) {
      const key = `${r.nspname}.${r.relname}`;
      if (r.relkind === 'v' || r.relkind === 'm') {
        viewLookup.set(key, {
          schema: r.nspname,
          name: r.relname,
          definition: '',
          columns: [],
        });
      } else {
        tableLookup.set(key, {
          schema: r.nspname,
          name: r.relname,
          columns: [],
          foreignKeys: [],
          indexes: [],
          triggers: [],
          rowCount: r.reltuples,
          comment: r.comment,
        });
      }
    }

    const colRes = await db.query(
      `SELECT c.table_schema, c.table_name, c.column_name,
              COALESCE(pg_catalog.format_type(a.atttypid, a.atttypmod), c.data_type) AS data_type,
              (c.is_nullable = 'YES') AS nullable,
              c.column_default,
              c.ordinal_position::int,
              EXISTS (
                SELECT 1 FROM pg_constraint con
                WHERE con.conrelid = cls.oid AND con.contype = 'p' AND a.attnum = ANY(con.conkey)
              ) AS is_pk,
              EXISTS (
                SELECT 1 FROM pg_constraint con
                WHERE con.conrelid = cls.oid AND con.contype IN ('p', 'u')
                  AND array_length(con.conkey, 1) = 1 AND a.attnum = ANY(con.conkey)
              ) AS is_uq,
              (c.is_identity = 'YES' OR COALESCE(c.column_default, '') LIKE 'nextval(%') AS is_ai,
              col_description(cls.oid, a.attnum) AS comment
       FROM information_schema.columns c
       JOIN pg_namespace n ON n.nspname = c.table_schema
       JOIN pg_class cls ON cls.relnamespace = n.oid AND cls.relname = c.table_name
       JOIN pg_attribute a ON a.attrelid = cls.oid AND a.attname = c.column_name
       WHERE c.table_schema = ANY($1)
       ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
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
        comment: r.comment,
      };
      const key = `${r.table_schema}.${r.table_name}`;
      tableLookup.get(key)?.columns.push(col);
      viewLookup.get(key)?.columns.push(col);
    }

    const fkRes = await db.query(
      `SELECT tc.table_schema, tc.table_name, tc.constraint_name, kcu.column_name,
              ccu.table_schema AS ref_schema, ccu.table_name AS ref_table, ccu.column_name AS ref_column,
              rc.delete_rule, rc.update_rule
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name AND tc.constraint_schema = kcu.constraint_schema
       JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.constraint_schema
       JOIN information_schema.referential_constraints rc
         ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.constraint_schema
       WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = ANY($1)
       ORDER BY tc.table_schema, tc.table_name, kcu.ordinal_position`,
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

    const idxRes = await db.query(
      `SELECT n.nspname, ct.relname AS table_name, ci.relname AS index_name,
              idx.indisunique AS is_unique, idx.indisprimary AS is_primary,
              ARRAY(
                SELECT a.attname FROM unnest(idx.indkey) WITH ORDINALITY AS k(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = ct.oid AND a.attnum = k.attnum
                ORDER BY k.ord
              )::text[] AS columns,
              am.amname
       FROM pg_index idx
       JOIN pg_class ct ON ct.oid = idx.indrelid
       JOIN pg_class ci ON ci.oid = idx.indexrelid
       JOIN pg_namespace n ON n.oid = ct.relnamespace
       JOIN pg_am am ON am.oid = ci.relam
       WHERE n.nspname = ANY($1)
       ORDER BY n.nspname, ct.relname, ci.relname`,
      [schemaNames]
    );
    for (const r of idxRes.rows) {
      tableLookup.get(`${r.nspname}.${r.table_name}`)?.indexes.push({
        name: r.index_name,
        columns: r.columns,
        isUnique: r.is_unique,
        isPrimary: r.is_primary,
        indexType: r.amname,
      });
    }

    const viewDefRes = await db.query(
      `SELECT schemaname, viewname, COALESCE(definition, '') AS definition FROM pg_views WHERE schemaname = ANY($1)
       UNION ALL
       SELECT schemaname, matviewname, COALESCE(definition, '') AS definition FROM pg_matviews WHERE schemaname = ANY($1)`,
      [schemaNames]
    );
    for (const r of viewDefRes.rows) {
      const vw = viewLookup.get(`${r.schemaname}.${r.viewname}`);
      if (vw) vw.definition = r.definition;
    }

    const routineRes = await db.query(
      `SELECT n.nspname, p.proname, p.prokind::text,
              pg_catalog.pg_get_function_result(p.oid) AS return_type,
              l.lanname,
              COALESCE(pg_catalog.pg_get_functiondef(p.oid), p.prosrc) AS definition,
              pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
              obj_description(p.oid, 'pg_proc') AS comment
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       JOIN pg_language l ON l.oid = p.prolang
       WHERE n.nspname = ANY($1) AND p.prokind IN ('f', 'p')
       ORDER BY n.nspname, p.proname`,
      [schemaNames]
    );
    for (const r of routineRes.rows) {
      const so = schemasMap.get(r.nspname);
      if (!so) continue;
      const meta = {
        schema: r.nspname,
        name: r.proname,
        kind: r.prokind === 'p' ? 'procedure' : 'function',
        returnType: r.prokind === 'p' ? null : r.return_type,
        language: r.lanname,
        definition: r.definition,
        parameters: parsePgArgs(r.args),
        comment: r.comment,
      };
      if (meta.kind === 'procedure') so.procedures.push(meta);
      else so.functions.push(meta);
    }

    const trgRes = await db.query(
      `SELECT n.nspname, t.tgname, c.relname AS table_name,
              CASE WHEN (t.tgtype & 2) > 0 THEN 'BEFORE' WHEN (t.tgtype & 64) > 0 THEN 'INSTEAD OF' ELSE 'AFTER' END AS timing,
              TRIM(BOTH ' ' FROM CONCAT_WS(' OR ',
                CASE WHEN (t.tgtype & 4) > 0 THEN 'INSERT' END,
                CASE WHEN (t.tgtype & 8) > 0 THEN 'DELETE' END,
                CASE WHEN (t.tgtype & 16) > 0 THEN 'UPDATE' END)) AS event,
              pg_get_triggerdef(t.oid) AS definition
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE NOT t.tgisinternal AND n.nspname = ANY($1)
       ORDER BY n.nspname, t.tgname`,
      [schemaNames]
    );
    for (const r of trgRes.rows) {
      const trg = {
        schema: r.nspname,
        name: r.tgname,
        tableName: r.table_name,
        timing: r.timing,
        event: r.event,
        definition: r.definition,
      };
      tableLookup.get(`${r.nspname}.${r.table_name}`)?.triggers.push(trg);
      schemasMap.get(r.nspname)?.triggers.push(trg);
    }

    for (const tbl of tableLookup.values()) schemasMap.get(tbl.schema)?.tables.push(tbl);
    for (const vw of viewLookup.values()) schemasMap.get(vw.schema)?.views.push(vw);

    return {
      serverVersion: `${serverVersion} (Local System)`,
      defaultSchema: 'public',
      schemas: Array.from(schemasMap.values()),
    };
  });
}

export async function executeEmbeddedPostgres(profile, sql) {
  const s = await getOrCreateEmbeddedPostgres(profile);
  return enqueue(s, async () => {
    const totalStart = performance.now();
    const statements = splitSqlStatements(sql);
    const resultSets = [];
    const messages = [];

    for (const stmt of statements) {
      const stStart = performance.now();
      const resList = await s.db.exec(stmt, { rowMode: 'array' });
      const dur = Math.round(performance.now() - stStart);

      for (const res of resList) {
        const columns = (res.fields ?? []).map((f) => ({
          name: f.name,
          dataType: formatPgTypeOid(f.dataTypeID),
          tableName: null,
        }));
        const rows = (res.rows ?? []).map((row) => row.map(normalizeCell));
        const affected = res.affectedRows ?? 0;

        if (columns.length > 0) {
          messages.push(`Returned ${rows.length} row(s) in ${dur} ms`);
        } else {
          messages.push(`${res.command || 'OK'} (${affected} row(s) affected) in ${dur} ms`);
        }

        resultSets.push({
          columns,
          rows,
          affectedRows: affected,
          statement: stmt,
          durationMs: dur,
        });
      }
    }

    return {
      resultSets,
      totalDurationMs: Math.round(performance.now() - totalStart),
      messages,
    };
  });
}
