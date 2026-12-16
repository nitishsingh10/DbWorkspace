import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EMBEDDED_DB_DIR, ensureStorageDirs } from './storage.mjs';

function authFilePath(connectionId) {
  const safeId = String(connectionId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) throw new Error('Invalid connection ID');
  return path.join(EMBEDDED_DB_DIR, `${safeId}.auth.json`);
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password ?? ''), salt, 64).toString('hex');
}

export function computeMysqlDoubleSha1(password) {
  const s1 = crypto.createHash('sha1').update(String(password ?? ''), 'utf8').digest();
  return crypto.createHash('sha1').update(s1).digest('hex');
}

function safeEqualHex(a, b) {
  const bufA = Buffer.from(String(a || ''), 'hex');
  const bufB = Buffer.from(String(b || ''), 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function readLocalAuth(connectionId) {
  ensureStorageDirs();
  const fp = authFilePath(connectionId);
  if (!fs.existsSync(fp)) return null;
  try {
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {
    return null;
  }
}

export function saveLocalAuth(connectionId, username, password) {
  ensureStorageDirs();
  const fp = authFilePath(connectionId);
  const cleanUser = (username || '').trim();
  const hasPass = typeof password === 'string' && password.length > 0;

  if (!cleanUser && !hasPass) {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    return null;
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const record = {
    username: cleanUser || 'root',
    hasPassword: hasPass,
    salt,
    hash: hasPass ? hashPassword(password, salt) : '',
    mysqlDoubleSha1: hasPass ? computeMysqlDoubleSha1(password) : '',
    updatedAt: new Date().toISOString(),
  };

  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
  fs.renameSync(tmp, fp);
  return record;
}

export function verifyOrInitLocalAuth(profile, mode = 'connect') {
  const existing = readLocalAuth(profile.id);
  const providedUser = (profile.username || '').trim();
  const providedPass = typeof profile.password === 'string' ? profile.password : '';

  if (!existing) {
    if (mode === 'connect' && (providedUser || providedPass)) {
      saveLocalAuth(profile.id, providedUser, providedPass);
    }
    return;
  }

  if (existing.username && providedUser && existing.username !== providedUser) {
    throw new Error(
      `Access denied for user '${providedUser}'@localhost (expected '${existing.username}')`
    );
  }

  if (existing.hasPassword) {
    if (!providedPass) {
      throw new Error(
        `Password required for local database user '${existing.username || 'root'}'`
      );
    }
    const candidateHash = hashPassword(providedPass, existing.salt);
    if (!safeEqualHex(candidateHash, existing.hash)) {
      throw new Error(
        `Access denied for user '${providedUser || existing.username || 'root'}'@localhost (using password: YES)`
      );
    }
    if (!existing.mysqlDoubleSha1) {
      try {
        const updated = {
          ...existing,
          mysqlDoubleSha1: computeMysqlDoubleSha1(providedPass),
          updatedAt: new Date().toISOString(),
        };
        const fp = authFilePath(profile.id);
        fs.writeFileSync(`${fp}.tmp`, JSON.stringify(updated, null, 2), 'utf8');
        fs.renameSync(`${fp}.tmp`, fp);
      } catch {
        // non-fatal
      }
    }
  } else if (existing.username && !providedUser && providedPass) {
    throw new Error(
      `Access denied for user 'anonymous'@localhost (using password: YES)`
    );
  }
}
