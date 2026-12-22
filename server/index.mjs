import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DATA_DIR,
  INSTANCES_DIR,
  RUNTIMES_DIR,
  SQLITE_DB_DIR,
  deleteSqliteFile,
  ensureStorageDirs,
  readJsonStore,
  revealInFileManager,
  writeJsonStore,
} from './storage.mjs';
import { discoverLocalDatabases } from './discover.mjs';
import {
  downloadAndInstallRuntime,
  listRuntimesStatus,
  removePortableRuntime,
} from './runtimeManager.mjs';
import {
  createInstance,
  deleteInstance,
  getInstanceById,
  getInstanceLogs,
  listInstances,
  restartInstance,
  startInstance,
  stopAllManagedInstances,
  stopInstance,
  updateInstanceConfig,
} from './localInstances.mjs';
import {
  closeSqlite,
  executeSqlite,
  introspectSqlite,
} from './engines/sqliteDriver.mjs';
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
};

const activeProfiles = new Map();

function normalizeEngine(engine) {
  switch (engine) {
    case 'embedded_mysql':
      return 'mysql';
    case 'embedded_postgres':
      return 'postgres';
    case 'embedded_document':
      return 'mongo';
    case 'embedded_kv':
      return 'redis';
    case 'embedded_sqlite':
      return 'sqlite';
    default:
      return engine;
  }
}

async function resolveEffectiveProfile(rawProfile, autoStartManaged = false) {
  const engine = normalizeEngine(rawProfile.engine);
  let profile = { ...rawProfile, engine };

  if (profile.managedInstanceId) {
    let inst = getInstanceById(profile.managedInstanceId);
    if (!inst) {
      throw new Error('Linked local database server instance no longer exists.');
    }
    if (autoStartManaged && inst.status !== 'running') {
      inst = await startInstance(inst.id);
    }
    profile = {
      ...profile,
      host: '127.0.0.1',
      port: inst.port,
      database: profile.database || inst.database,
      username: profile.username !== undefined ? profile.username : inst.username,
      password: profile.password !== undefined ? profile.password : inst.password,
      uri: inst.url,
    };
  }
  return profile;
}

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

async function connectByProfile(rawProfile) {
  const profile = await resolveEffectiveProfile(rawProfile, true);
  console.log(`[Engine] Connecting "${profile.name}" (${profile.engine})...`);
  let meta;
  if (profile.engine === 'sqlite') {
    meta = await introspectSqlite(profile);
  } else {
    meta = await connectExternal(profile);
  }
  activeProfiles.set(profile.id, profile);
  return meta;
}

async function disconnectById(connectionId) {
  const p = activeProfiles.get(connectionId);
  activeProfiles.delete(connectionId);
  if (!p) return;
  if (p.engine === 'sqlite') {
    return closeSqlite(connectionId);
  }
  return disconnectExternal(connectionId);
}

async function introspectByProfile(rawProfile, targetDb) {
  const profile = await resolveEffectiveProfile(rawProfile, false);
  if (profile.engine === 'sqlite') {
    return introspectSqlite(profile);
  }
  return introspectExternal(profile, targetDb);
}

async function executeByProfile(rawProfile, sql, targetSchema) {
  const profile = await resolveEffectiveProfile(rawProfile, false);
  if (profile.engine === 'sqlite') {
    return executeSqlite(profile, sql);
  }
  return executeExternal(profile, sql, targetSchema);
}

async function testByProfile(rawProfile) {
  const start = performance.now();
  const profile = await resolveEffectiveProfile(rawProfile, false);
  if (profile.engine === 'sqlite') {
    try {
      const meta = await introspectSqlite(profile);
      return {
        ok: true,
        message: `Connected: SQLite ${meta.serverVersion}`,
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
        runtimesDir: RUNTIMES_DIR,
        instancesDir: INSTANCES_DIR,
        activeConnectionIds: Array.from(activeProfiles.keys()),
      });
    }

    if (url.pathname === '/api/discover') {
      const managed = await listInstances();
      const result = await discoverLocalDatabases(activeProfiles, managed);
      return sendJson(res, 200, result);
    }

    if (url.pathname === '/api/storage-info') {
      return sendJson(res, 200, {
        appDataDir: DATA_DIR,
        runtimesDir: RUNTIMES_DIR,
        instancesDir: INSTANCES_DIR,
        sqliteDir: SQLITE_DB_DIR,
        embeddedDbDir: INSTANCES_DIR,
      });
    }

    if (url.pathname === '/api/reveal-path' && req.method === 'POST') {
      const body = await readBody(req);
      revealInFileManager(body.path);
      return sendJson(res, 200, { ok: true });
    }

    // ---- Runtimes (Download / Remove real DB server packages) ----
    if (url.pathname === '/api/runtimes' && req.method === 'GET') {
      return sendJson(res, 200, { runtimes: listRuntimesStatus() });
    }

    if (url.pathname === '/api/runtimes/download' && req.method === 'POST') {
      const body = await readBody(req);
      const downloadState = await downloadAndInstallRuntime(body.engine);
      return sendJson(res, 200, { downloadState, runtimes: listRuntimesStatus() });
    }

    if (url.pathname === '/api/runtimes/remove' && req.method === 'POST') {
      const body = await readBody(req);
      removePortableRuntime(body.engine);
      return sendJson(res, 200, { runtimes: listRuntimesStatus() });
    }

    // ---- Managed Local OS Database Instances ----
    if (url.pathname === '/api/instances' && req.method === 'GET') {
      const instances = await listInstances();
      return sendJson(res, 200, { instances });
    }

    if (url.pathname === '/api/instances/create' && req.method === 'POST') {
      const body = await readBody(req);
      let inst = await createInstance(body);
      if (body.startNow !== false) {
        inst = await startInstance(inst.id);
      }
      return sendJson(res, 200, { instance: inst });
    }

    if (url.pathname === '/api/instances/start' && req.method === 'POST') {
      const body = await readBody(req);
      const instance = await startInstance(body.id);
      return sendJson(res, 200, { instance });
    }

    if (url.pathname === '/api/instances/stop' && req.method === 'POST') {
      const body = await readBody(req);
      const instance = await stopInstance(body.id);
      return sendJson(res, 200, { instance });
    }

    if (url.pathname === '/api/instances/restart' && req.method === 'POST') {
      const body = await readBody(req);
      const instance = await restartInstance(body.id);
      return sendJson(res, 200, { instance });
    }

    if (url.pathname === '/api/instances/update' && req.method === 'POST') {
      const body = await readBody(req);
      const instance = await updateInstanceConfig(body.id, body.patch || body);
      return sendJson(res, 200, { instance });
    }

    if (url.pathname === '/api/instances/delete' && req.method === 'POST') {
      const body = await readBody(req);
      await deleteInstance(body.id, body.removeData !== false);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/instances/logs' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, { logs: getInstanceLogs(body.id) });
    }

    // ---- JSON Store ----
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

    // ---- Database Connection / Introspection / Execution ----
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
      deleteSqliteFile(body.connectionId);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/mongo/list-docs' && req.method === 'POST') {
      const body = await readBody(req);
      const docs = await mongoListDocs(body.connectionId, body.database, body.collection);
      return sendJson(res, 200, docs);
    }

    if (url.pathname === '/api/mongo/upsert-doc' && req.method === 'POST') {
      const body = await readBody(req);
      await mongoUpsertDoc(body.connectionId, body.database, body.collection, body.doc);
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/mongo/delete-doc' && req.method === 'POST') {
      const body = await readBody(req);
      await mongoDeleteDoc(body.connectionId, body.database, body.collection, body.id);
      return sendJson(res, 200, { ok: true });
    }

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
  console.log(`[DbWorkspace Engine] Listening on http://127.0.0.1:${PORT}`);
  console.log(`[DbWorkspace Storage] Runtimes: ${RUNTIMES_DIR} | Instances: ${INSTANCES_DIR}`);
});

let shuttingDown = false;
async function shutdownAll() {
  if (shuttingDown) return;
  shuttingDown = true;
  await stopAllManagedInstances().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    shutdownAll();
  });
}
