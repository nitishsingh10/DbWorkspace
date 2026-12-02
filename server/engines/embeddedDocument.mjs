import { readJsonStore, writeJsonStore } from '../storage.mjs';

function loadDocDb(connectionId) {
  let data = readJsonStore(`docdb_${connectionId}`, null);
  if (!data) {
    data = {};
    writeJsonStore(`docdb_${connectionId}`, data);
  }
  return data;
}

function saveDocDb(connectionId, data) {
  writeJsonStore(`docdb_${connectionId}`, data);
}

function inferFieldType(docs, key) {
  for (const d of docs) {
    const v = d[key];
    if (v === null || v === undefined) continue;
    if (Array.isArray(v)) return 'ARRAY';
    if (typeof v === 'object') return 'OBJECT';
    if (typeof v === 'boolean') return 'BOOLEAN';
    if (typeof v === 'number') return Number.isInteger(v) ? 'INTEGER' : 'DOUBLE';
    return 'STRING';
  }
  return 'ANY';
}

export function introspectEmbeddedDocument(connectionId) {
  const db = loadDocDb(connectionId);
  const tables = Object.entries(db).map(([colName, docs]) => {
    const keySet = new Set(['_id']);
    for (const d of docs.slice(0, 50)) {
      Object.keys(d).forEach((k) => keySet.add(k));
    }
    return {
      schema: 'collections',
      name: colName,
      columns: Array.from(keySet).map((k, idx) => ({
        name: k,
        dataType: inferFieldType(docs, k),
        nullable: k !== '_id',
        isPrimaryKey: k === '_id',
        isUnique: k === '_id',
        isAutoIncrement: false,
        defaultValue: null,
        comment: null,
        ordinalPosition: idx + 1,
      })),
      foreignKeys: [],
      indexes: [{ name: '_id_', columns: ['_id'], isUnique: true, isPrimary: true, indexType: 'HASH' }],
      triggers: [],
      rowCount: docs.length,
      comment: 'Local JSON Document Collection',
    };
  });

  return {
    serverVersion: 'Local Mongo Document Engine (System)',
    defaultSchema: 'collections',
    schemas: [{ name: 'collections', tables, views: [], functions: [], procedures: [], triggers: [] }],
  };
}

export function listEmbeddedDocs(connectionId, collection) {
  const db = loadDocDb(connectionId);
  return db[collection] ?? [];
}

export function upsertEmbeddedDoc(connectionId, collection, doc) {
  const db = { ...loadDocDb(connectionId) };
  const list = db[collection] ? [...db[collection]] : [];
  const id = String(doc._id || `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const fullDoc = { ...doc, _id: id };
  const idx = list.findIndex((d) => d._id === id);
  if (idx >= 0) list[idx] = fullDoc;
  else list.push(fullDoc);
  db[collection] = list;
  saveDocDb(connectionId, db);
  return fullDoc;
}

export function deleteEmbeddedDoc(connectionId, collection, id) {
  const db = { ...loadDocDb(connectionId) };
  db[collection] = (db[collection] ?? []).filter((d) => d._id !== id);
  saveDocDb(connectionId, db);
}

function collectKeys(docs) {
  const set = new Set(['_id']);
  for (const d of docs) Object.keys(d).forEach((k) => set.add(k));
  return Array.from(set);
}

function matchesFilter(doc, filter) {
  return Object.entries(filter).every(([k, expected]) => {
    const val = doc[k];
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if ('$eq' in expected) return val === expected.$eq;
      if ('$ne' in expected) return val !== expected.$ne;
      if ('$gt' in expected) return Number(val) > Number(expected.$gt);
      if ('$gte' in expected) return Number(val) >= Number(expected.$gte);
      if ('$lt' in expected) return Number(val) < Number(expected.$lt);
      if ('$lte' in expected) return Number(val) <= Number(expected.$lte);
      if ('$in' in expected && Array.isArray(expected.$in)) return expected.$in.includes(val);
    }
    return val === expected;
  });
}

function parseArgsList(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const jsonNormalized = trimmed
    .replace(/([{,]\s*)([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/g, '$1"$2":')
    .replace(/'/g, '"');
  return JSON.parse(`[${jsonNormalized}]`);
}

export function executeEmbeddedDocument(connectionId, script) {
  const start = performance.now();
  const db = { ...loadDocDb(connectionId) };
  const resultSets = [];
  const messages = [];

  const lines = script
    .split(/;\s*\n|;\s*$/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const stmt of lines) {
    const stStart = performance.now();
    if (/^show\s+collections$/i.test(stmt)) {
      const rows = Object.entries(db).map(([name, docs]) => [name, docs.length]);
      resultSets.push({
        columns: [
          { name: 'collection', dataType: 'STRING', tableName: null },
          { name: 'documents', dataType: 'INTEGER', tableName: null },
        ],
        rows,
        affectedRows: 0,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Listed ${rows.length} collection(s)`);
      continue;
    }

    const createColMatch = stmt.match(/^db\.createCollection\(["']([^"']+)["']\)$/i);
    if (createColMatch) {
      const colName = createColMatch[1];
      if (!db[colName]) {
        db[colName] = [];
        saveDocDb(connectionId, db);
      }
      resultSets.push({
        columns: [{ name: 'ok', dataType: 'INTEGER', tableName: null }],
        rows: [[1]],
        affectedRows: 0,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Created collection "${colName}"`);
      continue;
    }

    const m = stmt.match(/^db\.([a-zA-Z0-9_]+)\.(find|insertOne|updateMany|deleteMany|countDocuments)\(([\s\S]*)\)$/);
    if (!m) {
      throw new Error(
        `Unsupported Mongo query: "${stmt}". Examples: show collections; db.createCollection("users"); db.users.insertOne({ name: "Ada" }); db.users.find({});`
      );
    }

    const [, colName, op, argsRaw] = m;
    const args = parseArgsList(argsRaw);
    const colDocs = db[colName] ? [...db[colName]] : [];

    if (op === 'find') {
      const filter = args[0] ?? {};
      const matched = colDocs.filter((doc) => matchesFilter(doc, filter));
      const keys = collectKeys(matched);
      resultSets.push({
        columns: keys.map((k) => ({ name: k, dataType: 'JSON', tableName: colName })),
        rows: matched.map((d) => keys.map((k) => d[k] ?? null)),
        affectedRows: 0,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Found ${matched.length} document(s) in ${colName}`);
    } else if (op === 'countDocuments') {
      const filter = args[0] ?? {};
      const cnt = colDocs.filter((doc) => matchesFilter(doc, filter)).length;
      resultSets.push({
        columns: [{ name: 'count', dataType: 'INTEGER', tableName: colName }],
        rows: [[cnt]],
        affectedRows: 0,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Counted ${cnt} document(s)`);
    } else if (op === 'insertOne') {
      const saved = upsertEmbeddedDoc(connectionId, colName, args[0] ?? {});
      db[colName] = listEmbeddedDocs(connectionId, colName);
      resultSets.push({
        columns: [{ name: 'insertedId', dataType: 'STRING', tableName: colName }],
        rows: [[saved._id]],
        affectedRows: 1,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Inserted document ${saved._id} into ${colName}`);
    } else if (op === 'updateMany') {
      const filter = args[0] ?? {};
      const update = args[1] ?? {};
      const setObj = update.$set ?? update;
      let count = 0;
      db[colName] = colDocs.map((doc) => {
        if (matchesFilter(doc, filter)) {
          count++;
          return { ...doc, ...setObj, _id: doc._id };
        }
        return doc;
      });
      saveDocDb(connectionId, db);
      resultSets.push({
        columns: [],
        rows: [],
        affectedRows: count,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Updated ${count} document(s) in ${colName}`);
    } else if (op === 'deleteMany') {
      const filter = args[0] ?? {};
      const remaining = colDocs.filter((doc) => !matchesFilter(doc, filter));
      const removed = colDocs.length - remaining.length;
      db[colName] = remaining;
      saveDocDb(connectionId, db);
      resultSets.push({
        columns: [],
        rows: [],
        affectedRows: removed,
        statement: stmt,
        durationMs: Math.round(performance.now() - stStart),
      });
      messages.push(`Deleted ${removed} document(s) from ${colName}`);
    }
  }

  return {
    resultSets,
    totalDurationMs: Math.round(performance.now() - start),
    messages,
  };
}
