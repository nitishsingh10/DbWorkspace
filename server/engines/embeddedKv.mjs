import { readJsonStore, writeJsonStore } from '../storage.mjs';

function loadKv(connectionId) {
  let data = readJsonStore(`kvdb_${connectionId}`, null);
  if (!data) {
    data = {};
    writeJsonStore(`kvdb_${connectionId}`, data);
  }
  return data;
}

function saveKv(connectionId, data) {
  writeJsonStore(`kvdb_${connectionId}`, data);
}

function pruneExpired(state) {
  const now = Date.now();
  const next = {};
  for (const [k, v] of Object.entries(state)) {
    if (!v.expiresAt || v.expiresAt > now) next[k] = v;
  }
  return next;
}

export function introspectEmbeddedKv(connectionId) {
  const data = pruneExpired(loadKv(connectionId));
  return {
    serverVersion: 'Local Key-Value Engine (System)',
    defaultSchema: 'db0',
    schemas: [
      {
        name: 'db0',
        tables: [
          {
            schema: 'db0',
            name: 'keys',
            columns: [
              { name: 'key', dataType: 'KEY', nullable: false, isPrimaryKey: true, isUnique: true, isAutoIncrement: false, ordinalPosition: 1 },
              { name: 'type', dataType: 'STRING', nullable: false, isPrimaryKey: false, isUnique: false, isAutoIncrement: false, ordinalPosition: 2 },
              { name: 'ttl', dataType: 'INTEGER', nullable: true, isPrimaryKey: false, isUnique: false, isAutoIncrement: false, ordinalPosition: 3 },
              { name: 'value', dataType: 'ANY', nullable: true, isPrimaryKey: false, isUnique: false, isAutoIncrement: false, ordinalPosition: 4 },
            ],
            foreignKeys: [],
            indexes: [],
            triggers: [],
            rowCount: Object.keys(data).length,
            comment: 'Local persistent keyspace',
          },
        ],
        views: [],
        functions: [],
        procedures: [],
        triggers: [],
      },
    ],
  };
}

export function listEmbeddedKvEntries(connectionId) {
  const data = pruneExpired(loadKv(connectionId));
  return Object.values(data).sort((a, b) => a.key.localeCompare(b.key));
}

export function upsertEmbeddedKvEntry(connectionId, entry) {
  const data = { ...loadKv(connectionId) };
  data[entry.key] = entry;
  saveKv(connectionId, data);
}

export function deleteEmbeddedKvEntry(connectionId, key) {
  const data = { ...loadKv(connectionId) };
  delete data[key];
  saveKv(connectionId, data);
}

function shellSplit(line) {
  const out = [];
  let cur = '';
  let quote = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function executeEmbeddedKv(connectionId, input) {
  const totalStart = performance.now();
  let state = pruneExpired(loadKv(connectionId));
  const resultSets = [];
  const messages = [];

  for (const rawLine of input.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const tokens = shellSplit(line);
    if (tokens.length === 0) continue;
    const cmd = tokens[0].toUpperCase();
    const stStart = performance.now();
    let out = 'OK';

    switch (cmd) {
      case 'PING':
        out = 'PONG';
        break;
      case 'DBSIZE':
        out = Object.keys(state).length;
        break;
      case 'KEYS': {
        const pat = tokens[1] || '*';
        const regex = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
        out = Object.keys(state).filter((k) => regex.test(k));
        break;
      }
      case 'GET':
        out = state[tokens[1]] ? state[tokens[1]].value : null;
        break;
      case 'SET': {
        const key = tokens[1];
        const value = tokens.slice(2).join(' ');
        if (!key) throw new Error('SET requires key and value');
        state[key] = { key, type: 'string', value, expiresAt: null };
        saveKv(connectionId, state);
        out = 'OK';
        break;
      }
      case 'DEL': {
        let deleted = 0;
        for (const k of tokens.slice(1)) {
          if (state[k]) {
            delete state[k];
            deleted++;
          }
        }
        saveKv(connectionId, state);
        out = deleted;
        break;
      }
      case 'EXISTS':
        out = tokens.slice(1).filter((k) => Boolean(state[k])).length;
        break;
      case 'TYPE':
        out = state[tokens[1]]?.type ?? 'none';
        break;
      case 'INCR':
      case 'DECR': {
        const key = tokens[1];
        const cur = Number(state[key]?.value ?? 0);
        const next = cmd === 'INCR' ? cur + 1 : cur - 1;
        state[key] = { key, type: 'string', value: String(next), expiresAt: state[key]?.expiresAt ?? null };
        saveKv(connectionId, state);
        out = next;
        break;
      }
      case 'HSET': {
        const key = tokens[1];
        const existing = state[key]?.type === 'hash' ? { ...state[key].value } : {};
        for (let i = 2; i + 1 < tokens.length; i += 2) {
          existing[tokens[i]] = tokens[i + 1];
        }
        state[key] = { key, type: 'hash', value: existing, expiresAt: null };
        saveKv(connectionId, state);
        out = 1;
        break;
      }
      case 'HGET':
        out = state[tokens[1]]?.value?.[tokens[2]] ?? null;
        break;
      case 'HGETALL':
        out = state[tokens[1]]?.value ?? {};
        break;
      case 'LPUSH':
      case 'RPUSH': {
        const key = tokens[1];
        const list = Array.isArray(state[key]?.value) ? [...state[key].value] : [];
        const items = tokens.slice(2);
        if (cmd === 'LPUSH') list.unshift(...items.reverse());
        else list.push(...items);
        state[key] = { key, type: 'list', value: list, expiresAt: null };
        saveKv(connectionId, state);
        out = list.length;
        break;
      }
      case 'LRANGE': {
        const list = Array.isArray(state[tokens[1]]?.value) ? state[tokens[1]].value : [];
        const start = Number(tokens[2] ?? 0);
        const stopRaw = Number(tokens[3] ?? -1);
        const stop = stopRaw < 0 ? list.length + stopRaw + 1 : stopRaw + 1;
        out = list.slice(start, stop);
        break;
      }
      case 'EXPIRE': {
        const key = tokens[1];
        const secs = Number(tokens[2] ?? 0);
        if (state[key]) {
          state[key] = { ...state[key], expiresAt: Date.now() + secs * 1000 };
          saveKv(connectionId, state);
          out = 1;
        } else out = 0;
        break;
      }
      case 'TTL': {
        const entry = state[tokens[1]];
        if (!entry) out = -2;
        else if (!entry.expiresAt) out = -1;
        else out = Math.max(0, Math.round((entry.expiresAt - Date.now()) / 1000));
        break;
      }
      case 'FLUSHDB':
        state = {};
        saveKv(connectionId, state);
        out = 'OK';
        break;
      default:
        throw new Error(`Unsupported KV command "${cmd}"`);
    }

    const dur = Math.round(performance.now() - stStart);
    const rows = Array.isArray(out) ? out.map((item) => [item]) : [[out]];
    messages.push(`${cmd} -> ${dur} ms`);
    resultSets.push({
      columns: [{ name: 'result', dataType: 'KV', tableName: null }],
      rows,
      affectedRows: 0,
      statement: line,
      durationMs: dur,
    });
  }

  return {
    resultSets,
    totalDurationMs: Math.round(performance.now() - totalStart),
    messages,
  };
}
