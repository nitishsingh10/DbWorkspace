import React, { useEffect, useMemo, useRef, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import {
  MSSQL,
  MySQL,
  PostgreSQL,
  SQLDialect,
  SQLite,
  StandardSQL,
  sql as cmSql,
} from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap, tooltips } from '@codemirror/view';
import { format as formatSql } from 'sql-formatter';
import { open as openFileDialog, save as saveFileDialog } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import {
  BookmarkPlus,
  Braces,
  ChevronDown,
  Download,
  FileUp,
  Gauge,
  Loader2,
  Play,
  PlayCircle,
  Save,
  Table2,
  Wand2,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { getEngineCapabilities, sqlLiteral } from '../../engines/sqlDialect';
import { isTauriEnv } from '../../engines/storageBridge';
import {
  createDocumentCompletionSource,
  createKvCompletionSource,
  createSqlContextCompletionSource,
} from '../../utils/sqlAutocomplete';
import { QueryExecutionResult, ResultSet, WorkbenchPanelParams } from '../../types/workbench';
import { EngineIcon } from '../EngineBadge';

export function QueryWindowPanel({ params }: { params: WorkbenchPanelParams }) {
  const {
    theme,
    connections,
    activeConnectionIds,
    metadataByConn,
    savedQueries,
    executeSqlForConnection,
    saveQueryBookmark,
    connectToProfile,
    refreshSchema,
  } = useWorkbenchStore();

  const [connectionId, setConnectionId] = useState(
    params.connectionId || connections[0]?.id || ''
  );
  const activeConn = connections.find((c) => c.id === connectionId) ?? connections[0];
  const caps = activeConn ? getEngineCapabilities(activeConn.engine) : null;
  const meta = activeConn ? metadataByConn[activeConn.id] : undefined;

  const preferredSchemaFromMeta = useMemo(() => {
    if (!meta || meta.schemas.length === 0) return '';
    return (
      meta.schemas.find((s) => s.name === meta.defaultSchema && (s.tables.length > 0 || s.views.length > 0))?.name ||
      meta.schemas.find((s) => s.tables.length > 0 || s.views.length > 0)?.name ||
      meta.defaultSchema ||
      meta.schemas[0].name
    );
  }, [meta]);

  const [selectedSchema, setSelectedSchema] = useState<string>(params.schema || '');

  useEffect(() => {
    if (!meta || meta.schemas.length === 0) return;
    setSelectedSchema((cur) => {
      if (cur && meta.schemas.some((s) => s.name === cur)) return cur;
      if (params.schema && meta.schemas.some((s) => s.name === params.schema)) return params.schema;
      return preferredSchemaFromMeta;
    });
  }, [meta, params.schema, preferredSchemaFromMeta]);

  const [sqlText, setSqlText] = useState<string>(
    params.initialSql ??
      (activeConn?.engine === 'embedded_document' || activeConn?.engine === 'mongo'
        ? 'show collections;'
        : activeConn?.engine === 'embedded_kv' || activeConn?.engine === 'redis'
          ? 'PING'
          : '')
  );
  const [selectedText, setSelectedText] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QueryExecutionResult | null>(params.initialResult ?? null);
  const [activeResultIdx, setActiveResultIdx] = useState(() => {
    const idx = params.initialResult?.resultSets.findIndex((r) => r.columns.length > 0) ?? -1;
    return idx >= 0 ? idx : 0;
  });
  const [viewMode, setViewMode] = useState<'grid' | 'json'>('grid');
  const [resultFilter, setResultFilter] = useState('');
  const [bookmarksOpen, setBookmarksOpen] = useState(false);

  const runRef = useRef<(mode: 'selection' | 'all' | 'explain') => void>(() => {});

  useEffect(() => {
    if (activeConn && activeConnectionIds.includes(activeConn.id) && !meta) {
      refreshSchema(activeConn.id).catch(() => {});
    }
  }, [activeConn, activeConnectionIds, meta, refreshSchema]);

  const sqlExtension = useMemo(() => {
    const d = caps?.sqlDialect;
    const baseDialect =
      d === 'mysql'
        ? MySQL
        : d === 'postgresql' || d === 'duckdb'
          ? PostgreSQL
          : d === 'sqlite'
            ? SQLite
            : d === 'tsql'
              ? MSSQL
              : StandardSQL;

    const ciDialect = SQLDialect.define({
      ...baseDialect.spec,
      caseInsensitiveIdentifiers: true,
    });

    const tooltipExt = tooltips({
      position: 'fixed',
      parent: typeof document !== 'undefined' ? document.body : undefined,
    });

    const noAutocorrectExt = EditorView.contentAttributes.of({
      autocorrect: 'off',
      autocapitalize: 'off',
      autocomplete: 'off',
      spellcheck: 'false',
    });

    if (caps?.queryLanguage === 'document') {
      return [
        noAutocorrectExt,
        tooltipExt,
        cmSql({ dialect: ciDialect, upperCaseKeywords: true }),
        ciDialect.language.data.of({
          autocomplete: createDocumentCompletionSource(meta),
        }),
      ];
    }

    if (caps?.queryLanguage === 'kv') {
      return [
        noAutocorrectExt,
        tooltipExt,
        cmSql({ dialect: ciDialect, upperCaseKeywords: true }),
        ciDialect.language.data.of({
          autocomplete: createKvCompletionSource(),
        }),
      ];
    }

    return [
      noAutocorrectExt,
      tooltipExt,
      cmSql({ dialect: ciDialect, upperCaseKeywords: true }),
      ciDialect.language.data.of({
        autocomplete: createSqlContextCompletionSource(
          meta,
          activeConn?.engine,
          selectedSchema || preferredSchemaFromMeta
        ),
      }),
    ];
  }, [
    meta,
    caps?.sqlDialect,
    caps?.queryLanguage,
    activeConn?.engine,
    selectedSchema,
    preferredSchemaFromMeta,
  ]);

  const handleRun = async (mode: 'selection' | 'all' | 'explain') => {
    if (!activeConn) return;
    let toRun = mode === 'selection' && selectedText.trim() ? selectedText : sqlText;
    if (!toRun.trim()) return;
    if (mode === 'explain') {
      const prefix =
        activeConn.engine === 'embedded_sqlite' || activeConn.engine === 'sqlite'
          ? 'EXPLAIN QUERY PLAN '
          : activeConn.engine === 'embedded_postgres' || activeConn.engine === 'postgres'
            ? 'EXPLAIN ANALYZE '
            : 'EXPLAIN ';
      toRun = `${prefix}${toRun.trim()}`;
    }

    setRunning(true);
    setError(null);
    try {
      const res = await executeSqlForConnection(
        activeConn.id,
        toRun,
        mode === 'explain' ? 'Explain' : 'Query',
        selectedSchema || undefined
      );
      setResult(res);
      const firstRowIdx = res.resultSets.findIndex((r) => r.columns.length > 0);
      setActiveResultIdx(firstRowIdx >= 0 ? firstRowIdx : 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  runRef.current = handleRun;

  const shortcutExt = useMemo(
    () =>
      keymap.of([
        {
          key: 'Mod-Enter',
          run: () => {
            runRef.current('selection');
            return true;
          },
        },
        {
          key: 'Mod-Shift-Enter',
          run: () => {
            runRef.current('all');
            return true;
          },
        },
      ]),
    []
  );

  const handleFormat = () => {
    if (!caps || caps.queryLanguage !== 'sql') return;
    try {
      const lang =
        caps.sqlDialect === 'mysql'
          ? 'mysql'
          : caps.sqlDialect === 'postgresql'
            ? 'postgresql'
            : caps.sqlDialect === 'sqlite'
              ? 'sqlite'
              : caps.sqlDialect === 'tsql'
                ? 'transactsql'
                : 'sql';
      setSqlText(formatSql(sqlText, { language: lang, tabWidth: 2 }));
    } catch {
      // ignore unformattable custom blocks
    }
  };

  const handleOpenSqlFile = async () => {
    if (isTauriEnv()) {
      const file = await openFileDialog({
        multiple: false,
        filters: [{ name: 'SQL Scripts', extensions: ['sql', 'txt'] }],
      });
      if (typeof file === 'string') {
        const text = await invoke<string>('read_text_file', { path: file });
        setSqlText(text);
      }
    } else {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.sql,.txt';
      input.onchange = async () => {
        const f = input.files?.[0];
        if (f) setSqlText(await f.text());
      };
      input.click();
    }
  };

  const handleSaveSqlFile = async () => {
    if (isTauriEnv()) {
      const path = await saveFileDialog({
        defaultPath: 'query.sql',
        filters: [{ name: 'SQL Scripts', extensions: ['sql'] }],
      });
      if (path) {
        await invoke('write_text_file', { path, content: sqlText });
      }
    } else {
      downloadText('query.sql', sqlText, 'text/sql');
    }
  };

  const handleBookmark = async () => {
    const name = window.prompt('Save query as:', `Query ${savedQueries.length + 1}`);
    if (!name) return;
    await saveQueryBookmark({
      id: `sq_${Date.now().toString(36)}`,
      name,
      sql: sqlText,
      connectionId: activeConn?.id,
      updatedAt: new Date().toISOString(),
    });
  };

  const currentResultSet: ResultSet | undefined = result?.resultSets[activeResultIdx];

  const filteredRows = useMemo(() => {
    if (!currentResultSet) return [];
    const q = resultFilter.trim().toLowerCase();
    if (!q) return currentResultSet.rows;
    return currentResultSet.rows.filter((row) =>
      row.some((cell) => String(cell ?? '').toLowerCase().includes(q))
    );
  }, [currentResultSet, resultFilter]);

  const exportResult = (fmt: 'csv' | 'json' | 'sql') => {
    if (!currentResultSet) return;
    const cols = currentResultSet.columns.map((c) => c.name);
    if (fmt === 'json') {
      const objs = filteredRows.map((row) =>
        Object.fromEntries(cols.map((c, idx) => [c, row[idx]]))
      );
      downloadText('result.json', JSON.stringify(objs, null, 2), 'application/json');
    } else if (fmt === 'csv') {
      const escapeCsv = (v: unknown) => {
        if (v === null || v === undefined) return '';
        const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = [
        cols.map(escapeCsv).join(','),
        ...filteredRows.map((r) => r.map(escapeCsv).join(',')),
      ];
      downloadText('result.csv', lines.join('\n'), 'text/csv');
    } else {
      const lines = filteredRows.map(
        (r) =>
          `INSERT INTO exported_table (${cols.join(', ')}) VALUES (${r.map(sqlLiteral).join(', ')});`
      );
      downloadText('export.sql', lines.join('\n'), 'text/sql');
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--tp-surface)] text-[var(--tp-text)]">
      {/* Toolbar */}
      <div className="px-3 py-1.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center gap-1.5 px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]">
            {activeConn && <EngineIcon engine={activeConn.engine} className="w-3.5 h-3.5" />}
            <select
              value={connectionId}
              onChange={async (e) => {
                const nextId = e.target.value;
                setConnectionId(nextId);
                setSelectedSchema('');
                await connectToProfile(nextId).catch(() => {});
              }}
              className="text-xs font-medium bg-transparent focus:outline-none max-w-[180px]"
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id} className="bg-[var(--tp-surface)]">
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {caps?.supportsSchemas && meta && meta.schemas.length > 0 && (
            <div
              className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
              title="Active Schema / Database"
            >
              <span className="text-[10px] text-[var(--tp-muted)]">DB:</span>
              <select
                value={selectedSchema || preferredSchemaFromMeta}
                onChange={(e) => setSelectedSchema(e.target.value)}
                className="text-xs font-mono bg-transparent focus:outline-none max-w-[140px]"
              >
                {meta.schemas.map((s) => (
                  <option key={s.name} value={s.name} className="bg-[var(--tp-surface)]">
                    {s.name}
                    {s.tables.length > 0 ? ` (${s.tables.length})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            onClick={() => handleRun('selection')}
            disabled={running || !activeConn}
            className="px-2.5 py-1 rounded-md tp-accent-btn font-medium inline-flex items-center gap-1 disabled:opacity-50"
            title="Run Current / Selected (⌘Enter)"
          >
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {selectedText.trim() ? 'Run Selection' : 'Run'}
          </button>

          <button
            onClick={() => handleRun('all')}
            disabled={running || !activeConn}
            className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
            title="Run All (⌘⇧Enter)"
          >
            <PlayCircle className="w-3.5 h-3.5" /> Run All
          </button>

          {caps?.supportsExplain && (
            <button
              onClick={() => handleRun('explain')}
              disabled={running || !activeConn}
              className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
            >
              <Gauge className="w-3.5 h-3.5" /> Explain
            </button>
          )}

          {caps?.queryLanguage === 'sql' && (
            <button
              onClick={handleFormat}
              className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
            >
              <Wand2 className="w-3.5 h-3.5" /> Format
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 relative">
          {savedQueries.length > 0 && (
            <div className="relative">
              <button
                onClick={() => setBookmarksOpen((v) => !v)}
                className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
              >
                Saved ({savedQueries.length}) <ChevronDown className="w-3 h-3" />
              </button>
              {bookmarksOpen && (
                <div className="absolute right-0 mt-1 w-56 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] shadow-xl z-30 py-1 max-h-60 overflow-y-auto">
                  {savedQueries.map((sq) => (
                    <button
                      key={sq.id}
                      onClick={() => {
                        setSqlText(sq.sql);
                        setBookmarksOpen(false);
                      }}
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-[var(--tp-elevated)] truncate"
                    >
                      {sq.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            onClick={handleBookmark}
            title="Bookmark Query"
            className="p-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)]"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleOpenSqlFile}
            title="Open .sql"
            className="p-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)]"
          >
            <FileUp className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleSaveSqlFile}
            title="Save .sql"
            className="p-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)]"
          >
            <Save className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Editor */}
      <div className="h-[44%] min-h-[140px] border-b border-[var(--tp-border)] tp-code-editor">
        <CodeMirror
          value={sqlText}
          height="100%"
          className="h-full"
          theme={theme === 'dark' ? oneDark : 'light'}
          basicSetup={{ autocompletion: true }}
          extensions={[sqlExtension, shortcutExt]}
          onChange={(val) => setSqlText(val)}
          onUpdate={(update) => {
            const sel = update.state.selection.main;
            if (sel.from !== sel.to) {
              setSelectedText(update.state.sliceDoc(sel.from, sel.to));
            } else if (selectedText) {
              setSelectedText('');
            }
          }}
        />
      </div>

      {/* Results Area */}
      <div className="flex-1 min-h-0 flex flex-col">
        {error && (
          <div className="p-3 bg-rose-500/10 border-b border-rose-500/30 text-xs font-mono text-rose-400 whitespace-pre-wrap">
            {error}
          </div>
        )}

        {!result && !error && (
          <div className="flex-1 flex items-center justify-center text-xs text-[var(--tp-muted)]">
            Press <kbd className="mx-1 px-1.5 py-0.5 rounded border border-[var(--tp-border)]">⌘+Enter</kbd> to run query · Type or press{' '}
            <kbd className="mx-1 px-1.5 py-0.5 rounded border border-[var(--tp-border)]">Ctrl+Space</kbd> for SQL autocomplete.
          </div>
        )}

        {result && (
          <>
            <div className="px-3 py-1.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1 overflow-x-auto">
                {result.resultSets.map((rs, idx) => (
                  <button
                    key={idx}
                    onClick={() => setActiveResultIdx(idx)}
                    className={`px-2 py-0.5 rounded font-medium whitespace-nowrap ${
                      activeResultIdx === idx
                        ? 'tp-accent-soft border'
                        : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
                    }`}
                  >
                    {rs.columns.length > 0
                      ? `Result ${idx + 1} (${rs.rows.length})`
                      : `Stmt ${idx + 1} (${rs.affectedRows})`}
                  </button>
                ))}
                <span className="ml-2 text-[11px] text-[var(--tp-muted)]">
                  {result.totalDurationMs} ms
                </span>
              </div>

              {currentResultSet && currentResultSet.columns.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <input
                    value={resultFilter}
                    onChange={(e) => setResultFilter(e.target.value)}
                    placeholder="Filter..."
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="px-2 py-0.5 text-xs rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] w-32"
                  />

                  <div className="flex items-center rounded border border-[var(--tp-border)] overflow-hidden">
                    <button
                      onClick={() => setViewMode('grid')}
                      className={`px-2 py-1 ${viewMode === 'grid' ? 'tp-accent-soft' : 'text-[var(--tp-muted)]'}`}
                      title="Grid"
                    >
                      <Table2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setViewMode('json')}
                      className={`px-2 py-1 ${viewMode === 'json' ? 'tp-accent-soft' : 'text-[var(--tp-muted)]'}`}
                      title="JSON"
                    >
                      <Braces className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    onClick={() => exportResult('csv')}
                    className="px-2 py-0.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1 text-[11px]"
                  >
                    <Download className="w-3 h-3" /> CSV
                  </button>
                  <button
                    onClick={() => exportResult('json')}
                    className="px-2 py-0.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] text-[11px]"
                  >
                    JSON
                  </button>
                  <button
                    onClick={() => exportResult('sql')}
                    className="px-2 py-0.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] text-[11px]"
                  >
                    SQL
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto">
              {!currentResultSet || currentResultSet.columns.length === 0 ? (
                <div className="p-4 space-y-1 text-xs font-mono text-[var(--tp-muted)]">
                  {result.messages.map((m, i) => (
                    <div key={i} className="text-emerald-400">
                      {m}
                    </div>
                  ))}
                </div>
              ) : viewMode === 'json' ? (
                <pre className="p-4 text-xs font-mono whitespace-pre-wrap">
                  {JSON.stringify(
                    filteredRows.map((r) =>
                      Object.fromEntries(
                        currentResultSet.columns.map((c, i) => [c.name, r[i]])
                      )
                    ),
                    null,
                    2
                  )}
                </pre>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[var(--tp-elevated)] z-10 border-b border-[var(--tp-border)]">
                    <tr>
                      <th className="px-2 py-1.5 text-[10px] text-[var(--tp-muted)] font-mono w-10 border-r border-[var(--tp-border)]">
                        #
                      </th>
                      {currentResultSet.columns.map((col, ci) => (
                        <th
                          key={ci}
                          className="px-2.5 py-1.5 font-semibold border-r border-[var(--tp-border)] whitespace-nowrap"
                        >
                          <div>{col.name}</div>
                          <div className="text-[10px] font-normal font-mono text-[var(--tp-muted)]">
                            {col.dataType}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--tp-border)] font-mono">
                    {filteredRows.map((row, ri) => (
                      <tr key={ri} className="hover:bg-blue-500/5">
                        <td className="px-2 py-1 text-[10px] text-[var(--tp-muted)] border-r border-[var(--tp-border)]">
                          {ri + 1}
                        </td>
                        {row.map((cell, ci) => (
                          <td
                            key={ci}
                            className="px-2.5 py-1 border-r border-[var(--tp-border)] max-w-xs truncate"
                            title={formatCellDisplay(cell)}
                          >
                            {cell === null || cell === undefined ? (
                              <span className="italic text-[var(--tp-muted)] text-[11px]">NULL</span>
                            ) : typeof cell === 'boolean' ? (
                              <span className={cell ? 'text-emerald-400' : 'text-amber-400'}>
                                {String(cell)}
                              </span>
                            ) : (
                              formatCellDisplay(cell)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function formatCellDisplay(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
