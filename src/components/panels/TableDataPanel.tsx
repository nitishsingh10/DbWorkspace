import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import {
  getEngineCapabilities,
  qualifyTable,
  quoteIdent,
  sqlLiteral,
} from '../../engines/sqlDialect';
import { ResultSet, TableMeta, WorkbenchPanelParams } from '../../types/workbench';
import { TableDesignerPanel } from './TableDesignerPanel';

interface PendingInsert {
  tempId: string;
  values: Record<string, unknown>;
}

export function TableDataPanel({ params }: { params: WorkbenchPanelParams }) {
  const {
    connections,
    metadataByConn,
    executeSqlForConnection,
    connectToProfile,
  } = useWorkbenchStore();

  const conn = connections.find((c) => c.id === params.connectionId);
  const meta = conn ? metadataByConn[conn.id] : undefined;
  const schemaName = params.schema || meta?.defaultSchema || 'public';
  const tableName = params.objectName || '';

  const [tabMode, setTabMode] = useState<'data' | 'structure'>('data');

  const tableMeta: TableMeta | undefined = useMemo(() => {
    const schema = meta?.schemas.find((s) => s.name === schemaName);
    return schema?.tables.find((t) => t.name === tableName);
  }, [meta, schemaName, tableName]);

  const isView = useMemo(() => {
    const schema = meta?.schemas.find((s) => s.name === schemaName);
    return Boolean(schema?.views.some((v) => v.name === tableName) && !tableMeta);
  }, [meta, schemaName, tableName, tableMeta]);

  const pkCols = useMemo(
    () => (tableMeta ? tableMeta.columns.filter((c) => c.isPrimaryKey).map((c) => c.name) : []),
    [tableMeta]
  );

  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(100);
  const [whereClause, setWhereClause] = useState('');
  const [appliedWhere, setAppliedWhere] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultSet, setResultSet] = useState<ResultSet | null>(null);

  const [editedCells, setEditedCells] = useState<Record<string, Record<number, unknown>>>({});
  const [deletedRowIndices, setDeletedRowIndices] = useState<Set<number>>(new Set());
  const [insertedRows, setInsertedRows] = useState<PendingInsert[]>([]);
  const [editingTarget, setEditingTarget] = useState<{
    kind: 'existing' | 'insert';
    rowKey: string | number;
    colIdx: number;
    colName: string;
    draftVal: string;
  } | null>(null);

  const [reviewSql, setReviewSql] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const loadRows = useCallback(async () => {
    if (!conn || !tableName) return;
    setLoading(true);
    setError(null);
    try {
      const caps = getEngineCapabilities(conn.engine);
      const full = qualifyTable(schemaName, tableName, conn.engine);
      const whereSql = appliedWhere.trim() ? ` WHERE ${appliedWhere.trim()}` : '';
      const orderSql = sortCol
        ? ` ORDER BY ${quoteIdent(sortCol, conn.engine)} ${sortDir}`
        : '';
      const offset = page * pageSize;

      let sql: string;
      if (caps.sqlDialect === 'tsql') {
        const effectiveOrder = orderSql || ' ORDER BY (SELECT NULL)';
        sql = `SELECT * FROM ${full}${whereSql}${effectiveOrder} OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY;`;
      } else {
        sql = `SELECT * FROM ${full}${whereSql}${orderSql} LIMIT ${pageSize} OFFSET ${offset};`;
      }

      const res = await executeSqlForConnection(conn.id, sql, `Fetch ${tableName}`);
      setResultSet(res.resultSets[0] ?? null);
      setEditedCells({});
      setDeletedRowIndices(new Set());
      setInsertedRows([]);
      setEditingTarget(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [conn, schemaName, tableName, appliedWhere, sortCol, sortDir, page, pageSize, executeSqlForConnection]);

  useEffect(() => {
    if (!conn) return;
    if (!meta) {
      connectToProfile(conn.id).then(() => loadRows()).catch(() => {});
    } else if (tabMode === 'data') {
      loadRows();
    }
  }, [conn?.id, schemaName, tableName, appliedWhere, sortCol, sortDir, page, pageSize, tabMode]);

  const columns = useMemo(() => {
    if (resultSet && resultSet.columns.length > 0) return resultSet.columns;
    if (tableMeta) {
      return tableMeta.columns.map((c) => ({
        name: c.name,
        dataType: c.dataType,
        tableName,
      }));
    }
    return [];
  }, [resultSet, tableMeta, tableName]);

  const rows = resultSet?.rows ?? [];

  const pendingChangeCount =
    Object.keys(editedCells).length + deletedRowIndices.size + insertedRows.length;

  const parseInputToTyped = (raw: string, dataType: string): unknown => {
    const dt = dataType.toLowerCase();
    if (dt.includes('bool')) {
      if (raw.toLowerCase() === 'true' || raw === '1') return true;
      if (raw.toLowerCase() === 'false' || raw === '0') return false;
    }
    if (
      (dt.includes('int') ||
        dt.includes('serial') ||
        dt.includes('numeric') ||
        dt.includes('decimal') ||
        dt.includes('float') ||
        dt.includes('double') ||
        dt.includes('real')) &&
      raw.trim() !== '' &&
      !isNaN(Number(raw))
    ) {
      return Number(raw);
    }
    if (dt.includes('json')) {
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    return raw;
  };

  const commitCellDraft = (setNull = false) => {
    if (!editingTarget) return;
    const colMeta = columns[editingTarget.colIdx];
    const nextVal = setNull
      ? null
      : parseInputToTyped(editingTarget.draftVal, colMeta?.dataType || '');

    if (editingTarget.kind === 'existing') {
      const rIdx = Number(editingTarget.rowKey);
      const origVal = rows[rIdx]?.[editingTarget.colIdx];
      setEditedCells((prev) => {
        const rowEdits = { ...(prev[rIdx] ?? {}) };
        if (JSON.stringify(origVal) === JSON.stringify(nextVal)) {
          delete rowEdits[editingTarget.colIdx];
        } else {
          rowEdits[editingTarget.colIdx] = nextVal;
        }
        const next = { ...prev };
        if (Object.keys(rowEdits).length === 0) delete next[rIdx];
        else next[rIdx] = rowEdits;
        return next;
      });
    } else {
      const tempId = String(editingTarget.rowKey);
      setInsertedRows((prev) =>
        prev.map((ins) =>
          ins.tempId === tempId
            ? { ...ins, values: { ...ins.values, [editingTarget.colName]: nextVal } }
            : ins
        )
      );
    }
    setEditingTarget(null);
  };

  const handleAddRow = () => {
    const defaults: Record<string, unknown> = {};
    for (const c of columns) {
      const tm = tableMeta?.columns.find((x) => x.name === c.name);
      if (tm?.isAutoIncrement) continue;
      defaults[c.name] = null;
    }
    setInsertedRows((prev) => [
      ...prev,
      { tempId: `ins_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, values: defaults },
    ]);
  };

  const buildPendingSql = (): string => {
    if (!conn) return '';
    const full = qualifyTable(schemaName, tableName, conn.engine);
    const statements: string[] = [];

    const buildWhereForRow = (row: unknown[]) => {
      if (pkCols.length > 0) {
        return pkCols
          .map((pk) => {
            const ci = columns.findIndex((c) => c.name === pk);
            const v = row[ci];
            return v === null || v === undefined
              ? `${quoteIdent(pk, conn.engine)} IS NULL`
              : `${quoteIdent(pk, conn.engine)} = ${sqlLiteral(v)}`;
          })
          .join(' AND ');
      }
      return columns
        .map((c, ci) => {
          const v = row[ci];
          return v === null || v === undefined
            ? `${quoteIdent(c.name, conn.engine)} IS NULL`
            : `${quoteIdent(c.name, conn.engine)} = ${sqlLiteral(v)}`;
        })
        .join(' AND ');
    };

    for (const rIdx of deletedRowIndices) {
      const row = rows[rIdx];
      if (!row) continue;
      statements.push(`DELETE FROM ${full} WHERE ${buildWhereForRow(row)};`);
    }

    for (const [rIdxStr, colEdits] of Object.entries(editedCells)) {
      const rIdx = Number(rIdxStr);
      if (deletedRowIndices.has(rIdx)) continue;
      const row = rows[rIdx];
      if (!row) continue;
      const setPairs = Object.entries(colEdits).map(
        ([ciStr, newVal]) =>
          `${quoteIdent(columns[Number(ciStr)].name, conn.engine)} = ${sqlLiteral(newVal)}`
      );
      if (setPairs.length > 0) {
        statements.push(
          `UPDATE ${full} SET ${setPairs.join(', ')} WHERE ${buildWhereForRow(row)};`
        );
      }
    }

    for (const ins of insertedRows) {
      const entries = Object.entries(ins.values).filter(([_, v]) => v !== undefined);
      if (entries.length === 0) {
        statements.push(`INSERT INTO ${full} DEFAULT VALUES;`);
      } else {
        const colNames = entries.map(([k]) => quoteIdent(k, conn.engine)).join(', ');
        const vals = entries.map(([_, v]) => sqlLiteral(v)).join(', ');
        statements.push(`INSERT INTO ${full} (${colNames}) VALUES (${vals});`);
      }
    }

    return statements.join('\n');
  };

  const handleApplyConfirm = async () => {
    if (!conn || !reviewSql) return;
    setApplying(true);
    setError(null);
    try {
      await executeSqlForConnection(conn.id, reviewSql, `Apply ${tableName}`);
      setReviewSql(null);
      await loadRows();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  };

  const exportCsv = () => {
    if (!columns.length) return;
    const esc = (v: unknown) => {
      if (v === null || v === undefined) return '';
      const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [
      columns.map((c) => esc(c.name)).join(','),
      ...rows.map((r) => r.map(esc).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tableName}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!conn) return <div className="p-6 text-xs text-[var(--tp-muted)]">Connection not found.</div>;

  return (
    <div className="h-full flex flex-col bg-[var(--tp-surface)] text-[var(--tp-text)]">
      {tabMode === 'structure' && !isView ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <TableDesignerPanel params={params} />
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div className="px-3 py-1.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
              <Filter className="w-3.5 h-3.5 text-[var(--tp-muted)]" />
              <input
                value={whereClause}
                onChange={(e) => setWhereClause(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setPage(0);
                    setAppliedWhere(whereClause);
                  }
                }}
                placeholder="Filter (SQL WHERE, e.g. id > 0)"
                className="flex-1 max-w-md px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono text-xs focus:outline-none focus:border-blue-500"
              />
              <button
                onClick={() => {
                  setPage(0);
                  setAppliedWhere(whereClause);
                }}
                className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)]"
              >
                Apply
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {!isView && (
                <button
                  onClick={handleAddRow}
                  className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Row
                </button>
              )}
              <button
                onClick={exportCsv}
                className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                onClick={loadRows}
                disabled={loading}
                className="p-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {pendingChangeCount > 0 && (
            <div className="px-3 py-1.5 bg-amber-500/12 border-b border-amber-500/30 flex items-center justify-between text-xs">
              <span className="text-amber-400 font-medium">
                {pendingChangeCount} pending change(s)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    setEditedCells({});
                    setDeletedRowIndices(new Set());
                    setInsertedRows([]);
                  }}
                  className="px-2 py-0.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Discard
                </button>
                <button
                  onClick={() => setReviewSql(buildPendingSql())}
                  className="px-2.5 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold inline-flex items-center gap-1"
                >
                  <Check className="w-3 h-3" /> Commit Changes
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="px-3 py-1.5 bg-rose-500/10 border-b border-rose-500/30 text-xs font-mono text-rose-400">
              {error}
            </div>
          )}

          {/* Data Grid */}
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[var(--tp-elevated)] z-10 border-b border-[var(--tp-border)]">
                <tr>
                  <th className="px-2 py-1.5 w-10 border-r border-[var(--tp-border)] text-[10px] text-[var(--tp-muted)]">
                    #
                  </th>
                  {columns.map((col, ci) => {
                    const isPk = pkCols.includes(col.name);
                    return (
                      <th
                        key={ci}
                        onClick={() => {
                          if (sortCol === col.name) {
                            setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
                          } else {
                            setSortCol(col.name);
                            setSortDir('ASC');
                          }
                        }}
                        className="px-2.5 py-1.5 font-semibold border-r border-[var(--tp-border)] whitespace-nowrap cursor-pointer hover:bg-[var(--tp-surface)]"
                      >
                        <div className="flex items-center gap-1">
                          {isPk && <span className="text-[10px] text-amber-400">PK</span>}
                          <span>{col.name}</span>
                          {sortCol === col.name &&
                            (sortDir === 'ASC' ? (
                              <ArrowUp className="w-3 h-3 text-blue-400" />
                            ) : (
                              <ArrowDown className="w-3 h-3 text-blue-400" />
                            ))}
                        </div>
                        <div className="text-[10px] font-normal font-mono text-[var(--tp-muted)]">
                          {col.dataType}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--tp-border)] font-mono">
                {insertedRows.map((ins) => (
                  <tr key={ins.tempId} className="bg-emerald-500/10">
                    <td className="px-2 py-1 border-r border-[var(--tp-border)]">
                      <button
                        onClick={() =>
                          setInsertedRows((prev) => prev.filter((x) => x.tempId !== ins.tempId))
                        }
                        className="text-rose-400"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </td>
                    {columns.map((col, ci) => {
                      const isEditing =
                        editingTarget?.kind === 'insert' &&
                        editingTarget.rowKey === ins.tempId &&
                        editingTarget.colIdx === ci;
                      const val = ins.values[col.name];
                      return (
                        <td
                          key={ci}
                          onDoubleClick={() =>
                            setEditingTarget({
                              kind: 'insert',
                              rowKey: ins.tempId,
                              colIdx: ci,
                              colName: col.name,
                              draftVal: val === null || val === undefined ? '' : String(val),
                            })
                          }
                          className="px-2.5 py-1 border-r border-[var(--tp-border)] max-w-xs truncate cursor-text"
                        >
                          {isEditing ? (
                            <CellInlineEditor
                              value={editingTarget.draftVal}
                              onChange={(v) =>
                                setEditingTarget((p) => (p ? { ...p, draftVal: v } : null))
                              }
                              onCommit={() => commitCellDraft(false)}
                              onSetNull={() => commitCellDraft(true)}
                              onCancel={() => setEditingTarget(null)}
                            />
                          ) : val === null || val === undefined ? (
                            <span className="italic text-[var(--tp-muted)]">NULL</span>
                          ) : (
                            String(val)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}

                {rows.map((row, ri) => {
                  const isDeleted = deletedRowIndices.has(ri);
                  const rowEdits = editedCells[ri] ?? {};
                  return (
                    <tr
                      key={ri}
                      className={
                        isDeleted
                          ? 'bg-rose-500/10 line-through opacity-55'
                          : 'hover:bg-blue-500/5'
                      }
                    >
                      <td className="px-2 py-1 border-r border-[var(--tp-border)] text-[var(--tp-muted)]">
                        {!isView ? (
                          <button
                            onClick={() =>
                              setDeletedRowIndices((prev) => {
                                const next = new Set(prev);
                                if (next.has(ri)) next.delete(ri);
                                else next.add(ri);
                                return next;
                              })
                            }
                            title={isDeleted ? 'Restore' : 'Delete Row'}
                            className={isDeleted ? 'text-emerald-400' : 'hover:text-rose-400'}
                          >
                            {isDeleted ? (
                              <RotateCcw className="w-3 h-3" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                          </button>
                        ) : (
                          ri + 1
                        )}
                      </td>
                      {columns.map((col, ci) => {
                        const isEdited = ci in rowEdits;
                        const displayVal = isEdited ? rowEdits[ci] : row[ci];
                        const isEditing =
                          editingTarget?.kind === 'existing' &&
                          editingTarget.rowKey === ri &&
                          editingTarget.colIdx === ci;
                        return (
                          <td
                            key={ci}
                            onDoubleClick={() => {
                              if (isView || isDeleted) return;
                              setEditingTarget({
                                kind: 'existing',
                                rowKey: ri,
                                colIdx: ci,
                                colName: col.name,
                                draftVal:
                                  displayVal === null || displayVal === undefined
                                    ? ''
                                    : typeof displayVal === 'object'
                                      ? JSON.stringify(displayVal)
                                      : String(displayVal),
                              });
                            }}
                            className={`px-2.5 py-1 border-r border-[var(--tp-border)] max-w-xs truncate ${
                              isEdited ? 'bg-amber-500/15 text-amber-300' : ''
                            } ${!isView ? 'cursor-text' : ''}`}
                          >
                            {isEditing ? (
                              <CellInlineEditor
                                value={editingTarget.draftVal}
                                onChange={(v) =>
                                  setEditingTarget((p) => (p ? { ...p, draftVal: v } : null))
                                }
                                onCommit={() => commitCellDraft(false)}
                                onSetNull={() => commitCellDraft(true)}
                                onCancel={() => setEditingTarget(null)}
                              />
                            ) : displayVal === null || displayVal === undefined ? (
                              <span className="italic text-[var(--tp-muted)]">NULL</span>
                            ) : typeof displayVal === 'object' ? (
                              JSON.stringify(displayVal)
                            ) : (
                              String(displayVal)
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* TablePlus-Style Bottom Bar: Data | Structure toggle + Pagination */}
      <div className="h-8 px-3 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          {!isView && (
            <div className="inline-flex rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] p-0.5">
              <button
                onClick={() => setTabMode('data')}
                className={`px-2.5 py-0.5 rounded text-[11px] font-medium ${
                  tabMode === 'data'
                    ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xs'
                    : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
                }`}
              >
                Data
              </button>
              <button
                onClick={() => setTabMode('structure')}
                className={`px-2.5 py-0.5 rounded text-[11px] font-medium ${
                  tabMode === 'structure'
                    ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xs'
                    : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
                }`}
              >
                Structure
              </button>
            </div>
          )}
          <span className="text-[11px] text-[var(--tp-muted)]">
            {schemaName}.{tableName}
          </span>
        </div>

        {tabMode === 'data' && (
          <div className="flex items-center gap-2 text-[11px] text-[var(--tp-muted)]">
            <span>{rows.length} rows</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPage(0);
                setPageSize(Number(e.target.value));
              }}
              className="px-1.5 py-0.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] text-[var(--tp-text)]"
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={500}>500</option>
            </select>
            <button
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="p-0.5 rounded border border-[var(--tp-border)] disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span>Page {page + 1}</span>
            <button
              disabled={rows.length < pageSize}
              onClick={() => setPage((p) => p + 1)}
              className="p-0.5 rounded border border-[var(--tp-border)] disabled:opacity-40"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Commit SQL Preview Modal */}
      {reviewSql !== null && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] shadow-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs font-semibold">
              <span>Commit SQL Preview</span>
              <button onClick={() => setReviewSql(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4">
              <textarea
                value={reviewSql}
                onChange={(e) => setReviewSql(e.target.value)}
                rows={10}
                className="w-full p-2.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono text-xs"
              />
            </div>
            <div className="px-4 py-2.5 border-t border-[var(--tp-border)] flex justify-end gap-2 text-xs">
              <button onClick={() => setReviewSql(null)} className="px-3 py-1.5 text-[var(--tp-muted)]">
                Cancel
              </button>
              <button
                onClick={handleApplyConfirm}
                disabled={applying}
                className="px-3.5 py-1.5 rounded bg-blue-500 hover:bg-blue-400 text-white font-medium inline-flex items-center gap-1"
              >
                {applying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Execute
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CellInlineEditor({
  value,
  onChange,
  onCommit,
  onSetNull,
  onCancel,
}: {
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  onSetNull: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onCommit();
          if (e.key === 'Escape') onCancel();
        }}
        className="w-full min-w-[90px] px-1.5 py-0.5 rounded bg-[var(--tp-bg)] border border-blue-500 text-xs focus:outline-none"
      />
      <button
        type="button"
        onClick={onSetNull}
        className="px-1 py-0.5 rounded border border-[var(--tp-border)] text-[10px]"
      >
        NULL
      </button>
      <button type="button" onClick={onCommit} className="p-0.5 rounded bg-blue-500 text-white">
        <Check className="w-3 h-3" />
      </button>
    </div>
  );
}
