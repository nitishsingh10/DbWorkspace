import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import {
  generateAlterTableSql,
  generateCreateTableSql,
  getCommonDataTypes,
  getEngineCapabilities,
  qualifyTable,
  quoteIdent,
} from '../../engines/sqlDialect';
import {
  ColumnMeta,
  ForeignKeyMeta,
  IndexMeta,
  TableMeta,
  WorkbenchPanelParams,
} from '../../types/workbench';

export function TableDesignerPanel({ params }: { params: WorkbenchPanelParams }) {
  const {
    connections,
    metadataByConn,
    executeSqlForConnection,
    connectToProfile,
    openPanel,
  } = useWorkbenchStore();

  const conn = connections.find((c) => c.id === params.connectionId);
  const meta = conn ? metadataByConn[conn.id] : undefined;
  const schemaName = params.schema || meta?.defaultSchema || 'public';
  const isNew = Boolean(params.isNewObject || !params.objectName);

  const schemaObj = useMemo(
    () => meta?.schemas.find((s) => s.name === schemaName),
    [meta, schemaName]
  );

  const existingTable = useMemo(
    () => (isNew ? undefined : schemaObj?.tables.find((t) => t.name === params.objectName)),
    [isNew, schemaObj, params.objectName]
  );

  const blankTable = (): TableMeta => ({
    schema: schemaName,
    name: params.objectName || 'new_table',
    columns: [
      {
        name: 'id',
        dataType: conn?.engine.includes('sqlite') ? 'INTEGER' : conn?.engine.includes('postgres') ? 'SERIAL' : 'INT',
        nullable: false,
        isPrimaryKey: true,
        isUnique: true,
        isAutoIncrement: true,
        defaultValue: null,
        comment: null,
        ordinalPosition: 1,
      },
      {
        name: 'name',
        dataType: conn?.engine.includes('sqlite') ? 'TEXT' : 'VARCHAR(160)',
        nullable: false,
        isPrimaryKey: false,
        isUnique: false,
        isAutoIncrement: false,
        defaultValue: null,
        comment: null,
        ordinalPosition: 2,
      },
    ],
    foreignKeys: [],
    indexes: [],
    triggers: [],
  });

  const [draft, setDraft] = useState<TableMeta>(() =>
    existingTable ? structuredClone(existingTable) : blankTable()
  );
  const [subTab, setSubTab] = useState<'columns' | 'indexes' | 'fks' | 'triggers' | 'ddl'>('columns');
  const [reviewSql, setReviewSql] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Trigger creator state
  const [newTriggerName, setNewTriggerName] = useState('trg_audit_row');
  const [newTriggerTiming, setNewTriggerTiming] = useState('AFTER');
  const [newTriggerEvent, setNewTriggerEvent] = useState('UPDATE');
  const [newTriggerBody, setNewTriggerBody] = useState('-- trigger statement / function call');

  useEffect(() => {
    if (conn && !meta) {
      connectToProfile(conn.id).catch(() => {});
    }
  }, [conn, meta, connectToProfile]);

  useEffect(() => {
    if (existingTable) {
      setDraft(structuredClone(existingTable));
    }
  }, [existingTable]);

  if (!conn) return <div className="p-6 text-xs text-[var(--tp-muted)]">Connection not found.</div>;

  const caps = getEngineCapabilities(conn.engine);
  const typeSuggestions = getCommonDataTypes(conn.engine);

  const generatedSql = useMemo(() => {
    if (isNew || !existingTable) {
      return generateCreateTableSql(draft, conn.engine);
    }
    return generateAlterTableSql(existingTable, draft, conn.engine);
  }, [isNew, existingTable, draft, conn.engine]);

  const addColumn = () => {
    const defaultTextType =
      typeSuggestions.find((t) => /^VARCHAR/i.test(t)) ||
      typeSuggestions.find((t) => /^(TEXT|STRING|NVARCHAR)/i.test(t)) ||
      typeSuggestions[0] ||
      'TEXT';
    const col: ColumnMeta = {
      name: `col_${draft.columns.length + 1}`,
      dataType: draft.columns.length === 0 ? typeSuggestions[0] || 'INT' : defaultTextType,
      nullable: true,
      isPrimaryKey: false,
      isUnique: false,
      isAutoIncrement: false,
      defaultValue: null,
      comment: null,
      ordinalPosition: draft.columns.length + 1,
    };
    setDraft((prev) => ({ ...prev, columns: [...prev.columns, col] }));
  };

  const updateColumn = (idx: number, patch: Partial<ColumnMeta>) => {
    setDraft((prev) => ({
      ...prev,
      columns: prev.columns.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }));
  };

  const removeColumn = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      columns: prev.columns.filter((_, i) => i !== idx),
    }));
  };

  const addIndex = () => {
    const idxMeta: IndexMeta = {
      name: `idx_${draft.name}_${draft.indexes.length + 1}`,
      columns: draft.columns[0] ? [draft.columns[0].name] : [],
      isUnique: false,
      isPrimary: false,
      indexType: 'BTREE',
    };
    setDraft((prev) => ({ ...prev, indexes: [...prev.indexes, idxMeta] }));
  };

  const addForeignKey = () => {
    const otherTable = schemaObj?.tables.find((t) => t.name !== draft.name) ?? schemaObj?.tables[0];
    const fk: ForeignKeyMeta = {
      name: `fk_${draft.name}_${draft.foreignKeys.length + 1}`,
      columnName: draft.columns[0]?.name || '',
      referencedSchema: schemaName,
      referencedTable: otherTable?.name || '',
      referencedColumn: otherTable?.columns.find((c) => c.isPrimaryKey)?.name || otherTable?.columns[0]?.name || 'id',
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    };
    setDraft((prev) => ({ ...prev, foreignKeys: [...prev.foreignKeys, fk] }));
  };

  const handleApply = async () => {
    if (!reviewSql?.trim()) return;
    setApplying(true);
    setError(null);
    try {
      await executeSqlForConnection(
        conn.id,
        reviewSql,
        isNew ? `Create Table ${draft.name}` : `Alter Table ${draft.name}`
      );
      setReviewSql(null);
      if (isNew) {
        openPanel({
          panelId: `data_${conn.id}_${draft.schema}_${draft.name}`,
          kind: 'table_data',
          title: `${draft.name} [Data]`,
          connectionId: conn.id,
          schema: draft.schema,
          objectName: draft.name,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  };

  const handleCreateTrigger = async () => {
    const fullTbl = qualifyTable(draft.schema, draft.name, conn.engine);
    let sql = '';
    if (caps.sqlDialect === 'sqlite') {
      sql = `CREATE TRIGGER ${quoteIdent(newTriggerName, conn.engine)}\n${newTriggerTiming} ${newTriggerEvent} ON ${fullTbl}\nFOR EACH ROW\nBEGIN\n  ${newTriggerBody}\nEND;`;
    } else if (caps.sqlDialect === 'mysql') {
      sql = `CREATE TRIGGER ${quoteIdent(newTriggerName, conn.engine)}\n${newTriggerTiming} ${newTriggerEvent} ON ${fullTbl}\nFOR EACH ROW\nBEGIN\n  ${newTriggerBody}\nEND;`;
    } else if (caps.sqlDialect === 'postgresql') {
      sql = `CREATE TRIGGER ${quoteIdent(newTriggerName, conn.engine)}\n${newTriggerTiming} ${newTriggerEvent} ON ${fullTbl}\nFOR EACH ROW\nEXECUTE FUNCTION ${newTriggerBody};`;
    } else {
      sql = `CREATE TRIGGER ${quoteIdent(newTriggerName, conn.engine)} ON ${fullTbl} ${newTriggerTiming} ${newTriggerEvent} AS BEGIN ${newTriggerBody} END;`;
    }
    try {
      await executeSqlForConnection(conn.id, sql, `Create Trigger ${newTriggerName}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--tp-surface)] text-[var(--tp-text)]">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="text-xs text-[var(--tp-muted)] font-mono">{draft.schema}.</div>
          <input
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            className="px-2.5 py-1 text-sm font-semibold rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)]"
            placeholder="table_name"
          />
          <span className="text-[11px] px-2 py-0.5 rounded tp-accent-soft border">
            {isNew ? 'Creating New Table' : 'Alter Table Designer'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {existingTable && (
            <button
              onClick={() => setDraft(structuredClone(existingTable))}
              className="px-2.5 py-1.5 rounded-lg text-xs border border-[var(--tp-border)] hover:bg-[var(--tp-surface)] inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          )}
          <button
            onClick={() => setReviewSql(generatedSql || '-- No structural changes detected')}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium tp-accent-btn inline-flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" /> Apply Changes
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="px-4 pt-2 border-b border-[var(--tp-border)] flex items-center gap-1 text-xs">
        {(
          [
            ['columns', `Columns (${draft.columns.length})`, null],
            ['indexes', `Indexes (${draft.indexes.length})`, null],
            ['fks', `Foreign Keys (${draft.foreignKeys.length})`, Link2],
            ['triggers', `Triggers (${draft.triggers.length})`, Zap],
            ['ddl', 'DDL Preview', Code2],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setSubTab(id)}
            className={`px-3 py-2 font-medium border-b-2 inline-flex items-center gap-1.5 transition ${
              subTab === id
                ? 'border-[var(--tp-accent)] text-[var(--tp-accent)]'
                : 'border-transparent text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
            }`}
          >
            {Icon && <Icon className="w-3.5 h-3.5" />}
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 text-xs text-rose-400">
          {error}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-auto p-4">
        {subTab === 'columns' && (
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-xs text-[var(--tp-muted)]">
                Define column names, types, primary keys, constraints, and defaults.
              </span>
              <button
                onClick={addColumn}
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Column
              </button>
            </div>

            <datalist id={`types-${params.panelId}`}>
              {typeSuggestions.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>

            <div className="border border-[var(--tp-border)] rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[var(--tp-elevated)] text-[11px] text-[var(--tp-muted)]">
                  <tr>
                    <th className="px-3 py-2">Column Name</th>
                    <th className="px-3 py-2">Data Type</th>
                    <th className="px-2 py-2 text-center" title="Primary Key">
                      PK
                    </th>
                    <th className="px-2 py-2 text-center" title="Not Null">
                      NN
                    </th>
                    <th className="px-2 py-2 text-center" title="Unique">
                      UQ
                    </th>
                    <th className="px-2 py-2 text-center" title="Auto Increment / Identity / Serial">
                      AI
                    </th>
                    <th className="px-3 py-2">Default Value</th>
                    <th className="px-2 py-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tp-border)]/70">
                  {draft.columns.map((col, idx) => (
                    <tr key={idx} className="hover:bg-[var(--tp-elevated)]/40">
                      <td className="px-2 py-1.5">
                        <input
                          value={col.name}
                          onChange={(e) => updateColumn(idx, { name: e.target.value })}
                          autoCorrect="off"
                          autoCapitalize="off"
                          autoComplete="off"
                          spellCheck={false}
                          className="w-full px-2 py-1 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          list={`types-${params.panelId}`}
                          value={col.dataType}
                          onChange={(e) => updateColumn(idx, { dataType: e.target.value })}
                          autoCorrect="off"
                          autoCapitalize="off"
                          autoComplete="off"
                          spellCheck={false}
                          className="w-full px-2 py-1 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={col.isPrimaryKey}
                          onChange={(e) =>
                            updateColumn(idx, {
                              isPrimaryKey: e.target.checked,
                              nullable: e.target.checked ? false : col.nullable,
                            })
                          }
                          className="accent-amber-400"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={!col.nullable}
                          onChange={(e) => updateColumn(idx, { nullable: !e.target.checked })}
                          className="accent-sky-400"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={col.isUnique}
                          onChange={(e) => updateColumn(idx, { isUnique: e.target.checked })}
                          className="accent-indigo-400"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={col.isAutoIncrement}
                          onChange={(e) => updateColumn(idx, { isAutoIncrement: e.target.checked })}
                          className="accent-emerald-400"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          value={col.defaultValue ?? ''}
                          onChange={(e) =>
                            updateColumn(idx, { defaultValue: e.target.value || null })
                          }
                          placeholder="NULL"
                          autoCorrect="off"
                          autoCapitalize="off"
                          autoComplete="off"
                          spellCheck={false}
                          className="w-full px-2 py-1 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <button
                          onClick={() => removeColumn(idx)}
                          className="p-1 text-[var(--tp-muted)] hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {subTab === 'indexes' && (
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-xs text-[var(--tp-muted)]">Manage B-Tree / Unique indexes on {draft.name}</span>
              <button
                onClick={addIndex}
                className="px-2.5 py-1 rounded-lg text-xs bg-emerald-500/15 text-emerald-400 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Index
              </button>
            </div>
            <div className="space-y-2">
              {draft.indexes.map((idxMeta, i) => (
                <div
                  key={i}
                  className="p-3 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-elevated)]/40 grid grid-cols-1 sm:grid-cols-4 gap-3 items-center text-xs"
                >
                  <input
                    value={idxMeta.name}
                    disabled={idxMeta.isPrimary}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        indexes: p.indexes.map((x, j) =>
                          j === i ? { ...x, name: e.target.value } : x
                        ),
                      }))
                    }
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="px-2.5 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                  />
                  <input
                    value={idxMeta.columns.join(', ')}
                    disabled={idxMeta.isPrimary}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        indexes: p.indexes.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                columns: e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              }
                            : x
                        ),
                      }))
                    }
                    placeholder="col1, col2"
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="sm:col-span-2 px-2.5 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                  />
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={idxMeta.isUnique}
                        disabled={idxMeta.isPrimary}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            indexes: p.indexes.map((x, j) =>
                              j === i ? { ...x, isUnique: e.target.checked } : x
                            ),
                          }))
                        }
                      />
                      Unique
                    </label>
                    {!idxMeta.isPrimary && (
                      <button
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            indexes: p.indexes.filter((_, j) => j !== i),
                          }))
                        }
                        className="p-1 text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {subTab === 'fks' && (
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-xs text-[var(--tp-muted)]">
                Define foreign key constraints linking {draft.name} to referenced tables.
              </span>
              <button
                onClick={addForeignKey}
                className="px-2.5 py-1 rounded-lg text-xs bg-emerald-500/15 text-emerald-400 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Foreign Key
              </button>
            </div>
            <div className="space-y-2">
              {draft.foreignKeys.map((fk, i) => {
                const refTblObj = schemaObj?.tables.find((t) => t.name === fk.referencedTable);
                return (
                  <div
                    key={i}
                    className="p-3 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-elevated)]/40 grid grid-cols-2 md:grid-cols-6 gap-2 items-center text-xs"
                  >
                    <input
                      value={fk.name}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          foreignKeys: p.foreignKeys.map((x, j) =>
                            j === i ? { ...x, name: e.target.value } : x
                          ),
                        }))
                      }
                      placeholder="fk_name"
                      autoCorrect="off"
                      autoCapitalize="off"
                      autoComplete="off"
                      spellCheck={false}
                      className="px-2 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                    />
                    <select
                      value={fk.columnName}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          foreignKeys: p.foreignKeys.map((x, j) =>
                            j === i ? { ...x, columnName: e.target.value } : x
                          ),
                        }))
                      }
                      className="px-2 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)]"
                    >
                      {draft.columns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={fk.referencedTable}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          foreignKeys: p.foreignKeys.map((x, j) =>
                            j === i ? { ...x, referencedTable: e.target.value } : x
                          ),
                        }))
                      }
                      className="px-2 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)]"
                    >
                      {(schemaObj?.tables ?? []).map((t) => (
                        <option key={t.name} value={t.name}>
                          → {t.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={fk.referencedColumn}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          foreignKeys: p.foreignKeys.map((x, j) =>
                            j === i ? { ...x, referencedColumn: e.target.value } : x
                          ),
                        }))
                      }
                      className="px-2 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)]"
                    >
                      {(refTblObj?.columns ?? [{ name: 'id' }]).map((c) => (
                        <option key={c.name} value={c.name}>
                          .{c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={fk.onDelete || 'NO ACTION'}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          foreignKeys: p.foreignKeys.map((x, j) =>
                            j === i ? { ...x, onDelete: e.target.value } : x
                          ),
                        }))
                      }
                      className="px-2 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)]"
                    >
                      {['CASCADE', 'RESTRICT', 'SET NULL', 'NO ACTION'].map((act) => (
                        <option key={act} value={act}>
                          ON DELETE {act}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() =>
                        setDraft((p) => ({
                          ...p,
                          foreignKeys: p.foreignKeys.filter((_, j) => j !== i),
                        }))
                      }
                      className="p-1.5 text-rose-400 justify-self-end"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {subTab === 'triggers' && (
          <div className="space-y-4 text-xs">
            {!caps.supportsTriggers ? (
              <div className="text-[var(--tp-muted)]">Triggers are not supported on this engine.</div>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="font-semibold text-[var(--tp-text)]">Existing Triggers</div>
                  {draft.triggers.length === 0 ? (
                    <div className="text-[var(--tp-muted)]">No triggers defined on this table.</div>
                  ) : (
                    draft.triggers.map((t) => (
                      <div
                        key={t.name}
                        className="p-3 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-elevated)]/40 space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-amber-400">
                            {t.name} ({t.timing} {t.event})
                          </span>
                          <button
                            onClick={() =>
                              executeSqlForConnection(
                                conn.id,
                                caps.sqlDialect === 'postgresql'
                                  ? `DROP TRIGGER ${quoteIdent(t.name, conn.engine)} ON ${qualifyTable(draft.schema, draft.name, conn.engine)};`
                                  : `DROP TRIGGER ${quoteIdent(t.name, conn.engine)};`,
                                `Drop Trigger ${t.name}`
                              )
                            }
                            className="text-rose-400 hover:underline"
                          >
                            Drop
                          </button>
                        </div>
                        <pre className="text-[11px] font-mono text-[var(--tp-muted)] whitespace-pre-wrap">
                          {t.definition}
                        </pre>
                      </div>
                    ))
                  )}
                </div>

                {!isNew && (
                  <div className="p-3 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-elevated)]/30 space-y-2.5">
                    <div className="font-semibold text-[var(--tp-text)]">Create New Trigger</div>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        value={newTriggerName}
                        onChange={(e) => setNewTriggerName(e.target.value)}
                        autoCorrect="off"
                        autoCapitalize="off"
                        autoComplete="off"
                        spellCheck={false}
                        className="px-2.5 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                      />
                      <select
                        value={newTriggerTiming}
                        onChange={(e) => setNewTriggerTiming(e.target.value)}
                        className="px-2.5 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)]"
                      >
                        <option value="BEFORE">BEFORE</option>
                        <option value="AFTER">AFTER</option>
                      </select>
                      <select
                        value={newTriggerEvent}
                        onChange={(e) => setNewTriggerEvent(e.target.value)}
                        className="px-2.5 py-1.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)]"
                      >
                        <option value="INSERT">INSERT</option>
                        <option value="UPDATE">UPDATE</option>
                        <option value="DELETE">DELETE</option>
                      </select>
                    </div>
                    <textarea
                      rows={3}
                      value={newTriggerBody}
                      onChange={(e) => setNewTriggerBody(e.target.value)}
                      autoCorrect="off"
                      autoCapitalize="off"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full p-2.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono"
                    />
                    <button
                      onClick={handleCreateTrigger}
                      className="px-3 py-1.5 rounded tp-accent-btn font-medium"
                    >
                      Deploy Trigger
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {subTab === 'ddl' && (
          <pre className="p-4 rounded-lg bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono text-xs whitespace-pre-wrap" style={{ color: 'var(--tp-accent)' }}>
            {generatedSql || '-- No structural changes pending'}
          </pre>
        )}
      </div>

      {/* Review DDL Modal */}
      {reviewSql !== null && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-sm font-semibold">
              <span>Review & Execute Table DDL</span>
              <button onClick={() => setReviewSql(null)} className="text-[var(--tp-muted)] hover:text-[var(--tp-text)]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4">
              <textarea
                value={reviewSql}
                onChange={(e) => setReviewSql(e.target.value)}
                rows={12}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                className="w-full p-3 rounded-lg bg-[var(--tp-bg)] border border-[var(--tp-border)] font-mono text-xs text-[var(--tp-text)]"
              />
            </div>
            <div className="px-4 py-3 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex justify-end gap-2">
              <button
                onClick={() => setReviewSql(null)}
                className="px-3 py-1.5 rounded-lg text-xs text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
              >
                Cancel
              </button>
              <button
                onClick={handleApply}
                disabled={applying}
                className="px-4 py-1.5 rounded-lg text-xs font-medium tp-accent-btn inline-flex items-center gap-1.5"
              >
                {applying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Apply DDL
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
