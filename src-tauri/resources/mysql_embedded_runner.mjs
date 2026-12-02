import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const [,, snapshotPath, mysqlWasmEntry] = process.argv;

if (!snapshotPath || !mysqlWasmEntry) {
  console.error('Usage: mysql_embedded_runner.mjs <snapshotPath> <mysqlWasmEntry>');
  process.exit(1);
}

const { MySQL } = await import(pathToFileURL(mysqlWasmEntry).href);

const existingSnapshot = fs.existsSync(snapshotPath)
  ? new Uint8Array(fs.readFileSync(snapshotPath))
  : undefined;

const db = await MySQL.create(existingSnapshot ? { load: existingSnapshot } : {});

function normalizeCell(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'bigint') return Number.isSafeInteger(Number(val)) ? Number(val) : val.toString();
  if (val instanceof Uint8Array) {
    return '0x' + Buffer.from(val).toString('hex');
  }
  if (val instanceof Date) return val.toISOString();
  return val;
}

async function saveSnapshot() {
  const dump = await db.dump();
  fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
  const tmpPath = `${snapshotPath}.tmp`;
  fs.writeFileSync(tmpPath, dump);
  fs.renameSync(tmpPath, snapshotPath);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch (e) {
    process.stdout.write(JSON.stringify({ id: null, ok: false, error: String(e) }) + '\n');
    return;
  }

  try {
    if (req.op === 'close') {
      await saveSnapshot().catch(() => {});
      await db.close();
      process.stdout.write(JSON.stringify({ id: req.id, ok: true }) + '\n');
      process.exit(0);
    }

    if (req.op === 'query') {
      const res = await db.query(req.sql, req.params, { rowMode: 'array' });
      const columns = (res.fields || []).map((f) => ({
        name: f.name,
        dataType: String(f.type ?? 'ANY'),
        tableName: f.table || null,
      }));
      const rows = (res.rows || []).map((r) => r.map(normalizeCell));
      process.stdout.write(
        JSON.stringify({
          id: req.id,
          ok: true,
          resultSets: [
            {
              columns,
              rows,
              affectedRows: res.affectedRows || 0,
              statement: req.sql,
              durationMs: 0,
            },
          ],
        }) + '\n'
      );
      return;
    }

    if (req.op === 'exec') {
      const results = await db.exec(req.sql);
      const resultSets = results.map((res) => {
        const fields = res.fields || [];
        const columns = fields.map((f) => ({
          name: f.name,
          dataType: String(f.type ?? 'ANY'),
          tableName: f.table || null,
        }));
        const rows = (res.rows || []).map((rowObj) =>
          columns.map((c) => normalizeCell(rowObj[c.name]))
        );
        return {
          columns,
          rows,
          affectedRows: res.affectedRows || 0,
          statement: req.sql,
          durationMs: 0,
        };
      });

      if (/\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|RENAME|REPLACE|CALL)\b/i.test(req.sql)) {
        await saveSnapshot();
      }

      process.stdout.write(JSON.stringify({ id: req.id, ok: true, resultSets }) + '\n');
      return;
    }

    throw new Error(`Unknown op: ${req.op}`);
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        id: req.id,
        ok: false,
        error: err && err.message ? err.message : String(err),
      }) + '\n'
    );
  }
});
