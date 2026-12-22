import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PROBE_TARGETS = [
  { port: 3306, engine: 'mysql', defaultLabel: 'MySQL' },
  { port: 5432, engine: 'postgres', defaultLabel: 'PostgreSQL' },
  { port: 27017, engine: 'mongo', defaultLabel: 'MongoDB' },
  { port: 1433, engine: 'mssql', defaultLabel: 'SQL Server' },
  { port: 6379, engine: 'redis', defaultLabel: 'Redis' },
];

const DOCKER_BINS = [
  'docker',
  '/usr/local/bin/docker',
  '/opt/homebrew/bin/docker',
  '/Applications/Docker.app/Contents/Resources/bin/docker',
];

function findDockerBinary() {
  for (const bin of DOCKER_BINS) {
    if (bin === 'docker') continue;
    if (fs.existsSync(bin)) return bin;
  }
  return 'docker';
}

function sniffTcpPort(host, port, engineHint) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    let sniffTimer = null;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (sniffTimer) clearTimeout(sniffTimer);
      socket.destroy();
      resolve(res);
    };

    socket.setTimeout(260);
    socket.on('timeout', () => finish(null));
    socket.on('error', () => finish(null));

    socket.on('connect', () => {
      if (engineHint === 'mysql' || engineHint === 'mariadb') {
        socket.once('data', (chunk) => {
          // MySQL initial handshake packet: 4-byte header + protocol 0x0a + null-terminated version
          if (chunk.length > 6 && chunk[4] === 0x0a) {
            const nullEnd = chunk.indexOf(0x00, 5);
            const ver = nullEnd > 5 ? chunk.subarray(5, nullEnd).toString('utf8') : '';
            const isMaria = ver.toLowerCase().includes('mariadb');
            finish({
              open: true,
              engine: isMaria ? 'mariadb' : 'mysql',
              version: ver || undefined,
            });
            return;
          }
          finish({ open: true, engine: engineHint });
        });
        sniffTimer = setTimeout(() => finish({ open: true, engine: engineHint }), 110);
      } else if (engineHint === 'redis') {
        socket.write('PING\r\n');
        socket.once('data', (chunk) => {
          const text = chunk.toString('utf8');
          const looksRedis = text.startsWith('+PONG') || text.startsWith('-NOAUTH') || text.startsWith('-WRONGPASS');
          finish({
            open: true,
            engine: 'redis',
            version: looksRedis ? 'Redis Server' : undefined,
          });
        });
        sniffTimer = setTimeout(() => finish({ open: true, engine: 'redis' }), 110);
      } else {
        finish({ open: true, engine: engineHint });
      }
    });
  });
}

function classifyDockerImage(imageRaw) {
  const img = String(imageRaw || '').toLowerCase();
  if (img.includes('mariadb')) return { engine: 'mariadb', label: 'MariaDB', defaultPort: 3306 };
  if (img.includes('mysql') || img.includes('percona')) return { engine: 'mysql', label: 'MySQL', defaultPort: 3306 };
  if (img.includes('postgres') || img.includes('postgis') || img.includes('timescaledb')) {
    return { engine: 'postgres', label: 'PostgreSQL', defaultPort: 5432 };
  }
  if (img.includes('mongo')) return { engine: 'mongo', label: 'MongoDB', defaultPort: 27017 };
  if (img.includes('redis') || img.includes('valkey')) return { engine: 'redis', label: 'Redis', defaultPort: 6379 };
  if (img.includes('mssql') || img.includes('sqlserver')) return { engine: 'mssql', label: 'SQL Server', defaultPort: 1433 };
  return null;
}

function parseDockerHostPorts(portsText, internalDefaultPort) {
  const out = [];
  const parts = String(portsText || '').split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    const m = trimmed.match(/(?:[\d.]+|\[::\]):(\d+)->(\d+)\/(tcp|udp)/i);
    if (m) {
      out.push({ hostPort: Number(m[1]), containerPort: Number(m[2]) });
    }
  }
  out.sort((a, b) => {
    const aExact = a.containerPort === internalDefaultPort ? 0 : 1;
    const bExact = b.containerPort === internalDefaultPort ? 0 : 1;
    return aExact - bExact;
  });
  return out;
}

async function scanDockerContainers() {
  const dockerBin = findDockerBinary();
  try {
    const { stdout } = await execFileAsync(dockerBin, ['ps', '--format', '{{json .}}'], {
      timeout: 1500,
    });
    const containers = [];
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let row;
      try {
        row = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const meta = classifyDockerImage(row.Image);
      if (!meta) continue;
      const mapped = parseDockerHostPorts(row.Ports, meta.defaultPort);
      const hostPort = mapped[0]?.hostPort ?? meta.defaultPort;
      containers.push({
        id: `docker_${row.ID || row.Names}_${hostPort}`,
        engine: meta.engine,
        label: meta.label,
        source: 'docker',
        sourceDetail: `Docker: ${row.Names} (${row.Image})`,
        containerName: row.Names,
        host: '127.0.0.1',
        port: hostPort,
        status: row.Status || 'Up',
      });
    }
    return { dockerAvailable: true, containers };
  } catch {
    return { dockerAvailable: false, containers: [] };
  }
}

async function scanOsProcesses() {
  const found = [];
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], { timeout: 1000 });
      for (const line of stdout.split('\n')) {
        const cols = line.split(',').map((s) => s.replace(/^"|"$/g, '').trim());
        const proc = (cols[0] || '').toLowerCase();
        const pid = Number(cols[1]) || undefined;
        matchProcess(proc, pid, found);
      }
    } else {
      const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,comm='], { timeout: 1000 });
      for (const line of stdout.split('\n')) {
        const m = line.trim().match(/^(\d+)\s+(.+)$/);
        if (!m) continue;
        const pid = Number(m[1]);
        const comm = path.basename(m[2].trim()).toLowerCase();
        matchProcess(comm, pid, found);
      }
    }
  } catch {
    // ignore process list failure
  }
  return found;
}

function matchProcess(comm, pid, out) {
  // Ignore our own omni-node sidecar process
  if (comm.includes('omni-node')) return;
  if (comm === 'mysqld' || comm === 'mysqld.exe') {
    out.push({ engine: 'mysql', label: 'MySQL', comm: 'mysqld', pid, defaultPort: 3306 });
  } else if (comm === 'mariadbd' || comm === 'mariadbd.exe') {
    out.push({ engine: 'mariadb', label: 'MariaDB', comm: 'mariadbd', pid, defaultPort: 3306 });
  } else if (comm === 'postgres' || comm === 'postgres.exe') {
    out.push({ engine: 'postgres', label: 'PostgreSQL', comm: 'postgres', pid, defaultPort: 5432 });
  } else if (comm === 'mongod' || comm === 'mongod.exe') {
    out.push({ engine: 'mongo', label: 'MongoDB', comm: 'mongod', pid, defaultPort: 27017 });
  } else if (comm === 'redis-server' || comm === 'valkey-server') {
    out.push({ engine: 'redis', label: 'Redis', comm, pid, defaultPort: 6379 });
  } else if (comm === 'sqlservr' || comm === 'sqlservr.exe') {
    out.push({ engine: 'mssql', label: 'SQL Server', comm: 'sqlservr', pid, defaultPort: 1433 });
  }
}

export async function discoverLocalDatabases(activeProfilesMap, managedInstances = []) {
  const runningManagedPorts = new Set(
    managedInstances.filter((i) => i.status === 'running').map((i) => Number(i.port))
  );
  const runningManagedPids = new Set(
    managedInstances.filter((i) => i.status === 'running' && i.pid).map((i) => Number(i.pid))
  );
  const [dockerRes, processes, portHits] = await Promise.all([
    scanDockerContainers(),
    scanOsProcesses(),
    Promise.all(
      PROBE_TARGETS.map(async (target) => {
        const probe = await sniffTcpPort('127.0.0.1', target.port, target.engine);
        if (!probe) return null;
        return {
          ...target,
          engine: probe.engine || target.engine,
          version: probe.version,
        };
      })
    ),
  ]);

  const detected = [];
  const coveredPorts = new Set();
  const matchedProcs = new Set();

  // 1. Add Docker containers and enrich with TCP banner probe if reachable on localhost
  for (const c of dockerRes.containers) {
    const probe = await sniffTcpPort(c.host, c.port, c.engine);
    if (probe?.engine === 'mariadb') {
      c.engine = 'mariadb';
      c.label = 'MariaDB';
    }
    detected.push({
      ...c,
      version: probe?.version,
      reachable: Boolean(probe),
    });
    coveredPorts.add(c.port);
  }

  // 2. Add open localhost ports (excluding our own managed local server ports)
  for (const hit of portHits) {
    if (!hit || coveredPorts.has(hit.port) || runningManagedPorts.has(hit.port)) continue;
    const matchingProcIdx = processes.findIndex(
      (p, idx) =>
        !matchedProcs.has(idx) &&
        !runningManagedPids.has(p.pid) &&
        (p.engine === hit.engine || (hit.engine === 'mysql' && p.engine === 'mariadb'))
    );
    const proc = matchingProcIdx >= 0 ? processes[matchingProcIdx] : null;
    if (proc) matchedProcs.add(matchingProcIdx);

    detected.push({
      id: `port_${hit.engine}_${hit.port}`,
      engine: proc?.engine || hit.engine,
      label: proc?.label || (hit.engine === 'mariadb' ? 'MariaDB' : hit.defaultLabel),
      source: proc ? 'local_process' : 'port',
      sourceDetail: proc
        ? `Local Process: ${proc.comm} (PID ${proc.pid})`
        : `Listening on 127.0.0.1:${hit.port}`,
      host: '127.0.0.1',
      port: hit.port,
      version: hit.version,
      pid: proc?.pid,
      reachable: true,
    });
    coveredPorts.add(hit.port);
  }

  // 3. Add any external native OS DB processes not listening on standard scanned ports
  processes.forEach((proc, idx) => {
    if (matchedProcs.has(idx) || runningManagedPids.has(proc.pid)) return;
    detected.push({
      id: `proc_${proc.engine}_${proc.pid || idx}`,
      engine: proc.engine,
      label: proc.label,
      source: 'local_process',
      sourceDetail: `Local Process: ${proc.comm}${proc.pid ? ` (PID ${proc.pid})` : ''}`,
      host: '127.0.0.1',
      port: proc.defaultPort,
      pid: proc.pid,
      reachable: false,
    });
  });

  const activeSessions = Array.from(activeProfilesMap.values()).map((p) => ({
    id: p.id,
    name: p.name,
    engine: p.engine,
    host: p.host,
    port: p.port,
    database: p.database,
    username: p.username,
    isEmbedded: Boolean(p.isEmbedded),
  }));

  return {
    detected,
    activeSessions,
    dockerAvailable: dockerRes.dockerAvailable,
    scannedAt: new Date().toISOString(),
  };
}
