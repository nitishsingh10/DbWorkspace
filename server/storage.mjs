import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from 'node:child_process';

export function resolveDataDir() {
  if (process.env.OMNI_DATA_DIR) {
    return path.resolve(process.env.OMNI_DATA_DIR);
  }
  const home = os.homedir();
  const appId = 'com.nitishsingh.dbworkspace';
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', appId);
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), appId);
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), appId);
}

export const DATA_DIR = resolveDataDir();
export const EMBEDDED_DB_DIR = path.join(DATA_DIR, 'embedded_dbs');

export function ensureStorageDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(EMBEDDED_DB_DIR, { recursive: true });
}

function sanitizeStoreName(name) {
  if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) {
    throw new Error(`Invalid store name: ${name}`);
  }
  return name;
}

export function resolveStorePath(name) {
  const safe = sanitizeStoreName(name);
  if (safe.startsWith('docdb_') || safe.startsWith('kvdb_')) {
    return path.join(EMBEDDED_DB_DIR, `${safe}.json`);
  }
  return path.join(DATA_DIR, `${safe}.json`);
}

export function readJsonStore(name, fallback = null) {
  ensureStorageDirs();
  const filePath = resolveStorePath(name);
  if (!fs.existsSync(filePath)) return fallback;
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

export function writeJsonStore(name, data) {
  ensureStorageDirs();
  const filePath = resolveStorePath(name);
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function deleteEmbeddedFiles(connectionId) {
  ensureStorageDirs();
  const safeId = connectionId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  const targets = [
    path.join(EMBEDDED_DB_DIR, `${safeId}.sqlite`),
    path.join(EMBEDDED_DB_DIR, `${safeId}.sqlite-wal`),
    path.join(EMBEDDED_DB_DIR, `${safeId}.sqlite-shm`),
    path.join(EMBEDDED_DB_DIR, `${safeId}.mysql.gz`),
    path.join(EMBEDDED_DB_DIR, `${safeId}.mysql-state.json`),
    path.join(EMBEDDED_DB_DIR, `${safeId}.duckdb`),
    path.join(EMBEDDED_DB_DIR, `${safeId}.duckdb.wal`),
    path.join(EMBEDDED_DB_DIR, `docdb_${safeId}.json`),
    path.join(EMBEDDED_DB_DIR, `kvdb_${safeId}.json`),
    path.join(EMBEDDED_DB_DIR, `${safeId}.auth.json`),
    path.join(EMBEDDED_DB_DIR, `pg_${safeId}`),
  ];
  for (const t of targets) {
    if (fs.existsSync(t)) {
      fs.rmSync(t, { recursive: true, force: true });
    }
  }
}

export function revealInFileManager(targetPath) {
  const p = targetPath || EMBEDDED_DB_DIR;
  if (process.platform === 'darwin') {
    exec(`open "${p.replace(/"/g, '\\"')}"`);
  } else if (process.platform === 'win32') {
    exec(`explorer "${p.replace(/"/g, '\\"')}"`);
  } else {
    exec(`xdg-open "${p.replace(/"/g, '\\"')}"`);
  }
}
