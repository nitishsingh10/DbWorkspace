import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { MongoClient } from 'mongodb';
import Redis from 'ioredis';
import { INSTANCES_DIR, ensureStorageDirs, readJsonStore, writeJsonStore } from './storage.mjs';
import { resolveRuntimeBinary } from './runtimeManager.mjs';

const execFileAsync = promisify(execFile);

const STORE_NAME = 'instances';
const DEFAULT_PORTS = { mysql: 3306, postgres: 5432, mongo: 27017, redis: 6379 };

// pid -> { child, id, engine, port }
const liveChildren = new Map();

function loadInstancesRaw() {
  const list = readJsonStore(STORE_NAME, []);
  return Array.isArray(list) ? list : [];
}

function saveInstancesRaw(list) {
  writeJsonStore(STORE_NAME, list);
}

function escapeSqlStr(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapePgIdent(s) {
  return `"${String(s).replace(/"/g, '""')}"`;
}

function escapePgLiteral(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

export function isPidAlive(pid) {
  if (!pid || !Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function isPortFreeOnHost(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen({ host, port }, () => {
      srv.close(() => resolve(true));
    });
  });
}

function canConnectTcp(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => finish(true));
    sock.on('timeout', () => finish(false));
    sock.on('error', () => finish(false));
  });
}

async function allocatePort(engine, requestedPort, excludeId) {
  const existingPorts = new Set(
    loadInstancesRaw()
      .filter((i) => i.id !== excludeId)
      .map((i) => Number(i.port))
  );
  const start = Number(requestedPort) || DEFAULT_PORTS[engine] || 3306;
  if (requestedPort) {
    const free = await isPortFreeOnHost(start);
    if (!free && !existingPorts.has(start)) {
      throw new Error(`Port ${start} is already in use by another application on this machine.`);
    }
    return start;
  }
  for (let p = start; p < start + 50; p++) {
    if (existingPorts.has(p)) continue;
    if (await isPortFreeOnHost(p)) return p;
  }
  throw new Error(`No free ports available starting at ${start}`);
}

export function buildInstanceUrl(inst) {
  const user = inst.username || '';
  const pass = inst.password || '';
  const encU = encodeURIComponent(user);
  const encP = encodeURIComponent(pass);
  const db = encodeURIComponent(inst.database || (inst.engine === 'postgres' ? 'postgres' : 'local_db'));
  const port = Number(inst.port) || DEFAULT_PORTS[inst.engine];

  switch (inst.engine) {
    case 'mysql': {
      const auth = user ? `${encU}${pass ? `:${encP}` : ''}@` : `root${pass ? `:${encP}` : ''}@`;
      return `mysql://${auth}127.0.0.1:${port}/${db}`;
    }
    case 'postgres': {
      const u = encU || 'postgres';
      const auth = `${u}${pass ? `:${encP}` : ''}@`;
      return `postgres://${auth}127.0.0.1:${port}/${db}`;
    }
    case 'mongo': {
      const auth = user && pass ? `${encU}:${encP}@` : '';
      const suffix = user && pass ? '?authSource=admin' : '';
      return `mongodb://${auth}127.0.0.1:${port}/${db}${suffix}`;
    }
    case 'redis': {
      const auth =
        user && user !== 'default'
          ? `${encU}:${encP}@`
          : pass
            ? `:${encP}@`
            : '';
      return `redis://${auth}127.0.0.1:${port}/0`;
    }
    default:
      return '';
  }
}

function readLogTail(logFile, lines = 30) {
  try {
    if (!logFile || !fs.existsSync(logFile)) return '';
    const txt = fs.readFileSync(logFile, 'utf8');
    return txt.split('\n').slice(-lines).join('\n').trim();
  } catch {
    return '';
  }
}

function enrichInstanceView(inst) {
  const runtime = resolveRuntimeBinary(inst.engine, inst.runtimeSource || 'auto');
  const child = liveChildren.get(inst.id);
  const alive = Boolean(child && child.exitCode === null) || isPidAlive(inst.pid);
  const pid = child?.pid || (alive ? inst.pid : null);
  return {
    ...inst,
    status: alive ? 'running' : 'stopped',
    pid,
    runtimeInstalled: Boolean(runtime),
    runtimeBinPath: runtime?.binPath || null,
    url: buildInstanceUrl(inst),
  };
}

export async function listInstances() {
  ensureStorageDirs();
  const list = loadInstancesRaw();
  let changed = false;
  const out = [];
  for (const inst of list) {
    const view = enrichInstanceView(inst);
    if (view.status !== inst.status || view.pid !== inst.pid) {
      inst.status = view.status;
      inst.pid = view.pid;
      changed = true;
    }
    out.push(view);
  }
  if (changed) saveInstancesRaw(list);
  return out;
}

export function getInstanceById(id) {
  const list = loadInstancesRaw();
  const inst = list.find((i) => i.id === id);
  return inst ? enrichInstanceView(inst) : null;
}

export async function createInstance(input) {
  ensureStorageDirs();
  const engine = input.engine || 'mysql';
  if (!DEFAULT_PORTS[engine]) throw new Error(`Unsupported local server engine: ${engine}`);

  const id = input.id || `srv_${engine}_${crypto.randomUUID().slice(0, 8)}`;
  const port = await allocatePort(engine, input.port, id);
  const defaultUser =
    engine === 'mysql' ? 'root' : engine === 'postgres' ? 'postgres' : engine === 'redis' ? 'default' : '';
  const defaultDb =
    engine === 'postgres' ? 'postgres' : engine === 'redis' ? '0' : 'local_db';

  const dataDir = path.join(INSTANCES_DIR, id, 'data');
  const logFile = path.join(INSTANCES_DIR, id, 'server.log');
  fs.mkdirSync(dataDir, { recursive: true });

  const inst = {
    id,
    name: (input.name || `${engine.toUpperCase()} Local`).trim(),
    engine,
    port,
    database: (input.database || defaultDb).trim(),
    username: input.username !== undefined ? String(input.username).trim() : defaultUser,
    password: input.password !== undefined ? String(input.password) : '',
    runtimeSource: input.runtimeSource || 'auto',
    dataDir,
    logFile,
    pid: null,
    status: 'stopped',
    provisioned: false,
    lastError: null,
    createdAt: new Date().toISOString(),
  };

  const list = loadInstancesRaw();
  list.unshift(inst);
  saveInstancesRaw(list);
  return enrichInstanceView(inst);
}

async function waitForPortReady(host, port, child, logFile, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      const tail = readLogTail(logFile, 20);
      throw new Error(
        `Database server exited immediately (code ${child.exitCode}).${tail ? `\n${tail}` : ''}`
      );
    }
    if (await canConnectTcp(host, port, 300)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const tail = readLogTail(logFile, 20);
  throw new Error(`Timed out waiting for database on 127.0.0.1:${port}.${tail ? `\n${tail}` : ''}`);
}

function buildSpawnEnv(runtime) {
  const libDir = path.join(runtime.rootDir, 'lib');
  const env = { ...process.env };
  if (fs.existsSync(libDir)) {
    if (process.platform === 'darwin') {
      env.DYLD_LIBRARY_PATH = env.DYLD_LIBRARY_PATH ? `${libDir}:${env.DYLD_LIBRARY_PATH}` : libDir;
    } else if (process.platform === 'linux') {
      env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH ? `${libDir}:${env.LD_LIBRARY_PATH}` : libDir;
    }
  }
  return env;
}

function spawnBackgroundProcess(binPath, args, env, logFile, cwd) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const logFd = fs.openSync(logFile, 'a');
  try {
    const child = spawn(binPath, args, {
      cwd: cwd || path.dirname(logFile),
      env,
      stdio: ['ignore', logFd, logFd],
      windowsHide: true,
    });
    fs.closeSync(logFd);
    return child;
  } catch (err) {
    fs.closeSync(logFd);
    throw err;
  }
}

async function provisionMysqlServer(inst) {
  const maxAttempts = 12;
  let lastErr = null;
  let conn = null;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      conn = await mysql.createConnection({
        host: '127.0.0.1',
        port: inst.port,
        user: 'root',
        password: '',
        connectTimeout: 4000,
      });
      break;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  if (!conn) {
    throw lastErr || new Error('Could not connect to initialized MySQL server for first-time setup');
  }

  try {
    const dbName = inst.database || 'local_db';
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName.replace(/`/g, '``')}\``);

    const user = (inst.username || 'root').trim() || 'root';
    const pass = inst.password || '';
    const escapedPass = escapeSqlStr(pass);

    if (user === 'root') {
      await conn.query(`ALTER USER 'root'@'localhost' IDENTIFIED BY '${escapedPass}'`);
      await conn.query(
        `CREATE USER IF NOT EXISTS 'root'@'127.0.0.1' IDENTIFIED BY '${escapedPass}'`
      );
      await conn.query(
        `ALTER USER 'root'@'127.0.0.1' IDENTIFIED BY '${escapedPass}'`
      );
      await conn.query(`GRANT ALL PRIVILEGES ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION`);
    } else {
      const escapedUser = escapeSqlStr(user);
      await conn.query(
        `CREATE USER IF NOT EXISTS '${escapedUser}'@'127.0.0.1' IDENTIFIED BY '${escapedPass}'`
      );
      await conn.query(
        `ALTER USER '${escapedUser}'@'127.0.0.1' IDENTIFIED BY '${escapedPass}'`
      );
      await conn.query(
        `GRANT ALL PRIVILEGES ON *.* TO '${escapedUser}'@'127.0.0.1' WITH GRANT OPTION`
      );
      await conn.query(
        `CREATE USER IF NOT EXISTS '${escapedUser}'@'localhost' IDENTIFIED BY '${escapedPass}'`
      );
      await conn.query(
        `ALTER USER '${escapedUser}'@'localhost' IDENTIFIED BY '${escapedPass}'`
      );
      await conn.query(
        `GRANT ALL PRIVILEGES ON *.* TO '${escapedUser}'@'localhost' WITH GRANT OPTION`
      );
      if (pass) {
        await conn.query(`ALTER USER 'root'@'localhost' IDENTIFIED BY '${escapedPass}'`).catch(() => {});
      }
    }
    await conn.query('FLUSH PRIVILEGES');
  } finally {
    await conn.end();
  }
}

async function provisionPostgresServer(inst) {
  const user = (inst.username || 'postgres').trim() || 'postgres';
  const pass = inst.password || '';
  const dbName = (inst.database || 'postgres').trim() || 'postgres';

  let client = null;
  let lastErr = null;
  for (let i = 0; i < 12; i++) {
    try {
      client = new pg.Client({
        host: '127.0.0.1',
        port: inst.port,
        user,
        password: '',
        database: 'postgres',
        connectionTimeoutMillis: 3000,
      });
      await client.connect();
      break;
    } catch (err) {
      lastErr = err;
      await client?.end().catch(() => {});
      client = null;
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  if (!client) throw lastErr || new Error('Could not connect to PostgreSQL during provisioning');

  try {
    if (dbName !== 'postgres') {
      const exists = await client.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [dbName]);
      if (exists.rowCount === 0) {
        await client.query(`CREATE DATABASE ${escapePgIdent(dbName)}`);
      }
    }
    if (pass) {
      await client.query(`ALTER USER ${escapePgIdent(user)} WITH PASSWORD ${escapePgLiteral(pass)}`);
      const hbaPath = path.join(inst.dataDir, 'pg_hba.conf');
      if (fs.existsSync(hbaPath)) {
        const hba = fs.readFileSync(hbaPath, 'utf8');
        fs.writeFileSync(
          hbaPath,
          hba.replace(/\btrust\b/g, 'scram-sha-256'),
          'utf8'
        );
      }
      if (isPidAlive(inst.pid) && process.platform !== 'win32') {
        try {
          process.kill(inst.pid, 'SIGHUP');
        } catch {
          // ignore
        }
      }
    }
  } finally {
    await client.end().catch(() => {});
  }
}

async function provisionMongoAuth(inst) {
  const client = new MongoClient(`mongodb://127.0.0.1:${inst.port}/admin`, {
    serverSelectionTimeoutMS: 5000,
  });
  await client.connect();
  try {
    await client.db('admin').command({
      createUser: inst.username,
      pwd: inst.password,
      roles: [{ role: 'root', db: 'admin' }],
    });
  } finally {
    await client.close();
  }
}

export async function startInstance(id) {
  const list = loadInstancesRaw();
  const inst = list.find((i) => i.id === id);
  if (!inst) throw new Error(`Instance ${id} not found`);

  const curView = enrichInstanceView(inst);
  if (curView.status === 'running') {
    if (await canConnectTcp('127.0.0.1', inst.port, 400)) {
      return curView;
    }
  }

  const runtime = resolveRuntimeBinary(inst.engine, inst.runtimeSource || 'auto');
  if (!runtime) {
    throw new Error(
      `${inst.engine.toUpperCase()} runtime is not installed yet. Download it from the Local Engines panel first.`
    );
  }

  if (!(await isPortFreeOnHost(inst.port))) {
    throw new Error(`Port ${inst.port} is already busy on 127.0.0.1. Change port or stop the conflicting process.`);
  }

  fs.mkdirSync(inst.dataDir, { recursive: true });
  const env = buildSpawnEnv(runtime);
  const shortId = inst.id.slice(-10).replace(/[^a-zA-Z0-9]/g, '');

  if (inst.engine === 'mysql') {
    const initialized =
      fs.existsSync(path.join(inst.dataDir, 'mysql')) ||
      fs.existsSync(path.join(inst.dataDir, 'ibdata1'));

    if (!initialized) {
      const initRes = await execFileAsync(
        runtime.binPath,
        [
          '--no-defaults',
          `--basedir=${runtime.rootDir}`,
          `--datadir=${inst.dataDir}`,
          '--initialize-insecure',
        ],
        { env, timeout: 60000 }
      ).catch((err) => {
        throw new Error(`MySQL initialize failed: ${err.stderr || err.message}`);
      });
      if (initRes?.stderr) {
        fs.appendFileSync(inst.logFile, initRes.stderr);
      }
      inst.provisioned = false;
    }

    const pidFile = path.join(path.dirname(inst.dataDir), 'mysql.pid');
    const sockFile = path.join(os.tmpdir(), `dbw_mysql_${shortId}.sock`);
    const args = [
      '--no-defaults',
      `--basedir=${runtime.rootDir}`,
      `--datadir=${inst.dataDir}`,
      `--port=${inst.port}`,
      '--bind-address=127.0.0.1',
      '--mysqlx=0',
      `--pid-file=${pidFile}`,
      `--log-error=${inst.logFile}`,
    ];
    if (process.platform !== 'win32') args.push(`--socket=${sockFile}`);

    const child = spawnBackgroundProcess(runtime.binPath, args, env, inst.logFile);
    liveChildren.set(inst.id, child);
    child.on('exit', () => {
      if (liveChildren.get(inst.id) === child) liveChildren.delete(inst.id);
    });

    await waitForPortReady('127.0.0.1', inst.port, child, inst.logFile, 25000);
    if (!inst.provisioned) {
      await provisionMysqlServer(inst);
      inst.provisioned = true;
    }
    inst.pid = child.pid;
    inst.status = 'running';
    inst.lastError = null;
    saveInstancesRaw(list);
    return enrichInstanceView(inst);
  }

  if (inst.engine === 'postgres') {
    const pgInitialized = fs.existsSync(path.join(inst.dataDir, 'PG_VERSION'));
    const initUser = (inst.username || 'postgres').trim() || 'postgres';
    const binDir = path.dirname(runtime.binPath);
    const initdbBin = path.join(binDir, process.platform === 'win32' ? 'initdb.exe' : 'initdb');

    if (!pgInitialized) {
      await execFileAsync(
        initdbBin,
        ['-D', inst.dataDir, '-U', initUser, '--auth=trust', '--encoding=UTF8', '--no-locale'],
        { env, timeout: 60000 }
      ).catch((err) => {
        throw new Error(`PostgreSQL initdb failed: ${err.stderr || err.message}`);
      });
      inst.provisioned = false;
    }

    const sockDir = path.join(os.tmpdir(), `dbw_pg_${shortId}`);
    fs.mkdirSync(sockDir, { recursive: true });
    const args = ['-D', inst.dataDir, '-p', String(inst.port), '-h', '127.0.0.1'];
    if (process.platform !== 'win32') args.push('-k', sockDir);

    const child = spawnBackgroundProcess(runtime.binPath, args, env, inst.logFile);
    liveChildren.set(inst.id, child);
    child.on('exit', () => {
      if (liveChildren.get(inst.id) === child) liveChildren.delete(inst.id);
    });

    inst.pid = child.pid;
    await waitForPortReady('127.0.0.1', inst.port, child, inst.logFile, 20000);
    if (!inst.provisioned) {
      await provisionPostgresServer(inst);
      inst.provisioned = true;
    }
    inst.status = 'running';
    inst.lastError = null;
    saveInstancesRaw(list);
    return enrichInstanceView(inst);
  }

  if (inst.engine === 'mongo') {
    const dbPath = path.join(inst.dataDir, 'db');
    fs.mkdirSync(dbPath, { recursive: true });
    const wantAuth = Boolean(inst.username?.trim() && inst.password);

    const launchMongo = async (withAuth) => {
      const args = [
        '--dbpath',
        dbPath,
        '--port',
        String(inst.port),
        '--bind_ip',
        '127.0.0.1',
        '--logpath',
        inst.logFile,
        '--logappend',
      ];
      if (withAuth) args.push('--auth');
      const child = spawnBackgroundProcess(runtime.binPath, args, env, inst.logFile);
      liveChildren.set(inst.id, child);
      child.on('exit', () => {
        if (liveChildren.get(inst.id) === child) liveChildren.delete(inst.id);
      });
      await waitForPortReady('127.0.0.1', inst.port, child, inst.logFile, 25000);
      return child;
    };

    if (wantAuth && !inst.provisioned) {
      const tempChild = await launchMongo(false);
      inst.pid = tempChild.pid;
      await provisionMongoAuth(inst);
      inst.provisioned = true;
      await stopProcessGracefully(inst.pid, tempChild);
      liveChildren.delete(inst.id);
    }

    const child = await launchMongo(wantAuth);
    inst.pid = child.pid;
    inst.provisioned = true;
    inst.status = 'running';
    inst.lastError = null;
    saveInstancesRaw(list);
    return enrichInstanceView(inst);
  }

  if (inst.engine === 'redis') {
    const args = [
      '--port',
      String(inst.port),
      '--bind',
      '127.0.0.1',
      '--dir',
      inst.dataDir,
      '--appendonly',
      'yes',
    ];
    if (inst.password) {
      args.push('--requirepass', inst.password);
    }
    const child = spawnBackgroundProcess(runtime.binPath, args, env, inst.logFile);
    liveChildren.set(inst.id, child);
    child.on('exit', () => {
      if (liveChildren.get(inst.id) === child) liveChildren.delete(inst.id);
    });
    await waitForPortReady('127.0.0.1', inst.port, child, inst.logFile, 12000);
    // Quick ping verification
    const client = new Redis({
      host: '127.0.0.1',
      port: inst.port,
      password: inst.password || undefined,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    try {
      await client.ping();
    } finally {
      client.disconnect();
    }
    inst.pid = child.pid;
    inst.provisioned = true;
    inst.status = 'running';
    inst.lastError = null;
    saveInstancesRaw(list);
    return enrichInstanceView(inst);
  }

  throw new Error(`Unsupported engine: ${inst.engine}`);
}

async function stopProcessGracefully(pid, child) {
  if (!pid && !child) return;
  const targetPid = child?.pid || pid;
  if (!isPidAlive(targetPid)) return;

  if (process.platform === 'win32') {
    await execFileAsync('taskkill', ['/PID', String(targetPid), '/T', '/F']).catch(() => {});
    return;
  }

  try {
    process.kill(targetPid, 'SIGTERM');
  } catch {
    return;
  }

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (!isPidAlive(targetPid)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  try {
    process.kill(targetPid, 'SIGKILL');
  } catch {
    // ignore
  }
}

export async function stopInstance(id) {
  const list = loadInstancesRaw();
  const inst = list.find((i) => i.id === id);
  if (!inst) throw new Error(`Instance ${id} not found`);

  const child = liveChildren.get(id);
  await stopProcessGracefully(inst.pid, child);
  liveChildren.delete(id);

  inst.pid = null;
  inst.status = 'stopped';
  saveInstancesRaw(list);
  return enrichInstanceView(inst);
}

export async function restartInstance(id) {
  await stopInstance(id);
  return startInstance(id);
}

export async function updateInstanceConfig(id, patch) {
  const list = loadInstancesRaw();
  const inst = list.find((i) => i.id === id);
  if (!inst) throw new Error(`Instance ${id} not found`);

  const wasRunning = enrichInstanceView(inst).status === 'running';
  const oldUser = inst.username || '';
  const oldPass = inst.password || '';
  const oldPort = inst.port;

  const newUser = patch.username !== undefined ? String(patch.username).trim() : oldUser;
  const newPass = patch.password !== undefined ? String(patch.password) : oldPass;
  const newDb = patch.database !== undefined ? String(patch.database).trim() || inst.database : inst.database;
  const newName = patch.name !== undefined ? String(patch.name).trim() || inst.name : inst.name;
  let newPort = patch.port !== undefined ? Number(patch.port) : oldPort;
  if (!Number.isFinite(newPort) || newPort <= 0) newPort = oldPort;

  const credsChanged = newUser !== oldUser || newPass !== oldPass || newDb !== inst.database;
  const portChanged = newPort !== oldPort;

  if (credsChanged && wasRunning && inst.engine === 'mysql') {
    const conn = await mysql.createConnection({
      host: '127.0.0.1',
      port: oldPort,
      user: oldUser || 'root',
      password: oldPass || '',
      allowPublicKeyRetrieval: true,
    });
    try {
      await conn.query(`CREATE DATABASE IF NOT EXISTS \`${newDb.replace(/`/g, '``')}\``);
      const u = newUser || 'root';
      const eu = escapeSqlStr(u);
      const ep = escapeSqlStr(newPass);
      await conn.query(`CREATE USER IF NOT EXISTS '${eu}'@'127.0.0.1' IDENTIFIED BY '${ep}'`);
      await conn.query(`ALTER USER '${eu}'@'127.0.0.1' IDENTIFIED BY '${ep}'`);
      await conn.query(`GRANT ALL PRIVILEGES ON *.* TO '${eu}'@'127.0.0.1' WITH GRANT OPTION`);
      await conn.query(`CREATE USER IF NOT EXISTS '${eu}'@'localhost' IDENTIFIED BY '${ep}'`);
      await conn.query(`ALTER USER '${eu}'@'localhost' IDENTIFIED BY '${ep}'`);
      await conn.query(`GRANT ALL PRIVILEGES ON *.* TO '${eu}'@'localhost' WITH GRANT OPTION`);
      await conn.query('FLUSH PRIVILEGES');
    } finally {
      await conn.end();
    }
  } else if (credsChanged && wasRunning && inst.engine === 'postgres') {
    const client = new pg.Client({
      host: '127.0.0.1',
      port: oldPort,
      user: oldUser || 'postgres',
      password: oldPass || '',
      database: 'postgres',
    });
    await client.connect();
    try {
      if (newDb !== 'postgres') {
        const exists = await client.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [newDb]);
        if (exists.rowCount === 0) await client.query(`CREATE DATABASE ${escapePgIdent(newDb)}`);
      }
      if (newUser && newUser !== oldUser) {
        await client
          .query(`CREATE USER ${escapePgIdent(newUser)} WITH SUPERUSER PASSWORD ${escapePgLiteral(newPass)}`)
          .catch(async () => {
            await client.query(`ALTER USER ${escapePgIdent(newUser)} WITH PASSWORD ${escapePgLiteral(newPass)}`);
          });
      } else if (newPass !== oldPass) {
        await client.query(
          `ALTER USER ${escapePgIdent(newUser || 'postgres')} WITH PASSWORD ${escapePgLiteral(newPass)}`
        );
      }
    } finally {
      await client.end().catch(() => {});
    }
  }

  inst.name = newName;
  inst.username = newUser;
  inst.password = newPass;
  inst.database = newDb;
  inst.port = newPort;
  saveInstancesRaw(list);

  if (wasRunning && (portChanged || inst.engine === 'redis' || inst.engine === 'mongo')) {
    return restartInstance(id);
  }
  return enrichInstanceView(inst);
}

export async function deleteInstance(id, removeData = true) {
  const list = loadInstancesRaw();
  const inst = list.find((i) => i.id === id);
  if (!inst) return;
  await stopInstance(id).catch(() => {});
  const next = list.filter((i) => i.id !== id);
  saveInstancesRaw(next);
  if (removeData) {
    const folder = path.join(INSTANCES_DIR, id);
    if (fs.existsSync(folder)) {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }
}

export function getInstanceLogs(id) {
  const inst = loadInstancesRaw().find((i) => i.id === id);
  if (!inst) return '';
  return readLogTail(inst.logFile, 120);
}

export async function stopAllManagedInstances() {
  const list = loadInstancesRaw();
  for (const inst of list) {
    const child = liveChildren.get(inst.id);
    if (child || isPidAlive(inst.pid)) {
      await stopProcessGracefully(inst.pid, child).catch(() => {});
      inst.pid = null;
      inst.status = 'stopped';
    }
  }
  liveChildren.clear();
  saveInstancesRaw(list);
}
