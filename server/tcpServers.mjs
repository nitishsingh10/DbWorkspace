import crypto from 'node:crypto';
import net from 'node:net';
import mysql from 'mysql2';
import { readLocalAuth, verifyOrInitLocalAuth } from './localAuth.mjs';
import { withEmbeddedMysqlSession } from './engines/embeddedMysql.mjs';
import { withEmbeddedPostgresSession } from './engines/embeddedPostgres.mjs';
import { splitSqlStatements } from './sqlSplit.mjs';

const activeBridges = new Map();

export function getDefaultTcpPort(engine) {
  if (engine === 'embedded_mysql') return 3307;
  if (engine === 'embedded_postgres') return 5433;
  return null;
}

export function isTcpBridgeSupported(engine) {
  return engine === 'embedded_mysql' || engine === 'embedded_postgres';
}

function sha1(...parts) {
  const h = crypto.createHash('sha1');
  for (const p of parts) {
    if (p) h.update(p);
  }
  return h.digest();
}

function xorBuffers(a, b) {
  const out = Buffer.allocUnsafe(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
  return out;
}

function verifyMysql41Token(seed1, seed2, token, doubleShaHex) {
  if (!token || token.length !== 20 || !doubleShaHex) return false;
  const cleanHex = String(doubleShaHex).replace(/^\*/, '').toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(cleanHex)) return false;
  const doubleSha = Buffer.from(cleanHex, 'hex');
  const stage1 = xorBuffers(token, sha1(seed1, seed2, doubleSha));
  return sha1(stage1).compare(doubleSha) === 0;
}

function formatMysqlTextCell(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (typeof val === 'bigint') return val.toString();
  if (val instanceof Date) return val.toISOString().slice(0, 19).replace('T', ' ');
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) return Buffer.from(val).toString('utf8');
  if (typeof val === 'object') return JSON.stringify(val);
  return val;
}

function isWriteStatement(sql) {
  const cleaned = String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--.*$/gm, '')
    .trim();
  return /^(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|RENAME|REPLACE|CALL)\b/i.test(cleaned);
}

function formatBridgeStatus(b) {
  if (!b) return null;
  const authRecord = readLocalAuth(b.connectionId);
  const proto = b.engine === 'embedded_mysql' ? 'mysql' : 'postgresql';
  const user = authRecord?.username || b.username || (b.engine === 'embedded_mysql' ? 'root' : 'postgres');
  const hasPassword = Boolean(authRecord?.hasPassword);
  const authPart = hasPassword
    ? `${encodeURIComponent(user)}:<password>@`
    : `${encodeURIComponent(user)}@`;
  return {
    running: true,
    connectionId: b.connectionId,
    engine: b.engine,
    host: b.host,
    port: b.port,
    database: b.database,
    username: user,
    hasPassword,
    uri: `${proto}://${authPart}${b.host}:${b.port}/${encodeURIComponent(b.database)}`,
    startedAt: b.startedAt,
  };
}

export function getTcpBridgeStatus(connectionId) {
  return formatBridgeStatus(activeBridges.get(connectionId));
}

export function getAllTcpBridgeStatuses() {
  const map = {};
  for (const [id, b] of activeBridges.entries()) {
    map[id] = formatBridgeStatus(b);
  }
  return map;
}

export function getExposedTcpPortsSet() {
  const set = new Set();
  for (const b of activeBridges.values()) {
    if (b.port) set.add(b.port);
  }
  return set;
}

export async function stopTcpBridge(connectionId) {
  const b = activeBridges.get(connectionId);
  if (!b) return false;
  activeBridges.delete(connectionId);

  for (const sock of b.sockets) {
    try {
      sock.destroy();
    } catch {
      // ignore
    }
  }
  b.sockets.clear();

  await new Promise((resolve) => {
    try {
      b.server.close(() => resolve());
      setTimeout(resolve, 400);
    } catch {
      resolve();
    }
  });
  return true;
}

export async function stopAllTcpBridges() {
  await Promise.all(Array.from(activeBridges.keys()).map((id) => stopTcpBridge(id)));
}

// ==================== MYSQL WIRE BRIDGE ====================
async function startMysqlBridge(profile, port) {
  const defaultDb = (profile.database || 'local_db').replace(/[^a-zA-Z0-9_]/g, '_') || 'local_db';
  const fallbackPassword = typeof profile.password === 'string' ? profile.password : '';
  const sockets = new Set();
  let connCounter = 1;

  // Ensure engine is initialized before listening
  await withEmbeddedMysqlSession(profile, async () => {});

  const server = mysql.createServer();
  server.on('connection', (conn) => {
    const rawSock = conn.stream;
    if (rawSock) sockets.add(rawSock);
    conn.on('error', () => {});
    rawSock?.on('error', () => {});
    rawSock?.on('close', () => sockets.delete(rawSock));

    let currentSchema = defaultDb;

    conn.serverHandshake({
      protocolVersion: 10,
      serverVersion: '8.4.0-DbWorkspace',
      connectionId: connCounter++,
      statusFlags: 2,
      characterSet: 45, // UTF8MB4_GENERAL_CI
      capabilityFlags: 0x000ba20f,
            authCallback: async (params, cb) => {
        try {
          const authRecord = readLocalAuth(profile.id);
          const expectedUser = authRecord?.username || (profile.username || '').trim() || '';
          const reqUser = (params.user || '').trim();

          if (expectedUser && reqUser && reqUser !== expectedUser) {
            return cb(null, {
              code: 1045,
              message: `Access denied for user '${reqUser}'@'127.0.0.1' (expected '${expectedUser}')`,
            });
          }

          if (authRecord?.hasPassword) {
            let doubleShaHex = authRecord.mysqlDoubleSha1;
            if (!doubleShaHex && fallbackPassword) {
              doubleShaHex = sha1(sha1(Buffer.from(fallbackPassword, 'utf8'))).toString('hex');
            }
            if (!doubleShaHex) {
              // Fallback: check internal mysql.user authentication_string (*<HEX>)
              await withEmbeddedMysqlSession(profile, async (s) => {
                const uRes = await s.db
                  .query('SELECT authentication_string FROM mysql.user WHERE User = ? LIMIT 1', [
                    expectedUser || reqUser || 'root',
                  ])
                  .catch(() => null);
                const rawAuth = uRes?.rows?.[0]?.authentication_string;
                if (rawAuth) doubleShaHex = String(rawAuth);
              });
            }
            if (
              !doubleShaHex ||
              !verifyMysql41Token(
                params.authPluginData1,
                params.authPluginData2,
                params.authToken,
                doubleShaHex
              )
            ) {
              return cb(null, {
                code: 1045,
                message: `Access denied for user '${reqUser || expectedUser || 'root'}'@'127.0.0.1' (using password: ${
                  params.authToken?.length ? 'YES' : 'NO'
                })`,
              });
            }
          }

          if (params.database) {
            const safeDb = params.database.replace(/[^a-zA-Z0-9_]/g, '_');
            if (safeDb) currentSchema = safeDb;
          }
          cb(null);
          conn.sequenceId = 0;
        } catch (e) {
          cb(null, { code: 1045, message: e.message || 'Authentication failed' });
        }
      },
    });

    let connCmdChain = Promise.resolve();

    const enqueueConnCmd = (fn) => {
      connCmdChain = connCmdChain
        .then(async () => {
          conn.sequenceId = 1;
          try {
            await fn();
          } finally {
            conn.sequenceId = 0;
          }
        })
        .catch(() => {
          conn.sequenceId = 0;
        });
    };

    const handleSql = (sql) =>
      enqueueConnCmd(async () => {
        try {
          await withEmbeddedMysqlSession(profile, async (s, { saveSnapshot }) => {
            if (currentSchema && currentSchema !== s.defaultDb) {
              await s.db.query(`USE \`${currentSchema.replace(/`/g, '``')}\``).catch(() => {});
            }
            const stmts = splitSqlStatements(sql);
            if (stmts.length === 0) {
              conn.writeOk({ affectedRows: 0 });
              return;
            }
            let mutated = false;
            const pendingResponses = [];
            for (let i = 0; i < stmts.length; i++) {
              const stmt = stmts[i];
              const more = i < stmts.length - 1;
              const statusFlags = more ? 0x0008 : 0x0000; // SERVER_MORE_RESULTS_EXISTS
              const res = await s.db.query(stmt, undefined, { rowMode: 'array' });
              if (isWriteStatement(stmt)) mutated = true;

              const useMatch = /^\s*USE\s+`?([a-zA-Z0-9_]+)`?/i.exec(stmt);
              if (useMatch) currentSchema = useMatch[1];

              if (Array.isArray(res.fields) && res.fields.length > 0) {
                pendingResponses.push({ kind: 'rows', fields: res.fields, rows: res.rows ?? [], statusFlags });
              } else {
                pendingResponses.push({
                  kind: 'ok',
                  affectedRows: Number(res.affectedRows ?? 0),
                  insertId: Number(res.insertId ?? 0),
                  statusFlags,
                });
              }
            }
            if (mutated) {
              await saveSnapshot().catch(() => {});
            }
            for (const item of pendingResponses) {
              if (item.kind === 'rows') {
                const cols = item.fields.map((f) => ({
                  catalog: 'def',
                  schema: currentSchema,
                  table: '',
                  orgTable: '',
                  name: f.name,
                  orgName: f.name,
                  characterSet: f.charset || 45,
                  columnLength: 65535,
                  columnType: f.type ?? 253,
                  flags: f.flags ?? 0,
                  decimals: 0,
                }));
                conn.writeColumns(cols);
                for (const row of item.rows) {
                  conn.writeTextRow(row.map(formatMysqlTextCell));
                }
                conn.writeEof(0, item.statusFlags);
              } else {
                conn.writeOk({
                  affectedRows: item.affectedRows,
                  insertId: item.insertId,
                  statusFlags: item.statusFlags,
                });
              }
            }
            conn.sequenceId = 0;
          });
        } catch (e) {
          try {
            conn.writeError({
              code: 1064,
              message: e?.message || String(e),
            });
          } catch {
            // ignore broken socket
          }
        }
      });

    conn.on('query', (sql) => {
      handleSql(sql);
    });

    conn.on('stmt_prepare', (sql) => {
      // mysql2 ServerHandshake emits 'stmt_prepare' for COM_QUERY starting with SET / PREPARE
      if (/^\s*(SET|USE|SHOW|BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b/i.test(sql)) {
        handleSql(sql);
        return;
      }
      enqueueConnCmd(async () => {
        try {
          conn.writeError({
            code: 1295,
            message:
              'Binary prepared statements are not enabled; use text queries or client-side placeholders.',
          });
        } catch {
          // ignore
        }
      });
    });

    conn.on('init_db', (schemaName) => {
      handleSql(`USE \`${String(schemaName || '').replace(/`/g, '``')}\``);
    });

    conn.on('ping', () => {
      enqueueConnCmd(async () => {
        try {
          conn.writeOk();
        } catch {
          // ignore
        }
      });
    });
  });

  await new Promise((resolve, reject) => {
    const netSrv = server._server;
    const onErr = (err) => {
      netSrv?.removeListener('error', onErr);
      reject(err);
    };
    netSrv?.once('error', onErr);
    server.listen(port, '127.0.0.1', () => {
      netSrv?.removeListener('error', onErr);
      resolve();
    });
  });

  const boundPort = server._server?.address()?.port || port;
  const authRecord = readLocalAuth(profile.id);
  const entry = {
    connectionId: profile.id,
    engine: profile.engine,
    host: '127.0.0.1',
    port: boundPort,
    database: defaultDb,
    username: authRecord?.username || (profile.username || '').trim() || 'root',
    server,
    sockets,
    startedAt: new Date().toISOString(),
  };
  activeBridges.set(profile.id, entry);
  return formatBridgeStatus(entry);
}

// ==================== POSTGRESQL WIRE BRIDGE ====================
function pgMessage(type, payload) {
  const b = Buffer.allocUnsafe(1 + 4 + payload.length);
  b.write(type, 0, 1, 'ascii');
  b.writeInt32BE(4 + payload.length, 1);
  payload.copy(b, 5);
  return b;
}

function pgParameterStatus(key, val) {
  return pgMessage(
    'S',
    Buffer.concat([Buffer.from(`${key}\0`, 'utf8'), Buffer.from(`${val}\0`, 'utf8')])
  );
}

function pgErrorPacket(severity, sqlState, message) {
  const parts = [
    Buffer.from(`S${severity}\0`, 'utf8'),
    Buffer.from(`V${severity}\0`, 'utf8'),
    Buffer.from(`C${sqlState}\0`, 'utf8'),
    Buffer.from(`M${message}\0`, 'utf8'),
    Buffer.from([0]),
  ];
  return pgMessage('E', Buffer.concat(parts));
}

function pgReadyBanner() {
  const bk = Buffer.allocUnsafe(8);
  bk.writeInt32BE(process.pid & 0x7fffffff, 0);
  bk.writeInt32BE(1, 4);
  return Buffer.concat([
    pgMessage('R', Buffer.from([0, 0, 0, 0])), // AuthenticationOk
    pgParameterStatus('server_version', '16.4'),
    pgParameterStatus('server_encoding', 'UTF8'),
    pgParameterStatus('client_encoding', 'UTF8'),
    pgParameterStatus('DateStyle', 'ISO, MDY'),
    pgParameterStatus('TimeZone', 'UTC'),
    pgParameterStatus('integer_datetimes', 'on'),
    pgParameterStatus('standard_conforming_strings', 'on'),
    pgMessage('K', bk), // BackendKeyData
    pgMessage('Z', Buffer.from('I', 'ascii')), // ReadyForQuery
  ]);
}

function parseStartupParams(buf) {
  const params = {};
  let offset = 8;
  while (offset < buf.length - 1) {
    const endKey = buf.indexOf(0, offset);
    if (endKey === -1 || endKey === offset) break;
    const key = buf.subarray(offset, endKey).toString('utf8');
    offset = endKey + 1;
    const endVal = buf.indexOf(0, offset);
    if (endVal === -1) break;
    params[key] = buf.subarray(offset, endVal).toString('utf8');
    offset = endVal + 1;
  }
  return params;
}

async function startPostgresBridge(profile, port) {
  const defaultDb = profile.database || 'postgres';
  const sockets = new Set();

  await withEmbeddedPostgresSession(profile, async () => {});

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));

    let buf = Buffer.alloc(0);
    let phase = 'startup'; // 'startup' | 'password' | 'ready'
    let startupParams = {};
    let chain = Promise.resolve();

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      chain = chain.then(async () => {
        while (!socket.destroyed) {
          if (phase === 'startup') {
            if (buf.length < 8) break;
            const len = buf.readInt32BE(0);
            if (len < 8 || buf.length < len) break;
            const msg = buf.subarray(0, len);
            buf = buf.subarray(len);
            const code = msg.readInt32BE(4);

            if (code === 80877103 || code === 80877104) {
              // SSLRequest / GSSENCRequest -> decline TLS on localhost bridge
              socket.write(Buffer.from('N', 'ascii'));
              continue;
            }
            if (code === 80877102) {
              socket.end();
              return;
            }

            startupParams = parseStartupParams(msg);
            const authRecord = readLocalAuth(profile.id);
            const reqUser = (startupParams.user || '').trim();

            if (authRecord?.username && reqUser && reqUser !== authRecord.username) {
              socket.write(
                pgErrorPacket(
                  'FATAL',
                  '28P01',
                  `password authentication failed for user "${reqUser}"`
                )
              );
              socket.end();
              return;
            }

            if (authRecord?.hasPassword) {
              // AuthenticationCleartextPassword (type 3)
              const reqPass = Buffer.allocUnsafe(4);
              reqPass.writeInt32BE(3, 0);
              socket.write(pgMessage('R', reqPass));
              phase = 'password';
              continue;
            }

            socket.write(pgReadyBanner());
            phase = 'ready';
            continue;
          }

          if (phase === 'password') {
            if (buf.length < 5) break;
            const msgType = String.fromCharCode(buf[0]);
            const len = buf.readInt32BE(1);
            if (len < 4 || buf.length < 1 + len) break;
            const payload = buf.subarray(5, 1 + len);
            buf = buf.subarray(1 + len);

            if (msgType !== 'p') {
              socket.write(pgErrorPacket('FATAL', '08P01', 'Expected password message'));
              socket.end();
              return;
            }
            const zeroIdx = payload.indexOf(0);
            const password = payload.subarray(0, zeroIdx === -1 ? payload.length : zeroIdx).toString('utf8');
            try {
              verifyOrInitLocalAuth(
                { id: profile.id, username: startupParams.user, password },
                'connect'
              );
              socket.write(pgReadyBanner());
              phase = 'ready';
            } catch (err) {
              socket.write(pgErrorPacket('FATAL', '28P01', err?.message || 'Password authentication failed'));
              socket.end();
              return;
            }
            continue;
          }

          // phase === 'ready'
          if (buf.length < 5) break;
          const msgType = String.fromCharCode(buf[0]);
          const len = buf.readInt32BE(1);
          if (len < 4 || buf.length < 1 + len) break;
          const pkt = Uint8Array.from(buf.subarray(0, 1 + len));
          buf = buf.subarray(1 + len);

          if (msgType === 'X') {
            socket.end();
            return;
          }

          try {
            const reply = await withEmbeddedPostgresSession(profile, (s) =>
              s.db.execProtocolRaw(pkt, { syncToFs: true })
            );
            if (reply && reply.length > 0 && !socket.destroyed) {
              socket.write(Buffer.from(reply));
            }
          } catch (err) {
            if (!socket.destroyed) {
              socket.write(pgErrorPacket('ERROR', 'XX000', err?.message || String(err)));
              socket.write(pgMessage('Z', Buffer.from('I', 'ascii')));
            }
          }
        }
      });
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const boundPort = server.address()?.port || port;
  const authRecord = readLocalAuth(profile.id);
  const entry = {
    connectionId: profile.id,
    engine: profile.engine,
    host: '127.0.0.1',
    port: boundPort,
    database: defaultDb,
    username: authRecord?.username || (profile.username || '').trim() || 'postgres',
    server,
    sockets,
    startedAt: new Date().toISOString(),
  };
  activeBridges.set(profile.id, entry);
  return formatBridgeStatus(entry);
}

export async function startTcpBridge(profile) {
  if (!isTcpBridgeSupported(profile?.engine)) {
    throw new Error(`TCP bridge is only needed for local MySQL and PostgreSQL engines.`);
  }
  const requestedPort = Number(profile.tcpPort) || getDefaultTcpPort(profile.engine);
  const existing = activeBridges.get(profile.id);
  if (existing && existing.port === requestedPort && existing.engine === profile.engine) {
    return formatBridgeStatus(existing);
  }
  if (existing) {
    await stopTcpBridge(profile.id);
  }

  try {
    if (profile.engine === 'embedded_mysql') {
      return await startMysqlBridge(profile, requestedPort);
    }
    return await startPostgresBridge(profile, requestedPort);
  } catch (err) {
    if (err?.code === 'EADDRINUSE') {
      throw new Error(
        `Port ${requestedPort} is already in use on 127.0.0.1. Choose another port in Connection Settings.`
      );
    }
    throw err;
  }
}
