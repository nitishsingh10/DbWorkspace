import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { DATA_DIR, RUNTIMES_DIR, ensureStorageDirs } from './storage.mjs';

const execFileAsync = promisify(execFile);

const activeDownloads = new Map();

export const RUNTIME_ENGINES = ['mysql', 'postgres', 'mongo', 'redis'];

const ENGINE_META = {
  mysql: {
    engine: 'mysql',
    label: 'MySQL Server',
    shortLabel: 'MySQL',
    isDefault: true,
    defaultPort: 3306,
    binaryName: process.platform === 'win32' ? 'mysqld.exe' : 'mysqld',
    approxSizeMb: process.platform === 'win32' ? 344 : process.platform === 'linux' ? 987 : 174,
    sourceLabel: 'Official MySQL CDN',
  },
  postgres: {
    engine: 'postgres',
    label: 'PostgreSQL Server',
    shortLabel: 'PGSQL',
    isDefault: false,
    defaultPort: 5432,
    binaryName: process.platform === 'win32' ? 'postgres.exe' : 'postgres',
    approxSizeMb: process.platform === 'darwin' ? 90 : 48,
    sourceLabel: 'PostgreSQL Portable Binaries',
  },
  mongo: {
    engine: 'mongo',
    label: 'MongoDB Server',
    shortLabel: 'MongoDB',
    isDefault: false,
    defaultPort: 27017,
    binaryName: process.platform === 'win32' ? 'mongod.exe' : 'mongod',
    approxSizeMb: process.platform === 'win32' ? 320 : 120,
    sourceLabel: 'Official MongoDB FastDL',
  },
  redis: {
    engine: 'redis',
    label: 'Redis Server',
    shortLabel: 'Redis',
    isDefault: false,
    defaultPort: 6379,
    binaryName: process.platform === 'win32' ? 'redis-server.exe' : 'redis-server',
    approxSizeMb: process.platform === 'win32' ? 16 : process.platform === 'linux' ? 85 : 5,
    sourceLabel: 'Redis Open Source',
  },
};

function findFileRecursive(rootDir, targetFileName, maxDepth = 4) {
  if (!fs.existsSync(rootDir)) return null;
  const targetLower = targetFileName.toLowerCase();
  const queue = [{ dir: rootDir, depth: 0 }];
  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if ((ent.isFile() || ent.isSymbolicLink()) && ent.name.toLowerCase() === targetLower) {
        return full;
      }
      if (ent.isDirectory() && depth < maxDepth) {
        queue.push({ dir: full, depth: depth + 1 });
      }
    }
  }
  return null;
}

function findRuntimeRoot(extractDir, binaryName) {
  const binPath = findFileRecursive(extractDir, binaryName, 5);
  if (!binPath) return null;
  const binDir = path.dirname(binPath);
  const rootDir =
    path.basename(binDir).toLowerCase() === 'bin' ? path.dirname(binDir) : binDir;
  return { rootDir, binPath };
}

export function findSystemBinary(engine) {
  const candidatesByEngine = {
    mysql:
      process.platform === 'win32'
        ? []
        : [
            '/opt/homebrew/bin/mysqld',
            '/opt/homebrew/opt/mysql/bin/mysqld',
            '/opt/homebrew/opt/mysql@8.4/bin/mysqld',
            '/usr/local/bin/mysqld',
            '/usr/local/mysql/bin/mysqld',
            '/usr/sbin/mysqld',
            '/usr/bin/mysqld',
          ],
    postgres:
      process.platform === 'win32'
        ? []
        : [
            '/opt/homebrew/bin/postgres',
            '/opt/homebrew/opt/postgresql@17/bin/postgres',
            '/opt/homebrew/opt/postgresql@16/bin/postgres',
            '/usr/local/bin/postgres',
            '/usr/bin/postgres',
          ],
    mongo:
      process.platform === 'win32'
        ? []
        : ['/opt/homebrew/bin/mongod', '/usr/local/bin/mongod', '/usr/bin/mongod'],
    redis:
      process.platform === 'win32'
        ? []
        : [
            '/opt/homebrew/bin/redis-server',
            '/opt/homebrew/bin/valkey-server',
            '/usr/local/bin/redis-server',
            '/usr/bin/redis-server',
          ],
  };

  for (const p of candidatesByEngine[engine] || []) {
    try {
      if (fs.existsSync(p)) {
        const real = fs.realpathSync(p);
        const binDir = path.dirname(real);
        const rootDir = path.basename(binDir) === 'bin' ? path.dirname(binDir) : binDir;
        return { source: 'system', version: 'system', rootDir, binPath: real };
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function getInstalledPortableRuntimes(engine) {
  ensureStorageDirs();
  const engineDir = path.join(RUNTIMES_DIR, engine);
  if (!fs.existsSync(engineDir)) return [];
  const binaryName = ENGINE_META[engine].binaryName;
  const results = [];
  for (const verDirName of fs.readdirSync(engineDir)) {
    const dirPath = path.join(engineDir, verDirName);
    if (!fs.statSync(dirPath).isDirectory()) continue;
    const metaPath = path.join(dirPath, '.runtime.json');
    let meta = null;
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      } catch {
        meta = null;
      }
    }
    const located = findRuntimeRoot(dirPath, binaryName);
    if (!located) continue;
    results.push({
      source: 'portable',
      engine,
      version: meta?.version || verDirName,
      rootDir: located.rootDir,
      binPath: located.binPath,
      installedAt: meta?.installedAt || null,
    });
  }
  results.sort((a, b) => String(b.installedAt || '').localeCompare(String(a.installedAt || '')));
  return results;
}

export function resolveRuntimeBinary(engine, preferredSource = 'auto') {
  const portable = getInstalledPortableRuntimes(engine);
  const sys = findSystemBinary(engine);
  if (preferredSource === 'system') {
    if (sys) return sys;
    if (portable[0]) return portable[0];
    return null;
  }
  if (preferredSource === 'portable') {
    return portable[0] || null;
  }
  return portable[0] || sys || null;
}

async function fetchJsonWithTimeout(url, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'DbWorkspace/0.2.0' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function headOk(url, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': 'DbWorkspace/0.2.0' },
    });
    if (!res.ok) return { ok: false, size: 0 };
    const len = Number(res.headers.get('content-length') || 0);
    return { ok: true, size: Number.isFinite(len) ? len : 0 };
  } catch {
    return { ok: false, size: 0 };
  } finally {
    clearTimeout(t);
  }
}

function buildMysqlArchiveName(version) {
  if (process.platform === 'darwin') {
    const archPart = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    return `mysql-${version}-macos15-${archPart}.tar.gz`;
  }
  if (process.platform === 'win32') {
    return `mysql-${version}-winx64.zip`;
  }
  const linuxArch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  return `mysql-${version}-linux-glibc2.28-${linuxArch}.tar.xz`;
}

async function resolveMysqlDownloadSpec() {
  const candidates = [];
  try {
    const cycles = await fetchJsonWithTimeout('https://endoflife.date/api/mysql.json', 4000);
    if (Array.isArray(cycles)) {
      const preferred = cycles
        .filter((c) => c.lts === true && c.latest)
        .concat(cycles.filter((c) => c.eol === false && c.latest));
      for (const c of preferred) {
        candidates.push({ cycle: c.cycle, version: c.latest });
      }
    }
  } catch {
    // use verified fallbacks
  }
  candidates.push(
    { cycle: '9.7', version: '9.7.4' },
    { cycle: '8.4', version: '8.4.11' }
  );

  const seen = new Set();
  for (const cand of candidates) {
    if (seen.has(cand.version)) continue;
    seen.add(cand.version);
    const filename = buildMysqlArchiveName(cand.version);
    const url = `https://cdn.mysql.com/Downloads/MySQL-${cand.cycle}/${filename}`;
    const probe = await headOk(url);
    if (probe.ok) {
      return {
        engine: 'mysql',
        version: cand.version,
        url,
        filename,
        totalBytes: probe.size,
        kind: 'archive',
      };
    }
  }
  throw new Error(`No MySQL binary package found for ${process.platform}/${process.arch}`);
}

async function resolvePostgresDownloadSpec() {
  let tag = '19.0.0';
  let assets = [];
  try {
    const rel = await fetchJsonWithTimeout(
      'https://api.github.com/repos/theseus-rs/postgresql-binaries/releases/latest',
      4500
    );
    if (rel?.tag_name) {
      tag = String(rel.tag_name).replace(/^v/, '');
      assets = Array.isArray(rel.assets) ? rel.assets : [];
    }
  } catch {
    // fallback 19.0.0
  }

  let triple;
  if (process.platform === 'darwin') {
    triple = process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  } else if (process.platform === 'win32') {
    triple = 'x86_64-pc-windows-msvc';
  } else {
    triple = process.arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu';
  }

  const filename = `postgresql-${tag}-${triple}.tar.gz`;
  const matched = assets.find((a) => a.name === filename);
  const url =
    matched?.browser_download_url ||
    `https://github.com/theseus-rs/postgresql-binaries/releases/download/${tag}/${filename}`;
  const probe = await headOk(url);
  if (!probe.ok) {
    const fallbackUrl = `https://github.com/theseus-rs/postgresql-binaries/releases/download/19.0.0/postgresql-19.0.0-${triple}.tar.gz`;
    const p2 = await headOk(fallbackUrl);
    if (!p2.ok) throw new Error(`No PostgreSQL package found for ${triple}`);
    return {
      engine: 'postgres',
      version: '19.0.0',
      url: fallbackUrl,
      filename: `postgresql-19.0.0-${triple}.tar.gz`,
      totalBytes: p2.size,
      kind: 'archive',
    };
  }
  return {
    engine: 'postgres',
    version: tag,
    url,
    filename,
    totalBytes: matched?.size || probe.size,
    kind: 'archive',
  };
}

async function resolveMongoDownloadSpec() {
  let version = '9.0.9';
  let url = '';
  try {
    const feed = await fetchJsonWithTimeout('https://downloads.mongodb.org/current.json', 4500);
    const v = feed?.versions?.[0];
    if (v?.version && Array.isArray(v.downloads)) {
      const targetMatch = (d) => {
        const archiveUrl = d?.archive?.url || '';
        if (!archiveUrl || archiveUrl.includes('enterprise')) return false;
        if (process.platform === 'darwin') {
          const wantArch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
          return d.target === 'macos' && d.arch === wantArch;
        }
        if (process.platform === 'win32') {
          return d.target === 'windows' && d.arch === 'x86_64';
        }
        const wantArch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
        return /ubuntu2204|ubuntu2404/.test(d.target || '') && d.arch === wantArch;
      };
      const dl = v.downloads.find(targetMatch);
      if (dl?.archive?.url) {
        version = v.version;
        url = dl.archive.url;
      }
    }
  } catch {
    // fallback below
  }

  if (!url) {
    if (process.platform === 'darwin') {
      const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
      url = `https://fastdl.mongodb.org/osx/mongodb-macos-${arch}-${version}.tgz`;
    } else if (process.platform === 'win32') {
      url = `https://fastdl.mongodb.org/windows/mongodb-windows-x86_64-${version}.zip`;
    } else {
      const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
      url = `https://fastdl.mongodb.org/linux/mongodb-linux-${arch}-ubuntu2204-${version}.tgz`;
    }
  }

  const probe = await headOk(url);
  return {
    engine: 'mongo',
    version,
    url,
    filename: path.basename(new URL(url).pathname),
    totalBytes: probe.size,
    kind: 'archive',
  };
}

async function resolveRedisDownloadSpec() {
  if (process.platform === 'win32') {
    const url =
      'https://github.com/redis-windows/redis-windows/releases/download/8.12.2/Redis-8.12.2-Windows-x64-msys2.zip';
    const probe = await headOk(url);
    return {
      engine: 'redis',
      version: '8.12.2',
      url,
      filename: 'Redis-8.12.2-Windows-x64-msys2.zip',
      totalBytes: probe.size,
      kind: 'archive',
    };
  }
  if (process.platform === 'linux') {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    const filename = `redis-stack-server-7.4.0-v8.jammy.${arch}.tar.gz`;
    const url = `https://packages.redis.io/redis-stack/${filename}`;
    const probe = await headOk(url);
    return {
      engine: 'redis',
      version: '7.4.0',
      url,
      filename,
      totalBytes: probe.size,
      kind: 'archive',
    };
  }
  // macOS: check our release binary first, otherwise build official redis-stable from source cleanly
  const macArch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const relUrl = `https://github.com/nitishsingh10/DbWorkspace/releases/latest/download/redis-server-darwin-${macArch}.tar.gz`;
  const relProbe = await headOk(relUrl);
  if (relProbe.ok) {
    return {
      engine: 'redis',
      version: 'stable',
      url: relUrl,
      filename: `redis-server-darwin-${macArch}.tar.gz`,
      totalBytes: relProbe.size,
      kind: 'archive',
    };
  }
  const srcUrl = 'https://download.redis.io/redis-stable.tar.gz';
  const srcProbe = await headOk(srcUrl);
  return {
    engine: 'redis',
    version: 'stable',
    url: srcUrl,
    filename: 'redis-stable.tar.gz',
    totalBytes: srcProbe.size,
    kind: 'redis_source_build',
  };
}

export async function resolveDownloadSpec(engine) {
  switch (engine) {
    case 'mysql':
      return resolveMysqlDownloadSpec();
    case 'postgres':
      return resolvePostgresDownloadSpec();
    case 'mongo':
      return resolveMongoDownloadSpec();
    case 'redis':
      return resolveRedisDownloadSpec();
    default:
      throw new Error(`Unsupported runtime engine: ${engine}`);
  }
}

async function extractArchive(archivePath, destDir, filename) {
  fs.mkdirSync(destDir, { recursive: true });
  const lower = filename.toLowerCase();
  if (lower.endsWith('.zip')) {
    if (process.platform === 'darwin') {
      try {
        await execFileAsync('ditto', ['-xk', archivePath, destDir]);
        return;
      } catch {
        await execFileAsync('unzip', ['-q', '-o', archivePath, '-d', destDir]);
        return;
      }
    }
    if (process.platform === 'win32') {
      try {
        await execFileAsync('tar.exe', ['-xf', archivePath, '-C', destDir]);
        return;
      } catch {
        await execFileAsync('powershell', [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
        ]);
        return;
      }
    }
    await execFileAsync('unzip', ['-q', '-o', archivePath, '-d', destDir]);
    return;
  }

  const tarBin = process.platform === 'win32' ? 'tar.exe' : 'tar';
  await execFileAsync(tarBin, ['-xf', archivePath, '-C', destDir], {
    maxBuffer: 10 * 1024 * 1024,
  });
}

function slimInstalledRuntime(engine, rootDir) {
  if (engine === 'mysql') {
    for (const rel of ['mysql-test', 'sql-bench', 'man', 'docs', 'include']) {
      const target = path.join(rootDir, rel);
      if (fs.existsSync(target)) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    }
    for (const dbg of ['bin/mysqld-debug', 'bin/mysqld-debug.exe']) {
      const p = path.join(rootDir, dbg);
      if (fs.existsSync(p)) {
        fs.rmSync(p, { force: true });
      }
    }
  }
}

function chmodBinaries(rootDir) {
  if (process.platform === 'win32') return;
  const binDir = path.join(rootDir, 'bin');
  if (!fs.existsSync(binDir)) return;
  for (const name of fs.readdirSync(binDir)) {
    const full = path.join(binDir, name);
    try {
      const st = fs.lstatSync(full);
      if (st.isFile()) fs.chmodSync(full, 0o755);
    } catch {
      // ignore
    }
  }
}

export async function downloadAndInstallRuntime(engine) {
  if (!ENGINE_META[engine]) throw new Error(`Unsupported runtime engine: ${engine}`);
  const existing = activeDownloads.get(engine);
  if (existing && (existing.stage === 'resolving' || existing.stage === 'downloading' || existing.stage === 'extracting')) {
    return existing;
  }

  ensureStorageDirs();
  const state = {
    engine,
    stage: 'resolving',
    version: '',
    downloadedBytes: 0,
    totalBytes: ENGINE_META[engine].approxSizeMb * 1024 * 1024,
    percent: 0,
    speedBps: 0,
    message: `Resolving latest ${ENGINE_META[engine].label} package...`,
    error: null,
    startedAt: Date.now(),
  };
  activeDownloads.set(engine, state);

  // Run async in background so HTTP caller gets immediate state and can poll /api/runtimes
  (async () => {
    const tmpDir = path.join(os.tmpdir(), `dbw_dl_${engine}_${Date.now()}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      const spec = await resolveDownloadSpec(engine);
      state.version = spec.version;
      state.totalBytes = spec.totalBytes || state.totalBytes;
      state.stage = 'downloading';
      state.message = `Downloading ${ENGINE_META[engine].shortLabel} ${spec.version}...`;

      const archivePath = path.join(tmpDir, spec.filename);
      const res = await fetch(spec.url, {
        redirect: 'follow',
        headers: { 'User-Agent': 'DbWorkspace/0.2.0' },
      });
      if (!res.ok || !res.body) {
        throw new Error(`Download failed with HTTP ${res.status}`);
      }
      const headerLen = Number(res.headers.get('content-length') || 0);
      if (headerLen > 0) state.totalBytes = headerLen;

      let lastTick = Date.now();
      let bytesSinceTick = 0;

      const progressStream = new Transform({
        transform(chunk, _enc, cb) {
          state.downloadedBytes += chunk.length;
          bytesSinceTick += chunk.length;
          const now = Date.now();
          const dt = (now - lastTick) / 1000;
          if (dt >= 0.4) {
            state.speedBps = Math.round(bytesSinceTick / dt);
            lastTick = now;
            bytesSinceTick = 0;
          }
          if (state.totalBytes > 0) {
            state.percent = Math.min(99, Math.round((state.downloadedBytes / state.totalBytes) * 100));
          }
          cb(null, chunk);
        },
      });

      await pipeline(res.body, progressStream, fs.createWriteStream(archivePath));

      state.percent = 100;
      state.stage = 'extracting';
      state.speedBps = 0;
      state.message =
        spec.kind === 'redis_source_build'
          ? `Building ${ENGINE_META[engine].shortLabel} ${spec.version}...`
          : `Extracting ${ENGINE_META[engine].shortLabel} ${spec.version}...`;

      const targetBase = path.join(RUNTIMES_DIR, engine, spec.version);
      fs.rmSync(targetBase, { recursive: true, force: true });
      fs.mkdirSync(targetBase, { recursive: true });

      if (spec.kind === 'redis_source_build') {
        const srcExtract = path.join(tmpDir, 'src');
        await extractArchive(archivePath, srcExtract, spec.filename);
        const topDirs = fs.readdirSync(srcExtract);
        const srcRoot = topDirs[0] ? path.join(srcExtract, topDirs[0]) : srcExtract;
        const cpus = Math.max(2, Math.min(8, os.cpus()?.length || 4));
        await new Promise((resolve, reject) => {
          const p = spawn('make', [`-j${cpus}`, 'redis-server', 'redis-cli', 'BUILD_TLS=no'], {
            cwd: path.join(srcRoot, 'src'),
          });
          let stderr = '';
          p.stderr.on('data', (d) => (stderr += d.toString()));
          p.on('error', (err) => reject(new Error(`Cannot build Redis from source (${err.message}). Install Xcode CLI tools or run "brew install redis".`)));
          p.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`Redis build failed (exit ${code}): ${stderr.slice(-400)}`));
          });
        });
        const binOut = path.join(targetBase, 'bin');
        fs.mkdirSync(binOut, { recursive: true });
        fs.copyFileSync(path.join(srcRoot, 'src', 'redis-server'), path.join(binOut, 'redis-server'));
        if (fs.existsSync(path.join(srcRoot, 'src', 'redis-cli'))) {
          fs.copyFileSync(path.join(srcRoot, 'src', 'redis-cli'), path.join(binOut, 'redis-cli'));
        }
        chmodBinaries(targetBase);
      } else {
        await extractArchive(archivePath, targetBase, spec.filename);
      }

      const located = findRuntimeRoot(targetBase, ENGINE_META[engine].binaryName);
      if (!located) {
        throw new Error(`Archive extracted but ${ENGINE_META[engine].binaryName} was not found.`);
      }

      slimInstalledRuntime(engine, located.rootDir);
      chmodBinaries(located.rootDir);

      fs.writeFileSync(
        path.join(targetBase, '.runtime.json'),
        JSON.stringify(
          {
            engine,
            version: spec.version,
            sourceUrl: spec.url,
            rootDir: located.rootDir,
            binPath: located.binPath,
            installedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );

      state.stage = 'ready';
      state.message = `${ENGINE_META[engine].shortLabel} ${spec.version} installed cleanly.`;
      console.log(`[Runtime] Installed ${engine} ${spec.version} -> ${located.binPath}`);
    } catch (err) {
      state.stage = 'error';
      state.error = err instanceof Error ? err.message : String(err);
      state.message = state.error;
      console.error(`[Runtime Error] ${engine}: ${state.error}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  })();

  return state;
}

export function removePortableRuntime(engine) {
  const dir = path.join(RUNTIMES_DIR, engine);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  activeDownloads.delete(engine);
}

export function listRuntimesStatus() {
  ensureStorageDirs();
  return RUNTIME_ENGINES.map((engine) => {
    const meta = ENGINE_META[engine];
    const portable = getInstalledPortableRuntimes(engine);
    const system = findSystemBinary(engine);
    const dl = activeDownloads.get(engine) || null;
    const active = portable[0] || system || null;
    return {
      ...meta,
      installed: Boolean(active),
      activeSource: active?.source || null,
      installedVersion: active?.version || null,
      binPath: active?.binPath || null,
      portableVersions: portable,
      systemAvailable: Boolean(system),
      systemBinPath: system?.binPath || null,
      downloadState: dl,
      runtimesDir: RUNTIMES_DIR,
    };
  });
}

export function clearDownloadState(engine) {
  const st = activeDownloads.get(engine);
  if (st && (st.stage === 'ready' || st.stage === 'error')) {
    activeDownloads.delete(engine);
  }
}

export { DATA_DIR, RUNTIMES_DIR };
