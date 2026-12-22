import React, { useMemo, useState } from 'react';
import { FileCode2, Loader2, Table2, Upload, X } from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import {
  getEngineCapabilities,
  qualifyTable,
  quoteIdent,
  sqlLiteral,
} from '../engines/sqlDialect';

export interface ImportModalProps {
  onClose: () => void;
  defaultConnectionId?: string;
  defaultSchemaName?: string;
  defaultTableName?: string;
  onSuccess?: () => void;
}

export function ImportModal({
  onClose,
  defaultConnectionId,
  defaultSchemaName,
  defaultTableName,
  onSuccess,
}: ImportModalProps) {
  const {
    connections,
    metadataByConn,
    focusedConnectionId,
    activeConnectionIds,
    executeSqlForConnection,
    openPanel,
  } = useWorkbenchStore();

  const sqlConns = connections.filter(
    (c) => getEngineCapabilities(c.engine).queryLanguage === 'sql'
  );
  const [connectionId, setConnectionId] = useState(
    defaultConnectionId || focusedConnectionId || activeConnectionIds[0] || sqlConns[0]?.id || ''
  );

  const selectedConn = connections.find((c) => c.id === connectionId);
  const connMeta = selectedConn ? metadataByConn[selectedConn.id] : undefined;
  const availableTables = useMemo(() => {
    if (!connMeta) return [] as Array<{ schema: string; name: string; columns: string[] }>;
    const list: Array<{ schema: string; name: string; columns: string[] }> = [];
    for (const s of connMeta.schemas) {
      for (const t of s.tables) {
        list.push({ schema: s.name, name: t.name, columns: t.columns.map((c) => c.name) });
      }
    }
    return list;
  }, [connMeta]);

  const [fileKind, setFileKind] = useState<'none' | 'sql' | 'tabular'>('none');
  const [fileName, setFileName] = useState('');
  const [sqlScript, setSqlScript] = useState('');
  const [sqlSchema, setSqlSchema] = useState(defaultSchemaName || '');

  const preferredSchema = useMemo(() => {
    if (defaultSchemaName) return defaultSchemaName;
    if (!connMeta || connMeta.schemas.length === 0) return '';
    return (
      connMeta.schemas.find(
        (s) => s.name === connMeta.defaultSchema && (s.tables.length > 0 || s.views.length > 0)
      )?.name ||
      connMeta.schemas.find((s) => s.tables.length > 0 || s.views.length > 0)?.name ||
      connMeta.defaultSchema ||
      connMeta.schemas[0].name
    );
  }, [defaultSchemaName, connMeta]);

  const effectiveSqlSchema =
    sqlSchema && connMeta?.schemas.some((s) => s.name === sqlSchema)
      ? sqlSchema
      : preferredSchema;

  const [targetMode, setTargetMode] = useState<'new' | 'existing'>(
    defaultTableName ? 'existing' : 'new'
  );
  const [tableName, setTableName] = useState(defaultTableName || 'imported_data');
  const [existingTargetKey, setExistingTargetKey] = useState(() => {
    if (!defaultTableName) return '';
    return defaultSchemaName ? `${defaultSchemaName}.${defaultTableName}` : defaultTableName;
  });

  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<unknown[][]>([]);
  const [importing, setImporting] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resolvedExistingTable = useMemo(() => {
    if (availableTables.length === 0) return undefined;
    return (
      availableTables.find((t) => `${t.schema}.${t.name}` === existingTargetKey) ||
      availableTables.find((t) => t.name === existingTargetKey) ||
      availableTables.find((t) => t.name === defaultTableName) ||
      availableTables[0]
    );
  }, [availableTables, existingTargetKey, defaultTableName]);

  const handleFilePick = async (file: File) => {
    setError(null);
    setProgressMsg(null);
    setFileName(file.name);
    const text = await file.text();
    const lowerName = file.name.toLowerCase();

    if (lowerName.endsWith('.sql')) {
      setFileKind('sql');
      setSqlScript(text);
      setColumns([]);
      setRows([]);
      return;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_]/g, '_');
    if (baseName && !defaultTableName) setTableName(baseName.toLowerCase());

    try {
      setFileKind('tabular');
      if (lowerName.endsWith('.json')) {
        const parsed = JSON.parse(text);
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        if (arr.length === 0) throw new Error('JSON array is empty');
        const cols = Array.from(new Set(arr.flatMap((o) => Object.keys(o))));
        setColumns(cols);
        setRows(arr.map((o) => cols.map((c) => o[c] ?? null)));
      } else {
        const delimiter = detectDelimiter(text, lowerName.endsWith('.tsv'));
        const parsed = parseDelimited(text, delimiter);
        if (parsed.length < 2) {
          throw new Error('File must have a header row and at least 1 data row');
        }
        setColumns(parsed[0].map((c, idx) => c.trim().replace(/[^a-zA-Z0-9_]/g, '_') || `col_${idx + 1}`));
        setRows(parsed.slice(1));
      }
    } catch (e) {
      setFileKind('none');
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const toSqlValue = (v: unknown) => {
    if (v === '' || v === null || v === undefined) return 'NULL';
    if (typeof v === 'number') return String(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (!isNaN(Number(v)) && String(v).trim() !== '' && !/^0\d+$/.test(String(v).trim())) {
      return String(v).trim();
    }
    return sqlLiteral(v);
  };

  const handleImport = async () => {
    const conn = connections.find((c) => c.id === connectionId);
    if (!conn) return;
    setImporting(true);
    setError(null);
    setProgressMsg(null);

    try {
      if (fileKind === 'sql') {
        if (!sqlScript.trim()) throw new Error('SQL file is empty');
        setProgressMsg(`Executing ${fileName}...`);
        const res = await executeSqlForConnection(
          conn.id,
          sqlScript,
          `Run ${fileName}`,
          effectiveSqlSchema || undefined
        );
        const updatedMeta = useWorkbenchStore.getState().metadataByConn[conn.id];
        const targetSchema =
          updatedMeta?.schemas.find(
            (s) => s.name === updatedMeta.defaultSchema && (s.tables.length > 0 || s.views.length > 0)
          )?.name ||
          updatedMeta?.schemas.find((s) => s.tables.length > 0 || s.views.length > 0)?.name ||
          updatedMeta?.defaultSchema ||
          effectiveSqlSchema;
        onSuccess?.();
        openPanel({
          panelId: `sql_import_${conn.id}_${Date.now().toString(36)}`,
          kind: 'query',
          title: fileName || 'Imported SQL',
          connectionId: conn.id,
          schema: targetSchema,
          initialSql: sqlScript,
          initialResult: res,
        });
        onClose();
        return;
      }

      if (columns.length === 0 || rows.length === 0) return;

      let targetSchema = effectiveSqlSchema || connMeta?.defaultSchema || 'public';
      let finalTable = tableName;
      let insertCols = columns;
      let colIndices = columns.map((_, i) => i);

      if (targetMode === 'existing') {
        if (!resolvedExistingTable) {
          throw new Error('No existing table selected.');
        }
        targetSchema = resolvedExistingTable.schema;
        finalTable = resolvedExistingTable.name;
        const lowerTargetMap = new Map(
          resolvedExistingTable.columns.map((c) => [c.toLowerCase(), c])
        );
        const matched: Array<{ idx: number; targetCol: string }> = [];
        columns.forEach((col, idx) => {
          const hit = lowerTargetMap.get(col.toLowerCase());
          if (hit) matched.push({ idx, targetCol: hit });
        });
        if (matched.length > 0) {
          insertCols = matched.map((m) => m.targetCol);
          colIndices = matched.map((m) => m.idx);
        } else {
          // Positional fallback up to min column count when CSV headers differ
          const limit = Math.min(columns.length, resolvedExistingTable.columns.length);
          insertCols = resolvedExistingTable.columns.slice(0, limit);
          colIndices = Array.from({ length: limit }, (_, i) => i);
        }
      } else {
        const qTbl = quoteIdent(finalTable, conn.engine);
        const colDefs = columns.map((col, idx) => {
          const sample = rows.slice(0, 50).map((r) => r[idx]).filter((v) => v !== null && v !== '');
          const allNum =
            sample.length > 0 &&
            sample.every((v) => !isNaN(Number(v)) && !/^0\d+$/.test(String(v).trim()));
          const allInt = allNum && sample.every((v) => Number.isInteger(Number(v)));
          const type = allInt ? 'INTEGER' : allNum ? 'DOUBLE PRECISION' : 'TEXT';
          return `${quoteIdent(col, conn.engine)} ${
            conn.engine.includes('sqlite') && type === 'DOUBLE PRECISION' ? 'REAL' : type
          }`;
        });
        const createSql = `CREATE TABLE ${qTbl} (\n  ${colDefs.join(',\n  ')}\n);`;
        setProgressMsg(`Creating table ${finalTable}...`);
        await executeSqlForConnection(
          conn.id,
          createSql,
          `Create ${finalTable}`,
          targetSchema || undefined
        );
      }

      const qualified =
        targetMode === 'existing' || (selectedConn && getEngineCapabilities(selectedConn.engine).supportsSchemas && targetSchema)
          ? qualifyTable(targetSchema, finalTable, conn.engine)
          : quoteIdent(finalTable, conn.engine);
      const qCols = insertCols.map((c) => quoteIdent(c, conn.engine)).join(', ');

      const BATCH_SIZE = 150;
      for (let start = 0; start < rows.length; start += BATCH_SIZE) {
        const slice = rows.slice(start, start + BATCH_SIZE);
        const tuples = slice.map(
          (r) => `(${colIndices.map((ci) => toSqlValue(r[ci])).join(', ')})`
        );
        const batchSql = `INSERT INTO ${qualified} (${qCols}) VALUES\n${tuples.join(',\n')};`;
        setProgressMsg(
          `Inserting rows ${start + 1}–${Math.min(start + slice.length, rows.length)} of ${rows.length}...`
        );
        await executeSqlForConnection(
          conn.id,
          batchSql,
          `Import ${finalTable}`,
          targetSchema || undefined
        );
      }

      onSuccess?.();
      if (!defaultTableName) {
        openPanel({
          kind: 'table_data',
          title: `${finalTable} [Data]`,
          connectionId: conn.id,
          schema: targetSchema,
          objectName: finalTable,
        });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] overflow-hidden shadow-2xl text-xs"
      >
        <div className="px-4 py-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between">
          <span className="text-sm font-semibold">Import SQL, CSV, TSV or JSON</span>
          <button
            onClick={onClose}
            className="text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className={connMeta && connMeta.schemas.length > 0 ? 'grid grid-cols-2 gap-3' : ''}>
            <div>
              <label className="block text-[var(--tp-muted)] mb-1">Target Connection</label>
              <select
                value={connectionId}
                onChange={(e) => {
                  setConnectionId(e.target.value);
                  setSqlSchema('');
                }}
                className="w-full px-2.5 py-2 rounded-md bg-[var(--tp-bg)] border border-[var(--tp-border)]"
              >
                {sqlConns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            {connMeta && connMeta.schemas.length > 0 && (
              <div>
                <label className="block text-[var(--tp-muted)] mb-1">Target Schema / DB</label>
                <select
                  value={effectiveSqlSchema}
                  onChange={(e) => setSqlSchema(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-md bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                >
                  {connMeta.schemas.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <label className="block border border-dashed border-[var(--tp-border)] bg-[var(--tp-bg)] rounded-xl p-5 text-center cursor-pointer hover:border-[var(--tp-accent)] transition">
            <Upload className="w-6 h-6 mx-auto mb-1.5" style={{ color: 'var(--tp-accent)' }} />
            <div className="font-medium text-[var(--tp-text)]">
              {fileName ? `Selected: ${fileName}` : 'Click to upload a .sql, .csv, .tsv, or .json file'}
            </div>
            <div className="text-[11px] text-[var(--tp-muted)] mt-0.5">
              SQL scripts run directly against the database; CSV/TSV/JSON load into new or existing tables.
            </div>
            <input
              type="file"
              accept=".sql,.csv,.tsv,.json,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFilePick(f);
              }}
            />
          </label>

          {fileKind === 'sql' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--tp-muted)]">
                <span className="inline-flex items-center gap-1">
                  <FileCode2 className="w-3.5 h-3.5" style={{ color: 'var(--tp-accent)' }} />
                  SQL Preview ({sqlScript.split(/\r?\n/).length} lines)
                </span>
                <span>Editable before running</span>
              </div>
              <textarea
                value={sqlScript}
                onChange={(e) => setSqlScript(e.target.value)}
                rows={8}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                className="w-full p-2.5 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono text-[11px] focus:outline-none focus:border-[var(--tp-accent)]"
              />
            </div>
          )}

          {fileKind === 'tabular' && columns.length > 0 && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-md border border-[var(--tp-border)] bg-[var(--tp-bg)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setTargetMode('new')}
                    className={`px-2.5 py-1 rounded text-[11px] ${
                      targetMode === 'new'
                        ? 'bg-[var(--tp-elevated)] text-[var(--tp-text)] font-medium'
                        : 'text-[var(--tp-muted)]'
                    }`}
                  >
                    Create New Table
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetMode('existing')}
                    disabled={availableTables.length === 0}
                    className={`px-2.5 py-1 rounded text-[11px] disabled:opacity-40 ${
                      targetMode === 'existing'
                        ? 'bg-[var(--tp-elevated)] text-[var(--tp-text)] font-medium'
                        : 'text-[var(--tp-muted)]'
                    }`}
                  >
                    Insert into Existing Table
                  </button>
                </div>
                <span className="text-emerald-400 inline-flex items-center gap-1">
                  <Table2 className="w-3.5 h-3.5" />
                  {columns.length} cols · {rows.length} rows
                </span>
              </div>

              {targetMode === 'new' ? (
                <div>
                  <label className="block text-[var(--tp-muted)] mb-1">New Table Name</label>
                  <input
                    value={tableName}
                    onChange={(e) => setTableName(e.target.value)}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full px-2.5 py-2 rounded-md bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[var(--tp-muted)] mb-1">Target Existing Table</label>
                  <select
                    value={
                      resolvedExistingTable
                        ? `${resolvedExistingTable.schema}.${resolvedExistingTable.name}`
                        : ''
                    }
                    onChange={(e) => setExistingTargetKey(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-md bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                  >
                    {availableTables.map((t) => (
                      <option key={`${t.schema}.${t.name}`} value={`${t.schema}.${t.name}`}>
                        {t.schema}.{t.name} ({t.columns.length} cols)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {progressMsg && <div className="text-[11px] text-[var(--tp-muted)]">{progressMsg}</div>}
          {error && <div className="text-rose-400 whitespace-pre-wrap">{error}</div>}
        </div>

        <div className="px-4 py-3 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
          >
            Cancel
          </button>
          {fileKind === 'sql' && sqlScript.trim() && (
            <button
              type="button"
              disabled={importing || !connectionId}
              onClick={() => {
                openPanel({
                  panelId: `sql_edit_${connectionId}_${Date.now().toString(36)}`,
                  kind: 'query',
                  title: fileName || 'Imported SQL',
                  connectionId,
                  schema: effectiveSqlSchema || undefined,
                  initialSql: sqlScript,
                });
                onClose();
              }}
              className="px-3 py-1.5 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] font-medium inline-flex items-center gap-1.5"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Open in SQL Tab
            </button>
          )}
          <button
            onClick={handleImport}
            disabled={
              importing ||
              !connectionId ||
              fileKind === 'none' ||
              (fileKind === 'sql' ? !sqlScript.trim() : columns.length === 0)
            }
            className="px-4 py-1.5 rounded-lg tp-accent-btn font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {fileKind === 'sql'
              ? 'Run & Open in SQL'
              : targetMode === 'existing'
                ? 'Insert Rows'
                : 'Create Table & Import'}
          </button>
        </div>
      </div>
    </div>
  );
}

function detectDelimiter(text: string, isTsv: boolean): string {
  if (isTsv) return '\t';
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const tabs = (firstLine.match(/\t/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const semis = (firstLine.match(/;/g) || []).length;
  if (tabs > commas && tabs > semis) return '\t';
  if (semis > commas && semis > tabs) return ';';
  return ',';
}

function parseDelimited(text: string, delimiter: string): string[][] {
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
    } else if (ch === delimiter) {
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
