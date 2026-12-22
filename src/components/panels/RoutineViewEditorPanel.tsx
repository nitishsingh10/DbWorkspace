import React, { useEffect, useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { MSSQL, MySQL, PostgreSQL, SQLite, StandardSQL, sql as cmSql } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView } from '@codemirror/view';
import { Check, Cpu, Eye, FunctionSquare, Loader2, Play, Plus, Trash2 } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import {
  generateRoutineDdl,
  generateViewDdl,
  getEngineCapabilities,
  qualifyTable,
  sqlLiteral,
} from '../../engines/sqlDialect';
import {
  QueryExecutionResult,
  RoutineMeta,
  RoutineParam,
  WorkbenchPanelParams,
} from '../../types/workbench';

export function RoutineViewEditorPanel({ params }: { params: WorkbenchPanelParams }) {
  const {
    theme,
    connections,
    metadataByConn,
    executeSqlForConnection,
    connectToProfile,
  } = useWorkbenchStore();

  const conn = connections.find((c) => c.id === params.connectionId);
  const meta = conn ? metadataByConn[conn.id] : undefined;
  const schemaName = params.schema || meta?.defaultSchema || 'public';
  const isView = params.kind === 'view_editor';
  const routineKind = params.routineKind ?? 'function';
  const isNew = Boolean(params.isNewObject || !params.objectName);

  const schemaObj = meta?.schemas.find((s) => s.name === schemaName);

  const existingView = useMemo(
    () => (isView && !isNew ? schemaObj?.views.find((v) => v.name === params.objectName) : undefined),
    [isView, isNew, schemaObj, params.objectName]
  );

  const existingRoutine = useMemo(() => {
    if (isView || isNew) return undefined;
    const list = routineKind === 'procedure' ? schemaObj?.procedures : schemaObj?.functions;
    return list?.find((r) => r.name === params.objectName);
  }, [isView, isNew, routineKind, schemaObj, params.objectName]);

  const caps = conn ? getEngineCapabilities(conn.engine) : null;

  const [objectName, setObjectName] = useState(
    params.objectName || (isView ? 'v_new_view' : routineKind === 'function' ? 'fn_new_func' : 'sp_new_proc')
  );
  const [returnType, setReturnType] = useState(
    existingRoutine?.returnType || (caps?.sqlDialect === 'mysql' ? 'VARCHAR(255)' : 'NUMERIC')
  );
  const [language, setLanguage] = useState(
    existingRoutine?.language || (caps?.sqlDialect === 'postgresql' ? 'plpgsql' : 'SQL')
  );
  const [routineParams, setRoutineParams] = useState<RoutineParam[]>(
    existingRoutine?.parameters ?? [
      { name: 'p_input', mode: 'IN', dataType: 'INTEGER', defaultValue: null },
    ]
  );
  const [code, setCode] = useState<string>(() => {
    if (isView) {
      if (existingView?.definition) return extractSelectFromViewDef(existingView.definition);
      const sampleTbl = schemaObj?.tables[0]?.name || 'your_table';
      return `SELECT *\nFROM ${sampleTbl};`;
    }
    if (existingRoutine?.definition) return existingRoutine.definition;
    if (caps?.sqlDialect === 'postgresql') {
      return routineKind === 'procedure'
        ? `BEGIN\n  -- Stored procedure logic here\n  RAISE NOTICE 'Executed with %', p_input;\nEND;`
        : `BEGIN\n  RETURN p_input * 2;\nEND;`;
    }
    return routineKind === 'procedure'
      ? `BEGIN\n  SELECT p_input AS echo_value;\nEND`
      : `BEGIN\n  RETURN p_input * 2;\nEND`;
  });

  // Argument inputs for executing function/procedure
  const [execArgs, setExecArgs] = useState<Record<number, string>>({});
  const [execResult, setExecResult] = useState<QueryExecutionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (conn && !meta) {
      connectToProfile(conn.id).catch(() => {});
    }
  }, [conn, meta, connectToProfile]);

  useEffect(() => {
    if (existingView) {
      setObjectName(existingView.name);
      setCode(extractSelectFromViewDef(existingView.definition));
    }
  }, [existingView]);

  useEffect(() => {
    if (existingRoutine) {
      setObjectName(existingRoutine.name);
      setReturnType(existingRoutine.returnType || 'TEXT');
      setLanguage(existingRoutine.language || 'plpgsql');
      setRoutineParams(existingRoutine.parameters);
      setCode(existingRoutine.definition);
    }
  }, [existingRoutine]);

  const sqlExt = useMemo(() => {
    const d = caps?.sqlDialect;
    const dialect =
      d === 'mysql'
        ? MySQL
        : d === 'postgresql' || d === 'duckdb'
          ? PostgreSQL
          : d === 'sqlite'
            ? SQLite
            : d === 'tsql'
              ? MSSQL
              : StandardSQL;
    return cmSql({ dialect, upperCaseKeywords: true });
  }, [caps?.sqlDialect]);

  if (!conn || !caps) return <div className="p-6 text-xs text-[var(--tp-muted)]">Connection not found.</div>;

  const fullDdlPreview = isView
    ? generateViewDdl(schemaName, objectName, code, conn.engine)
    : generateRoutineDdl(
        {
          schema: schemaName,
          name: objectName,
          kind: routineKind,
          returnType: routineKind === 'function' ? returnType : null,
          language,
          definition: code,
          parameters: routineParams,
        } satisfies RoutineMeta,
        conn.engine
      );

  const handleDeploy = async () => {
    setBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      await executeSqlForConnection(
        conn.id,
        fullDdlPreview,
        `Deploy ${isView ? 'View' : routineKind} ${objectName}`
      );
      setStatusMsg(`Successfully deployed ${schemaName}.${objectName}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewOrExecute = async () => {
    setBusy(true);
    setError(null);
    try {
      let sql = '';
      if (isView) {
        sql = `${code.trim().replace(/;+\s*$/, '')} LIMIT 50;`;
      } else {
        const argLiterals = routineParams
          .filter((p) => p.mode !== 'OUT')
          .map((p, idx) => {
            const raw = execArgs[idx] ?? '';
            if (raw.trim() === '' || raw.toUpperCase() === 'NULL') return 'NULL';
            if (!isNaN(Number(raw)) && !p.dataType.toLowerCase().includes('char') && !p.dataType.toLowerCase().includes('text')) {
              return raw;
            }
            return sqlLiteral(raw);
          })
          .join(', ');

        const fullName = qualifyTable(schemaName, objectName, conn.engine);
        if (routineKind === 'function') {
          sql = `SELECT ${fullName}(${argLiterals}) AS result;`;
        } else if (caps.sqlDialect === 'tsql') {
          sql = `EXEC ${fullName} ${argLiterals};`;
        } else {
          sql = `CALL ${fullName}(${argLiterals});`;
        }
      }
      const res = await executeSqlForConnection(
        conn.id,
        sql,
        isView ? `Preview View ${objectName}` : `Execute ${routineKind} ${objectName}`
      );
      setExecResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--tp-surface)] text-[var(--tp-text)]">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          {isView ? (
            <Eye className="w-4 h-4 text-emerald-400" />
          ) : routineKind === 'function' ? (
            <FunctionSquare className="w-4 h-4 text-violet-400" />
          ) : (
            <Cpu className="w-4 h-4 text-pink-400" />
          )}
          <span className="text-xs font-mono text-[var(--tp-muted)]">{schemaName}.</span>
          <input
            value={objectName}
            onChange={(e) => setObjectName(e.target.value)}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            className="px-2.5 py-1 text-sm font-semibold rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)]"
          />

          {!isView && (
            <>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="px-2 py-1 text-xs rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)]"
              >
                <option value="plpgsql">PL/pgSQL</option>
                <option value="sql">SQL</option>
                <option value="T-SQL">T-SQL</option>
                <option value="DuckDB Macro">DuckDB Macro</option>
              </select>
              {routineKind === 'function' && (
                <div className="flex items-center gap-1 text-xs">
                  <span className="text-[var(--tp-muted)]">RETURNS</span>
                  <input
                    value={returnType}
                    onChange={(e) => setReturnType(e.target.value)}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-28 px-2 py-1 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
                  />
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handlePreviewOrExecute}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 inline-flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            {isView ? 'Preview View' : `Run ${routineKind === 'function' ? 'Function' : 'Procedure'}`}
          </button>
          <button
            onClick={handleDeploy}
            disabled={busy}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium tp-accent-btn inline-flex items-center gap-1.5"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            Deploy / Save
          </button>
        </div>
      </div>

      {/* Parameters builder for routines (when editing body or creating new) */}
      {!isView && !/^CREATE\s+/i.test(code.trim()) && (
        <div className="px-4 py-2 border-b border-[var(--tp-border)] bg-[var(--tp-bg)]/50 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--tp-muted)]">Parameters</span>
            <button
              onClick={() =>
                setRoutineParams((p) => [
                  ...p,
                  { name: `p_arg_${p.length + 1}`, mode: 'IN', dataType: 'TEXT', defaultValue: null },
                ])
              }
              className="hover:underline inline-flex items-center gap-1"
              style={{ color: 'var(--tp-accent)' }}
            >
              <Plus className="w-3 h-3" /> Add Parameter
            </button>
          </div>
          {routineParams.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {routineParams.map((p, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-1.5 px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)]"
                >
                  <select
                    value={p.mode}
                    onChange={(e) =>
                      setRoutineParams((prev) =>
                        prev.map((x, j) => (j === idx ? { ...x, mode: e.target.value } : x))
                      )
                    }
                    className="bg-transparent text-amber-400 font-semibold focus:outline-none"
                  >
                    <option value="IN">IN</option>
                    <option value="OUT">OUT</option>
                    <option value="INOUT">INOUT</option>
                  </select>
                  <input
                    value={p.name}
                    onChange={(e) =>
                      setRoutineParams((prev) =>
                        prev.map((x, j) => (j === idx ? { ...x, name: e.target.value } : x))
                      )
                    }
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-24 bg-transparent font-mono focus:outline-none"
                  />
                  <input
                    value={p.dataType}
                    onChange={(e) =>
                      setRoutineParams((prev) =>
                        prev.map((x, j) => (j === idx ? { ...x, dataType: e.target.value } : x))
                      )
                    }
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-24 bg-transparent font-mono focus:outline-none"
                    style={{ color: 'var(--tp-accent)' }}
                  />
                  <button
                    onClick={() =>
                      setRoutineParams((prev) => prev.filter((_, j) => j !== idx))
                    }
                    className="text-[var(--tp-muted)] hover:text-rose-400"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {statusMsg && (
        <div className="px-4 py-1.5 bg-emerald-500/10 border-b border-emerald-500/30 text-xs text-emerald-400">
          ✓ {statusMsg}
        </div>
      )}
      {error && (
        <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 text-xs font-mono text-rose-400">
          {error}
        </div>
      )}

      {/* CodeMirror SQL Body Editor */}
      <div className="flex-1 min-h-[180px] border-b border-[var(--tp-border)] overflow-hidden tp-code-editor">
        <CodeMirror
          value={code}
          height="100%"
          className="h-full"
          theme={theme === 'dark' ? oneDark : 'light'}
          extensions={[
            sqlExt,
            EditorView.contentAttributes.of({
              autocorrect: 'off',
              autocapitalize: 'off',
              autocomplete: 'off',
              spellcheck: 'false',
            }),
          ]}
          onChange={(v) => setCode(v)}
        />
      </div>

      {/* Bottom Runner / Preview Result */}
      <div className="h-52 flex flex-col bg-[var(--tp-bg)]">
        <div className="px-3 py-1.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[var(--tp-text)]">
            {isView ? 'View Preview Output' : 'Interactive Routine Runner'}
          </span>
          {!isView && routineParams.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              {routineParams
                .filter((p) => p.mode !== 'OUT')
                .map((p, idx) => (
                  <label
                    key={idx}
                    className="flex items-center gap-1 text-[11px] text-[var(--tp-muted)]"
                  >
                    <span>{p.name || `arg${idx + 1}`}:</span>
                    <input
                      value={execArgs[idx] ?? ''}
                      onChange={(e) =>
                        setExecArgs((prev) => ({ ...prev, [idx]: e.target.value }))
                      }
                      placeholder={p.dataType}
                      autoCorrect="off"
                      autoCapitalize="off"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-24 px-2 py-0.5 rounded bg-[var(--tp-surface)] border border-[var(--tp-border)] font-mono text-[var(--tp-text)]"
                    />
                  </label>
                ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-auto text-xs font-mono">
          {!execResult ? (
            <div className="p-4 text-[var(--tp-muted)]">
              Click <strong>{isView ? 'Preview View' : 'Run'}</strong> above to test execution.
            </div>
          ) : execResult.resultSets[0]?.columns.length ? (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-[var(--tp-elevated)] border-b border-[var(--tp-border)]">
                <tr>
                  {execResult.resultSets[0].columns.map((c, i) => (
                    <th key={i} className="px-3 py-1.5 border-r border-[var(--tp-border)]">
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--tp-border)]/60">
                {execResult.resultSets[0].rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((cell, ci) => (
                      <td key={ci} className="px-3 py-1.5 border-r border-[var(--tp-border)]/60">
                        {cell === null ? 'NULL' : String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-4 space-y-1 text-emerald-400">
              {execResult.messages.map((m, i) => (
                <div key={i}>✓ {m}</div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function extractSelectFromViewDef(def: string): string {
  const m = def.match(/\bAS\b\s+([\s\S]+)$/i);
  return m ? m[1].trim() : def;
}
