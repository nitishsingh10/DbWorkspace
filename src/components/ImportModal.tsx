import React, { useState } from 'react';
import { Loader2, Upload, X } from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import { getEngineCapabilities, quoteIdent, sqlLiteral } from '../engines/sqlDialect';

export function ImportModal({ onClose }: { onClose: () => void }) {
  const {
    connections,
    focusedConnectionId,
    activeConnectionIds,
    executeSqlForConnection,
    openPanel,
  } = useWorkbenchStore();

  const sqlConns = connections.filter(
    (c) => getEngineCapabilities(c.engine).queryLanguage === 'sql'
  );
  const [connectionId, setConnectionId] = useState(
    focusedConnectionId || activeConnectionIds[0] || sqlConns[0]?.id || ''
  );
  const [tableName, setTableName] = useState('imported_data');
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<unknown[][]>([]);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFilePick = async (file: File) => {
    setError(null);
    const text = await file.text();
    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_]/g, '_');
    if (baseName) setTableName(baseName.toLowerCase());

    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        if (arr.length === 0) throw new Error('JSON array is empty');
        const cols = Array.from(new Set(arr.flatMap((o) => Object.keys(o))));
        setColumns(cols);
        setRows(arr.map((o) => cols.map((c) => o[c] ?? null)));
      } else {
        const parsed = parseCsv(text);
        if (parsed.length < 2) throw new Error('CSV must have header row and at least 1 data row');
        setColumns(parsed[0].map((c) => c.trim().replace(/[^a-zA-Z0-9_]/g, '_') || 'col'));
        setRows(parsed.slice(1));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleImport = async () => {
    const conn = connections.find((c) => c.id === connectionId);
    if (!conn || columns.length === 0 || rows.length === 0) return;
    setImporting(true);
    setError(null);
    try {
      const qTbl = quoteIdent(tableName, conn.engine);
      const colDefs = columns.map((col, idx) => {
        const sample = rows.slice(0, 30).map((r) => r[idx]).filter((v) => v !== null && v !== '');
        const allNum = sample.length > 0 && sample.every((v) => !isNaN(Number(v)));
        const allInt = allNum && sample.every((v) => Number.isInteger(Number(v)));
        const type = allInt ? 'INTEGER' : allNum ? 'DOUBLE PRECISION' : 'TEXT';
        return `${quoteIdent(col, conn.engine)} ${conn.engine.includes('sqlite') && type === 'DOUBLE PRECISION' ? 'REAL' : type}`;
      });
      const createSql = `CREATE TABLE ${qTbl} (\n  ${colDefs.join(',\n  ')}\n);`;
      const qCols = columns.map((c) => quoteIdent(c, conn.engine)).join(', ');
      const inserts = rows.slice(0, 500).map((r) => {
        const vals = r.map((v) => {
          if (v === '' || v === null || v === undefined) return 'NULL';
          if (typeof v === 'number') return String(v);
          if (!isNaN(Number(v)) && String(v).trim() !== '') return String(v);
          return sqlLiteral(v);
        });
        return `INSERT INTO ${qTbl} (${qCols}) VALUES (${vals.join(', ')});`;
      });

      await executeSqlForConnection(
        conn.id,
        `${createSql}\n${inserts.join('\n')}`,
        `Import ${tableName}`
      );

      openPanel({
        kind: 'table_data',
        title: `${tableName} [Data]`,
        connectionId: conn.id,
        objectName: tableName,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900 overflow-hidden shadow-2xl text-xs">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <span className="text-sm font-semibold">Import CSV / JSON into Table</span>
          <button onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Target Database</label>
              <select
                value={connectionId}
                onChange={(e) => setConnectionId(e.target.value)}
                className="w-full px-2.5 py-2 rounded bg-slate-950 border border-slate-800"
              >
                {sqlConns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">New Table Name</label>
              <input
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                className="w-full px-2.5 py-2 rounded bg-slate-950 border border-slate-800 font-mono"
              />
            </div>
          </div>

          <label className="block border border-dashed border-slate-700 rounded-xl p-6 text-center cursor-pointer hover:border-sky-500/60">
            <Upload className="w-6 h-6 text-sky-400 mx-auto mb-2" />
            <div className="font-medium text-slate-200">Click to select a .csv or .json file</div>
            <input
              type="file"
              accept=".csv,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFilePick(f);
              }}
            />
          </label>

          {columns.length > 0 && (
            <div className="text-emerald-400">
              Parsed {columns.length} column(s) and {rows.length} row(s) ready to import.
            </div>
          )}

          {error && <div className="text-rose-400">{error}</div>}
        </div>

        <div className="px-4 py-3 border-t border-slate-800 flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-slate-400">
            Cancel
          </button>
          <button
            onClick={handleImport}
            disabled={importing || columns.length === 0}
            className="px-4 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Create Table & Import
          </button>
        </div>
      </div>
    </div>
  );
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let curRow: string[] = [];
  let curField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        curField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        curField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      curRow.push(curField);
      curField = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      curRow.push(curField);
      if (curRow.some((x) => x !== '')) rows.push(curRow);
      curRow = [];
      curField = '';
    } else {
      curField += ch;
    }
  }
  if (curField || curRow.length > 0) {
    curRow.push(curField);
    if (curRow.some((x) => x !== '')) rows.push(curRow);
  }
  return rows;
}
