import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAURI_DIR = path.join(ROOT_DIR, 'src-tauri');
const BINARIES_DIR = path.join(TAURI_DIR, 'binaries');
const ENGINE_DIST_DIR = path.join(TAURI_DIR, 'engine-dist');

const ENGINE_DEPS = [
  '@duckdb/node-api',
  '@electric-sql/pglite',
  'ioredis',
  'mongodb',
  'mssql',
  'mysql-wasm',
  'mysql2',
  'pg',
];

const TARGET_MAP = {
  'aarch64-apple-darwin': { nodeOs: 'darwin', npmOs: 'darwin', arch: 'arm64', ext: '' },
  'x86_64-apple-darwin': { nodeOs: 'darwin', npmOs: 'darwin', arch: 'x64', ext: '' },
  'x86_64-pc-windows-msvc': { nodeOs: 'win', npmOs: 'win32', arch: 'x64', ext: '.exe' },
  'aarch64-pc-windows-msvc': { nodeOs: 'win', npmOs: 'win32', arch: 'arm64', ext: '.exe' },
  'x86_64-unknown-linux-gnu': { nodeOs: 'linux', npmOs: 'linux', arch: 'x64', ext: '' },
  'aarch64-unknown-linux-gnu': { nodeOs: 'linux', npmOs: 'linux', arch: 'arm64', ext: '' },
};

function detectHostTriple() {
  try {
    const out = execSync('rustc -vV', { encoding: 'utf8' });
    const match = out.match(/^host:\s*(\S+)/m);
    if (match) return match[1];
  } catch {
    // fallback from node process
  }
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  }
  if (process.platform === 'win32') {
    return process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  }
  return process.arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu';
}

function parseTargetArg() {
  const idx = process.argv.indexOf('--target');
  if (idx >= 0 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  return process.env.TAURI_TARGET_TRIPLE || detectHostTriple();
}

async function ensureNodeBinary(targetTriple, spec) {
  fs.mkdirSync(BINARIES_DIR, { recursive: true });
  const dest = path.join(BINARIES_DIR, `omni-node-${targetTriple}${spec.ext}`);

  const hostNpmOs = process.platform;
  const hostArch = process.arch;

  if (spec.npmOs === hostNpmOs && spec.arch === hostArch) {
    fs.copyFileSync(process.execPath, dest);
    if (process.platform !== 'win32') fs.chmodSync(dest, 0o755);
    console.log(`[prepare-sidecar] Copied host Node binary -> ${path.relative(ROOT_DIR, dest)}`);
    return;
  }

  if (spec.nodeOs === 'win') {
    throw new Error(`Cross-fetching Windows node binary from ${process.platform} is unsupported; run on windows-latest.`);
  }

  const ver = process.version;
  const baseName = `node-${ver}-${spec.nodeOs}-${spec.arch}`;
  const tgzName = `${baseName}.tar.gz`;
  const cacheDir = path.join(os.tmpdir(), 'dbworkspace-node-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const tgzPath = path.join(cacheDir, tgzName);

  if (!fs.existsSync(tgzPath)) {
    const url = `https://nodejs.org/dist/${ver}/${tgzName}`;
    console.log(`[prepare-sidecar] Downloading ${url}...`);
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(tgzPath, buf);
  }

  const extractDir = path.join(cacheDir, baseName);
  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });
  execFileSync('tar', ['-xzf', tgzPath, '-C', cacheDir, `${baseName}/bin/node`], {
    stdio: 'inherit',
  });
  fs.copyFileSync(path.join(extractDir, 'bin', 'node'), dest);
  fs.chmodSync(dest, 0o755);
  console.log(`[prepare-sidecar] Staged ${baseName} -> ${path.relative(ROOT_DIR, dest)}`);
}

function stageEngineResources(spec) {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const deps = {};
  for (const name of ENGINE_DEPS) {
    const ver = rootPkg.dependencies?.[name];
    if (!ver) {
      throw new Error(`Missing required backend dependency "${name}" in package.json`);
    }
    deps[name] = ver;
  }

  fs.rmSync(ENGINE_DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(ENGINE_DIST_DIR, { recursive: true });
  fs.cpSync(path.join(ROOT_DIR, 'server'), path.join(ENGINE_DIST_DIR, 'server'), {
    recursive: true,
  });

  const enginePkg = {
    name: 'dbworkspace-engine-runtime',
    private: true,
    version: rootPkg.version || '0.1.0',
    type: 'module',
    dependencies: deps,
  };
  fs.writeFileSync(path.join(ENGINE_DIST_DIR, 'package.json'), JSON.stringify(enginePkg, null, 2));

  console.log(`[prepare-sidecar] Installing flat backend node_modules (${spec.npmOs}/${spec.arch})...`);
  const npmArgs = ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'];
  if (spec.npmOs !== process.platform || spec.arch !== process.arch) {
    npmArgs.push(`--os=${spec.npmOs}`, `--cpu=${spec.arch}`);
  }
  execFileSync('npm', npmArgs, {
    cwd: ENGINE_DIST_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  console.log(`[prepare-sidecar] Engine resources ready in ${path.relative(ROOT_DIR, ENGINE_DIST_DIR)}`);
}

async function main() {
  const targetTriple = parseTargetArg();
  const spec = TARGET_MAP[targetTriple];
  if (!spec) {
    throw new Error(`Unsupported target triple "${targetTriple}". Supported: ${Object.keys(TARGET_MAP).join(', ')}`);
  }
  console.log(`[prepare-sidecar] Target triple: ${targetTriple}`);
  await ensureNodeBinary(targetTriple, spec);
  stageEngineResources(spec);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
