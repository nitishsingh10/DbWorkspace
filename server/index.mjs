import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DATA_DIR,
  EMBEDDED_DB_DIR,
  deleteEmbeddedFiles,
  ensureStorageDirs,
  readJsonStore,
  revealInFileManager,
  writeJsonStore,
} from './storage.mjs';
import { discoverLocalDatabases } from './discover.mjs';
import { saveLocalAuth, verifyOrInitLocalAuth } from './localAuth.mjs';
import {
  getAllTcpBridgeStatuses,
  getExposedTcpPortsSet,
  isTcpBridgeSupported,
  startTcpBridge,
  stopAllTcpBridges,
  stopTcpBridge,
} from './tcpServers.mjs';
import {
  closeEmbeddedMysql,
  executeEmbeddedMysql,
  introspectEmbeddedMysql,
  syncMysqlUserAccountIfOpen,
} from './engines/embeddedMysql.mjs';
import {
  closeEmbeddedPostgres,
  executeEmbeddedPostgres,
  introspectEmbeddedPostgres,
  syncPostgresRoleIfOpen,
} from './engines/embeddedPostgres.mjs';
import {
  closeSqlite,
  executeSqlite,
  introspectSqlite,
} from './engines/embeddedSqlite.mjs';
import {
  closeEmbeddedDuckdb,
  executeEmbeddedDuckdb,
  introspectEmbeddedDuckdb,
} from './engines/embeddedDuckdb.mjs';
import {
  deleteEmbeddedDoc,
  executeEmbeddedDocument,
  introspectEmbeddedDocument,
  listEmbeddedDocs,
  upsertEmbeddedDoc,
} from './engines/embeddedDocument.mjs';
import {
  deleteEmbeddedKvEntry,
  executeEmbeddedKv,
  introspectEmbeddedKv,
  listEmbeddedKvEntries,
  upsertEmbeddedKvEntry,
} from './engines/embeddedKv.mjs';
import {
  connectExternal,
  disconnectExternal,
  executeExternal,
  introspectExternal,
  mongoDeleteDoc,
  mongoListDocs,
  mongoUpsertDoc,
  testExternal,
} from './engines/externalDrivers.mjs';

const PORT = Number(process.env.OMNI_ENGINE_PORT || 4310);
const SERVE_DIST = process.argv.includes('--serve-dist');
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

const activeProfiles = new Map();

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

function isLocalEmbeddedEngine(engine) {
  return (
    engine === 'embedded_mysql' ||
    engine === 'embedded_postgres' ||
    engine === 'embedded_sqlite' ||
    engine === 'embedded_duckdb' ||
    engine === 'embedded_document' ||
    engine === 'embedded_kv'
  );
}

async function connectByProfile(profile) {
  console.log(`[Engine] Connecting "${profile.name}" (${profile.engine})...`);
  if (isLocalEmbeddedEngine(profile.engine)) {
    verifyOrInitLocalAuth(profile, 'connect');
  }
  let meta;
  switch (profile.engine) {
    case 'embedded_mysql':
      meta = await introspectEmbeddedMysql(profile);
      break;
    case 'embedded_postgres':
      meta = await introspectEmbeddedPostgres(profile);
      break;
    case 'embedded_sqlite':
    case 'sqlite':
      meta = await introspectSqlite(profile);
      break;
    case 'embedded_duckdb':
      meta = await introspectEmbeddedDuckdb(profile);
      break;
    case 'embedded_document':
      meta = await introspectEmbeddedDocument(profile.id);
      break;
    case 'embedded_kv':
      meta = await introspectEmbeddedKv(profile.id);
      break;
    default:
      meta = await connectExternal(profile);
      break;
  }
  activeProfiles.set(profile.id, profile);
  if (isTcpBridgeSupported(profile.engine) && profile.exposeTcpPort) {
    try {
      const bridge = await startTcpBridge(profile);
      console.log(`[TCP Bridge] Exposing "${profile.name}" on ${bridge.host}:${bridge.port}`);
    } catch (err) {
      console.warn(`[TCP Bridge] Could not bind port for "${profile.name}": ${err?.message || err}`);
    }
  }
  return meta;
}

async function disconnectById(connectionId) {
  await stopTcpBridge(connectionId).catch(() => {});
  const p = activeProfiles.get(connectionId);
  activeProfiles.delete(connectionId);
  if (!p) return;
  switch (p.engine) {
    case 'embedded_mysql':
      return closeEmbeddedMysql(connectionId);
    case 'embedded_postgres':
      return closeEmbeddedPostgres(connectionId);
    case 'embedded_sqlite':
    case 'sqlite':
      return closeSqlite(connectionId);
    case 'embedded_duckdb':
      return closeEmbeddedDuckdb(connectionId);
    case 'embedded_document':
    case 'embedded_kv':
      return;
    default:
      return disconnectExternal(connectionId);
  }
}

async function introspectByProfile(profile, targetDb) {
  switch (profile.engine) {
    case 'embedded_mysql':
      return introspectEmbeddedMysql(profile);
    case 'embedded_postgres':
      return introspectEmbeddedPostgres(profile);
    case 'embedded_sqlite':
    case 'sqlite':
      return introspectSqlite(profile);
    case 'embedded_duckdb':
      return introspectEmbeddedDuckdb(profile);
    case 'embedded_document':
      return introspectEmbeddedDocument(profile.id);
    case 'embedded_kv':
      return introspectEmbeddedKv(profile.id);
    default:
      return introspectExternal(profile, targetDb);
  }
}

async function executeByProfile(profile, sql, targetSchema) {
  switch (profile.engine) {
    case 'embedded_mysql':
      return executeEmbeddedMysql(profile, sql, targetSchema);
    case 'embedded_postgres':
      return executeEmbeddedPostgres(profile, sql);
    case 'embedded_sqlite':
    case 'sqlite':
      return executeSqlite(profile, sql);
    case 'embedded_duckdb':
      return executeEmbeddedDuckdb(profile, sql);
    case 'embedded_document':
      return executeEmbeddedDocument(profile.id, sql);
    case 'embedded_kv':
      return executeEmbeddedKv(profile.id, sql);
    default:
      return executeExternal(profile, sql);
  }
}

async function testByProfile(profile) {
  const start = performance.now();
  if (isLocalEmbeddedEngine(profile.engine) || profile.engine === 'sqlite') {
    try {
      if (isLocalEmbeddedEngine(profile.engine)) {
        verifyOrInitLocalAuth(profile, 'test');
      }
      const meta = await introspectByProfile(profile);
      return {
        ok: true,
        message: `Connected: ${meta.serverVersion}`,
        serverVersion: meta.serverVersion,
        latencyMs: Math.round(performance.now() - start),
      };
    } catch (e) {
      return {
        ok: false,
        message: e instanceof Error ? e.message : String(e),
        serverVersion: null,
        latencyMs: Math.round(performance.now() - start),
      };
    }
  }
  return testExternal(profile);
}

function getProfileFromStore(connectionId) {
  if (activeProfiles.has(connectionId)) return activeProfiles.get(connectionId);
  const saved = readJsonStore('connections', []);
  return Array.isArray(saved) ? saved.find((c) => c.id === connectionId) : null;
}

ensureStorageDirs();

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  try {
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        dataDir: DATA_DIR,
        embeddedDbDir: EMBEDDED_DB_DIR,
        activeConnectionIds: Array.from(activeProfiles.keys()),
        tcpBridges: getAllTcpBridgeStatuses(),
      });
    }

    if (url.pathname === '/api/discover') {
      const result = await discoverLocalDatabases(activeProfiles, getExposedTcpPortsSet());
      return sendJson(res, 200, {
        ...result,
        tcpBridges: getAllTcpBridgeStatuses(),
      });
    }

    if (url.pathname === '/api/storage-info') {
      return sendJson(res, 200, { appDataDir: DATA_DIR, embeddedDbDir: EMBEDDED_DB_DIR });
    }

    if (url.pathname === '/api/reveal-path' && req.method === 'POST') {
      const body = await readBody(req);
      revealInFileManager(body.path);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname.startsWith('/api/store/')) {
      const storeName = decodeURIComponent(url.pathname.slice('/api/store/'.length));
      if (req.method === 'GET') {
        const data = readJsonStore(storeName, null);
        return sendJson(res, 200, { data });
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        writeJsonStore(storeName, body.data);
        return sendJson(res, 200, { ok: true });
      }
    }

    if (url.pathname === '/api/db/connect' && req.method === 'POST') {
      const body = await readBody(req);
      const meta = await connectByProfile(body.profile);
      console.log(`[Engine] Connected "${body.profile.name}" -> ${meta.serverVersion}`);
      return sendJson(res, 200, meta);
    }

    if (url.pathname === '/api/db/disconnect' && req.method === 'POST') {
      const body = await readBody(req);
      await disconnectById(body.connectionId);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/db/update-local-auth' && req.method === 'POST') {
      const body = await readBody(req);
      const profile = body.profile;
      if (!profile?.id) throw new Error('Connection profile missing');
      saveLocalAuth(profile.id, profile.username, profile.password);
      if (profile.engine === 'embedded_mysql') {
        await syncMysqlUserAccountIfOpen(profile);
      } else if (profile.engine === 'embedded_postgres') {
        await syncPostgresRoleIfOpen(profile);
      }
      if (activeProfiles.has(profile.id)) {
        activeProfiles.set(profile.id, profile);
      }
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/db/tcp-status') {
      return sendJson(res, 200, { bridges: getAllTcpBridgeStatuses() });
    }

    if (url.pathname === '/api/db/tcp-start' && req.method === 'POST') {
      const body = await readBody(req);
      const profile = body.profile || getProfileFromStore(body.connectionId);
      if (!profile) throw new Error('Connection profile not found');
      const status = await startTcpBridge(profile);
      return sendJson(res, 200, status);
    }

    if (url.pathname === '/api/db/tcp-stop' && req.method === 'POST') {
      const body = await readBody(req);
      const stopped = await stopTcpBridge(body.connectionId);
      return sendJson(res, 200, { ok: stopped });
    }

    if (url.pathname === '/api/db/test' && req.method === 'POST') {
      const body = await readBody(req);
      const resObj = await testByProfile(body.profile);
      return sendJson(res, 200, resObj);
    }

    if (url.pathname === '/api/db/introspect' && req.method === 'POST') {
      const body = await readBody(req);
      const profile = body.profile || getProfileFromStore(body.connectionId);
      if (!profile) throw new Error('Connection profile not found');
      const meta = await introspectByProfile(profile, body.targetDb);
      return sendJson(res, 200, meta);
    }

    if (url.pathname === '/api/db/execute' && req.method === 'POST') {
      const body = await readBody(req);
      const profile = body.profile || getProfileFromStore(body.connectionId);
      if (!profile) throw new Error('Connection profile not found');
      const result = await executeByProfile(profile, body.sql, body.targetSchema);
      return sendJson(res, 200, result);
    }

    if (url.pathname === '/api/db/cleanup' && req.method === 'POST') {
      const body = await readBody(req);
      await disconnectById(body.connectionId).catch(() => {});
      deleteEmbeddedFiles(body.connectionId);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/mongo/list-docs' && req.method === 'POST') {
      const body = await readBody(req);
      const profile = getProfileFromStore(body.connectionId);
      const docs =
        profile?.engine === 'embedded_document'
          ? listEmbeddedDocs(body.connectionId, body.collection)
          : await mongoListDocs(body.connectionId, body.database, body.collection);
      return sendJson(res, 200, docs);
    }

    if (url.pathname === '/api/mongo/upsert-doc' && req.method === 'POST') {
      const body = await readBody(req);
      const profile = getProfileFromStore(body.connectionId);
      if (profile?.engine === 'embedded_document') {
        upsertEmbeddedDoc(body.connectionId, body.collection, body.doc);
      } else {
        await mongoUpsertDoc(body.connectionId, body.database, body.collection, body.doc);
      }
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/mongo/delete-doc' && req.method === 'POST') {
      const body = await readBody(req);
      const profile = getProfileFromStore(body.connectionId);
      if (profile?.engine === 'embedded_document') {
        deleteEmbeddedDoc(body.connectionId, body.collection, body.id);
      } else {
        await mongoDeleteDoc(body.connectionId, body.database, body.collection, body.id);
      }
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/kv/list' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, listEmbeddedKvEntries(body.connectionId));
    }

    if (url.pathname === '/api/kv/upsert' && req.method === 'POST') {
      const body = await readBody(req);
      upsertEmbeddedKvEntry(body.connectionId, body.entry);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/kv/delete' && req.method === 'POST') {
      const body = await readBody(req);
      deleteEmbeddedKvEntry(body.connectionId, body.key);
      return sendJson(res, 200, { ok: true });
    }

    // Serve built static frontend if --serve-dist
    if (SERVE_DIST && fs.existsSync(DIST_DIR)) {
      let filePath = path.join(DIST_DIR, url.pathname === '/' ? 'index.html' : url.pathname);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html');
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendJson(res, 404, { error: `Unknown endpoint: ${url.pathname}` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[Engine Error] ${url.pathname}: ${msg}`);
    sendJson(res, 500, { error: msg });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[OmniWorkbench Engine] Listening on http://127.0.0.1:${PORT}`);
  console.log(`[OmniWorkbench Storage] Data directory: ${EMBEDDED_DB_DIR}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await stopAllTcpBridges().catch(() => {});
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500);
  });
}
