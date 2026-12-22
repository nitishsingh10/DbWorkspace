import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Upload,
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
import { ImportModal } from '../ImportModal';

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
    origDraftVal: string;
    initialNull?: boolean;
  } | null>(null);

  const [colWidths, setColWidths] = useState<Record<string, number>>({});
  const resizingRef = useRef<{
    colName: string;
    startX: number;
    startWidth: number;
    didDrag: boolean;
  } | null>(null);
  const suppressNextSortRef = useRef(false);

  const [reviewSql, setReviewSql] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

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
    const metaMap = new Map(
      (tableMeta?.columns ?? []).map((c) => [c.name.toLowerCase(), c])
    );
    if (resultSet && resultSet.columns.length > 0) {
      return resultSet.columns.map((c) => {
        const schemaCol = metaMap.get(c.name.toLowerCase());
        return {
          ...c,
          dataType: schemaCol?.dataType || c.dataType,
        };
      });
    }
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

  useEffect(() => {
    setColWidths({});
  }, [conn?.id, schemaName, tableName]);

  useEffect(() => {
    if (columns.length === 0) return;
    setColWidths((prev) => {
      let changed = false;
      const next = { ...prev };
      columns.forEach((col, ci) => {
        if (next[col.name] !== undefined) return;
        let maxLen = Math.max(col.name.length + 5, (col.dataType || '').length);
        for (let r = 0; r < Math.min(rows.length, 40); r++) {
          const val = rows[r]?.[ci];
          if (val !== null && val !== undefined) {
            const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
            if (str.length > maxLen) maxLen = str.length;
          }
        }
        next[col.name] = Math.min(300, Math.max(96, Math.round(Math.min(34, maxLen) * 7.8 + 32)));
        changed = true;
      });
      return changed ? next : prev;
    });
  }, [columns, rows]);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const r = resizingRef.current;
      if (!r) return;
      const delta = e.clientX - r.startX;
      if (Math.abs(delta) > 2) r.didDrag = true;
      const nextW = Math.min(600, Math.max(64, r.startWidth + delta));
      setColWidths((prev) => ({ ...prev, [r.colName]: nextW }));
    };
    const onMouseUp = () => {
      if (resizingRef.current?.didDrag) {
        suppressNextSortRef.current = true;
      }
      resizingRef.current = null;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  const totalTableWidth = useMemo(() => {
    const colsSum = columns.reduce((sum, c) => sum + (colWidths[c.name] ?? 130), 0);
    return 40 + colsSum;
  }, [columns, colWidths]);

  const pendingChangeCount =
    Object.keys(editedCells).length + deletedRowIndices.size + insertedRows.length;

  const parseInputToTyped = (raw: string, dataType: string): unknown => {
    const dt = dataType.toLowerCase();
    const isDecimalType =
      dt.includes('decimal') || dt.includes('numeric') || dt.includes('money');
    const isIntType = dt.includes('int') || dt.includes('serial');
    const isFloatType = dt.includes('float') || dt.includes('double') || dt.includes('real');
    const isNumericType = isDecimalType || isIntType || isFloatType;

    if (isNumericType && raw.trim() === '') {
      return null;
    }
    if (dt.includes('bool')) {
      if (raw.toLowerCase() === 'true' || raw === '1') return true;
      if (raw.toLowerCase() === 'false' || raw === '0') return false;
      if (raw.trim() === '') return null;
    }
    if (isDecimalType) {
      // Preserve fixed-point decimal strings (e.g. "65.00") so trailing zeros are not stripped
      return raw.trim();
    }
    if ((isIntType || isFloatType) && raw.trim() !== '' && !isNaN(Number(raw))) {
      const num = Number(raw);
      if (dt.includes('bigint') && !Number.isSafeInteger(num)) {
        return raw.trim();
      }
      return num;
    }
    if (dt.includes('json')) {
      if (raw.trim() === '') return null;
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    return raw;
  };

  const commitCellDraft = (setNull = false, moveDelta?: -1 | 1) => {
    if (!editingTarget) return;
    const isUnchanged = !setNull && editingTarget.draftVal === editingTarget.origDraftVal;

    if (!isUnchanged) {
      const colMeta = columns[editingTarget.colIdx];
      const keepNullFromEmpty = Boolean(editingTarget.initialNull && editingTarget.draftVal === '');
      const nextVal =
        setNull || keepNullFromEmpty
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
    }

    if (moveDelta) {
      const nextCi = editingTarget.colIdx + moveDelta;
      if (nextCi >= 0 && nextCi < columns.length) {
        const nextCol = columns[nextCi];
        let nextRaw: unknown;
        if (editingTarget.kind === 'existing') {
          const rIdx = Number(editingTarget.rowKey);
          nextRaw =
            nextCi in (editedCells[rIdx] ?? {})
              ? editedCells[rIdx][nextCi]
              : rows[rIdx]?.[nextCi];
        } else {
          const ins = insertedRows.find((x) => x.tempId === String(editingTarget.rowKey));
          nextRaw = ins?.values[nextCol.name];
        }
        const nextDraft =
          nextRaw === null || nextRaw === undefined
            ? ''
            : typeof nextRaw === 'object'
              ? JSON.stringify(nextRaw)
              : String(nextRaw);
        setEditingTarget({
          kind: editingTarget.kind,
          rowKey: editingTarget.rowKey,
          colIdx: nextCi,
          colName: nextCol.name,
          draftVal: nextDraft,
          origDraftVal: nextDraft,
          initialNull: nextRaw === null || nextRaw === undefined,
        });
        return;
      }
    }

    setEditingTarget(null);
  };

  const handleAddRow = () => {
    if (columns.length === 0) return;
    const defaults: Record<string, unknown> = {};
    for (const c of columns) {
      const tm = tableMeta?.columns.find((x) => x.name === c.name);
      if (tm?.isAutoIncrement || tm?.defaultValue != null) continue;
      defaults[c.name] = null;
    }
    const tempId = `ins_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    setInsertedRows((prev) => [...prev, { tempId, values: defaults }]);

    const firstEditableIdx = Math.max(
      0,
      columns.findIndex(
        (c) => !tableMeta?.columns.find((x) => x.name === c.name)?.isAutoIncrement
      )
    );
    const firstCol = columns[firstEditableIdx];
    if (firstCol) {
      setEditingTarget({
        kind: 'insert',
        rowKey: tempId,
        colIdx: firstEditableIdx,
        colName: firstCol.name,
        draftVal: '',
        origDraftVal: '',
        initialNull: true,
      });
    }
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

    const isMysql = getEngineCapabilities(conn.engine).sqlDialect === 'mysql';
    const limitSuffix = pkCols.length === 0 && isMysql ? ' LIMIT 1' : '';

    for (const rIdx of deletedRowIndices) {
      const row = rows[rIdx];
      if (!row) continue;
      statements.push(`DELETE FROM ${full} WHERE ${buildWhereForRow(row)}${limitSuffix};`);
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
          `UPDATE ${full} SET ${setPairs.join(', ')} WHERE ${buildWhereForRow(row)}${limitSuffix};`
        );
      }
    }

    for (const ins of insertedRows) {
      const entries = Object.entries(ins.values).filter(([_, v]) => v !== undefined);
      if (entries.length === 0) {
        statements.push(
          isMysql ? `INSERT INTO ${full} () VALUES ();` : `INSERT INTO ${full} DEFAULT VALUES;`
        );
      } else {
        const colNames = entries.map(([k]) => quoteIdent(k, conn.engine)).join(', ');
        const vals = entries.map(([_, v]) => sqlLiteral(v)).join(', ');
        statements.push(`INSERT INTO ${full} (${colNames}) VALUES (${vals});`);
      }
    }

    return statements.join('\n');
  };

  const executePendingSql = async (sqlToRun: string) => {
    if (!conn || !sqlToRun.trim()) return;
    setApplying(true);
    setError(null);
    try {
      await executeSqlForConnection(conn.id, sqlToRun, `Apply ${tableName}`);
      setReviewSql(null);
      await loadRows();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  };

  const handleSaveDirect = async () => {
    const sql = buildPendingSql();
    if (sql) await executePendingSql(sql);
  };

  const handleApplyConfirm = async () => {
    if (reviewSql) await executePendingSql(reviewSql);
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
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                className="flex-1 max-w-md px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono text-xs focus:outline-none focus:border-[var(--tp-accent)]"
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
                <>
                  <button
                    onClick={handleAddRow}
                    className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Row
                  </button>
                  <button
                    onClick={() => setImportOpen(true)}
                    className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
                    title="Upload .sql, .csv, .tsv or .json file"
                  >
                    <Upload className="w-3.5 h-3.5" /> Import
                  </button>
                </>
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
                {pendingChangeCount} pending change(s) — click any cell to edit, Tab for next
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    setEditedCells({});
                    setDeletedRowIndices(new Set());
                    setInsertedRows([]);
                    setEditingTarget(null);
                  }}
                  className="px-2 py-0.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Discard
                </button>
                <button
                  onClick={() => setReviewSql(buildPendingSql())}
                  className="px-2 py-0.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1"
                >
                  Review SQL
                </button>
                <button
                  onClick={handleSaveDirect}
                  disabled={applying}
                  className="px-2.5 py-0.5 rounded tp-accent-btn font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                >
                  {applying ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                  Save ({pendingChangeCount})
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
          <div className="flex-1 overflow-auto pb-8">
            <table
              className="table-fixed text-left border-collapse text-xs"
              style={{ width: totalTableWidth, minWidth: '100%' }}
            >
              <colgroup>
                <col style={{ width: 40 }} />
                {columns.map((col, ci) => (
                  <col key={`${col.name}_${ci}`} style={{ width: colWidths[col.name] ?? 130 }} />
                ))}
              </colgroup>
              <thead className="sticky top-0 bg-[var(--tp-elevated)] z-10 border-b border-[var(--tp-border)]">
                <tr>
                  <th className="px-2 py-1.5 w-10 border-r border-[var(--tp-border)] text-[10px] text-[var(--tp-muted)]">
                    #
                  </th>
                  {columns.map((col, ci) => {
                    const isPk = pkCols.includes(col.name);
                    const curW = colWidths[col.name] ?? 130;
                    return (
                      <th
                        key={ci}
                        onClick={() => {
                          if (suppressNextSortRef.current) {
                            suppressNextSortRef.current = false;
                            return;
                          }
                          if (sortCol === col.name) {
                            setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
                          } else {
                            setSortCol(col.name);
                            setSortDir('ASC');
                          }
                        }}
                        className="relative px-2.5 py-1.5 font-semibold border-r border-[var(--tp-border)] whitespace-nowrap cursor-pointer hover:bg-[var(--tp-surface)] overflow-hidden"
                      >
                        <div className="flex items-center gap-1 pr-1.5 truncate">
                          {isPk && <span className="text-[10px] text-amber-400 shrink-0">PK</span>}
                          <span className="truncate">{col.name}</span>
                          {sortCol === col.name &&
                            (sortDir === 'ASC' ? (
                              <ArrowUp className="w-3 h-3 shrink-0" style={{ color: 'var(--tp-accent)' }} />
                            ) : (
                              <ArrowDown className="w-3 h-3 shrink-0" style={{ color: 'var(--tp-accent)' }} />
                            ))}
                        </div>
                        <div className="text-[10px] font-normal font-mono text-[var(--tp-muted)] truncate">
                          {col.dataType}
                        </div>
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            resizingRef.current = {
                              colName: col.name,
                              startX: e.clientX,
                              startWidth: curW,
                              didDrag: false,
                            };
                          }}
                          onClick={(e) => e.stopPropagation()}
                          title="Drag to resize column"
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[var(--tp-accent)]/50"
                        />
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
                      const draftStr = val === null || val === undefined ? '' : String(val);
                      const tm = tableMeta?.columns.find((x) => x.name === col.name);
                      return (
                        <td
                          key={ci}
                          onClick={() => {
                            if (isEditing) return;
                            setEditingTarget({
                              kind: 'insert',
                              rowKey: ins.tempId,
                              colIdx: ci,
                              colName: col.name,
                              draftVal: draftStr,
                              origDraftVal: draftStr,
                              initialNull: val === null || val === undefined,
                            });
                          }}
                          className={`border-r border-[var(--tp-border)] cursor-text ${
                            isEditing
                              ? 'px-1 py-0.5 relative z-20 overflow-visible bg-[var(--tp-bg)]/70'
                              : 'px-2.5 py-1 truncate hover:bg-[var(--tp-bg)]/50'
                          }`}
                        >
                          {isEditing ? (
                            <CellInlineEditor
                              value={editingTarget.draftVal}
                              onChange={(v) =>
                                setEditingTarget((p) => (p ? { ...p, draftVal: v } : null))
                              }
                              onCommit={(moveDelta) => commitCellDraft(false, moveDelta)}
                              onSetNull={() => commitCellDraft(true)}
                              onCancel={() => setEditingTarget(null)}
                            />
                          ) : val === undefined ? (
                            <span className="italic text-[var(--tp-muted)]">
                              {tm?.isAutoIncrement ? 'auto' : 'default'}
                            </span>
                          ) : val === null ? (
                            <span className="px-1.5 py-0.5 rounded border border-dashed border-[var(--tp-border)] text-[11px] italic text-[var(--tp-muted)]">
                              Enter {col.name}...
                            </span>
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
                  const placeAbove = rows.length > 3 && ri >= rows.length - 2;
                  return (
                    <tr
                      key={ri}
                      className={
                        isDeleted
                          ? 'bg-rose-500/10 line-through opacity-55'
                          : 'hover:bg-[var(--tp-elevated)]/60'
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
                        const draftStr =
                          displayVal === null || displayVal === undefined
                            ? ''
                            : typeof displayVal === 'object'
                              ? JSON.stringify(displayVal)
                              : String(displayVal);
                        return (
                          <td
                            key={ci}
                            onClick={() => {
                              if (isView || isDeleted || isEditing) return;
                              setEditingTarget({
                                kind: 'existing',
                                rowKey: ri,
                                colIdx: ci,
                                colName: col.name,
                                draftVal: draftStr,
                                origDraftVal: draftStr,
                                initialNull: displayVal === null || displayVal === undefined,
                              });
                            }}
                            className={`border-r border-[var(--tp-border)] ${
                              isEditing
                                ? 'px-1 py-0.5 relative z-20 overflow-visible bg-[var(--tp-bg)]/80'
                                : 'px-2.5 py-1 truncate'
                            } ${isEdited && !isEditing ? 'bg-amber-500/15 text-amber-300' : ''} ${
                              !isView && !isEditing ? 'cursor-text hover:bg-[var(--tp-bg)]/45' : ''
                            }`}
                          >
                            {isEditing ? (
                              <CellInlineEditor
                                value={editingTarget.draftVal}
                                placeAbove={placeAbove}
                                onChange={(v) =>
                                  setEditingTarget((p) => (p ? { ...p, draftVal: v } : null))
                                }
                                onCommit={(moveDelta) => commitCellDraft(false, moveDelta)}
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
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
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
                className="px-3.5 py-1.5 rounded tp-accent-btn font-medium inline-flex items-center gap-1"
              >
                {applying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Execute
              </button>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <ImportModal
          defaultConnectionId={conn.id}
          defaultSchemaName={schemaName}
          defaultTableName={!isView ? tableName : undefined}
          onSuccess={() => loadRows()}
          onClose={() => setImportOpen(false)}
        />
      )}
    </div>
  );
}

function CellInlineEditor({
  value,
  placeAbove,
  onChange,
  onCommit,
  onSetNull,
  onCancel,
}: {
  value: string;
  placeAbove?: boolean;
  onChange: (v: string) => void;
  onCommit: (moveDelta?: -1 | 1) => void;
  onSetNull: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="relative w-full" onClick={(e) => e.stopPropagation()}>
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoCorrect="off"
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
        onBlur={() => onCommit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onCommit();
          } else if (e.key === 'Tab') {
            e.preventDefault();
            onCommit(e.shiftKey ? -1 : 1);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        className="w-full min-w-0 box-border px-1.5 py-0.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-accent)] text-xs focus:outline-none"
      />
      <div
        className={`absolute right-0 z-30 flex items-center gap-1 bg-[var(--tp-elevated)] border border-[var(--tp-border)] rounded px-1 py-0.5 shadow-xl ${
          placeAbove ? 'bottom-full mb-1' : 'top-full mt-1'
        }`}
      >
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onSetNull}
          className="px-1.5 py-0.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[10px] hover:bg-[var(--tp-bg)]"
        >
          NULL
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onCommit()}
          className="p-0.5 rounded tp-accent-btn"
          title="Save cell"
        >
          <Check className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}
