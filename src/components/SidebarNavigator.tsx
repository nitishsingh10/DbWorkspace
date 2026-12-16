import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Database,
  Eye,
  FolderOpen,
  FunctionSquare,
  Network,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import { getEngineCapabilities, qualifyTable } from '../engines/sqlDialect';
import { revealPathInFinder } from '../engines/engineService';
import { ConnectionProfile, SchemaObjects, TableMeta } from '../types/workbench';
import { EngineIcon } from './EngineBadge';

interface SidebarNavigatorProps {
  onNewConnection: () => void;
}

export function SidebarNavigator({ onNewConnection }: SidebarNavigatorProps) {
  const {
    connections,
    activeConnectionIds,
    focusedConnectionId,
    metadataByConn,
    diagrams,
    storagePaths,
    tcpBridges,
    setFocusedConnection,
    connectToProfile,
    refreshSchema,
    toggleTcpBridge,
    executeSqlForConnection,
    openPanel,
    createBlankDiagram,
    deleteDiagram,
  } = useWorkbenchStore();

  const [filter, setFilter] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [copiedBridgeId, setCopiedBridgeId] = useState<string | null>(null);

  const toggle = (key: string, defaultOpen = true) => {
    setExpandedKeys((prev) => {
      const cur = key in prev ? prev[key] : defaultOpen;
      return { ...prev, [key]: !cur };
    });
  };

  const isExpanded = (key: string, defaultOpen = true) =>
    key in expandedKeys ? expandedKeys[key] : defaultOpen;

  const openConnections = useMemo(
    () => connections.filter((c) => activeConnectionIds.includes(c.id)),
    [connections, activeConnectionIds]
  );

  const dormantConnections = useMemo(
    () => connections.filter((c) => !activeConnectionIds.includes(c.id)),
    [connections, activeConnectionIds]
  );

  const handleRefresh = async (id: string) => {
    setRefreshingId(id);
    try {
      await refreshSchema(id);
    } finally {
      setRefreshingId(null);
    }
  };

  const handleOpenTable = (conn: ConnectionProfile, table: TableMeta) => {
    if (conn.engine === 'embedded_document' || conn.engine === 'mongo') {
      openPanel({
        panelId: `doc_${conn.id}_${table.schema}_${table.name}`,
        kind: 'document_browser',
        title: table.name,
        connectionId: conn.id,
        schema: table.schema,
        objectName: table.name,
      });
      return;
    }
    if (conn.engine === 'embedded_kv' || conn.engine === 'redis') {
      openPanel({
        panelId: `kv_${conn.id}`,
        kind: 'kv_browser',
        title: `${conn.name} Keys`,
        connectionId: conn.id,
      });
      return;
    }
    openPanel({
      panelId: `table_${conn.id}_${table.schema}_${table.name}`,
      kind: 'table_data',
      title: table.name,
      connectionId: conn.id,
      schema: table.schema,
      objectName: table.name,
    });
  };

  const handleNewTable = (conn: ConnectionProfile, schema: string) => {
    if (conn.engine === 'embedded_document' || conn.engine === 'mongo') {
      const colName = window.prompt('New Collection Name:');
      if (!colName?.trim()) return;
      executeSqlForConnection(
        conn.id,
        `db.createCollection("${colName.trim()}");`,
        `Create Collection ${colName.trim()}`
      ).catch((e) => alert(e instanceof Error ? e.message : String(e)));
      return;
    }
    openPanel({
      panelId: `design_new_${conn.id}_${Date.now().toString(36)}`,
      kind: 'table_designer',
      title: 'New Table',
      connectionId: conn.id,
      schema,
      isNewObject: true,
    });
  };

  const handleDropObject = async (
    conn: ConnectionProfile,
    kind: 'TABLE' | 'VIEW' | 'FUNCTION' | 'PROCEDURE',
    schema: string,
    name: string
  ) => {
    if (!window.confirm(`Drop ${kind} ${schema}.${name}?`)) return;
    const full = qualifyTable(schema, name, conn.engine);
    const sql =
      kind === 'TABLE'
        ? `DROP TABLE ${full};`
        : kind === 'VIEW'
          ? `DROP VIEW ${full};`
          : kind === 'FUNCTION'
            ? `DROP FUNCTION ${full};`
            : `DROP PROCEDURE ${full};`;
    try {
      await executeSqlForConnection(conn.id, sql, `Drop ${kind} ${name}`);
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const handleReverseEngineer = async (conn: ConnectionProfile, schema: SchemaObjects) => {
    const diag = await createBlankDiagram(`${conn.name} — ${schema.name}`, conn.id, conn.engine);
    const tables = schema.tables.map((t, idx) => ({
      id: `${t.schema}.${t.name}`,
      schema: t.schema,
      tableName: t.name,
      color: conn.color || '#3b82f6',
      columns: t.columns,
      position: { x: 60 + (idx % 3) * 380, y: 60 + Math.floor(idx / 3) * 320 },
    }));
    const relations = schema.tables.flatMap((t) =>
      t.foreignKeys.map((fk, fi) => ({
        id: `${t.schema}.${t.name}.${fk.name}.${fi}`,
        name: fk.name,
        sourceTableId: `${t.schema}.${t.name}`,
        sourceColumn: fk.columnName,
        targetTableId: `${fk.referencedSchema || t.schema}.${fk.referencedTable}`,
        targetColumn: fk.referencedColumn,
        cardinality: '1:N' as const,
        onDelete: fk.onDelete || 'NO ACTION',
        onUpdate: fk.onUpdate || 'NO ACTION',
      }))
    );
    await useWorkbenchStore.getState().saveDiagram({ ...diag, tables, relations });
    openPanel({
      panelId: `diagram_${diag.id}`,
      kind: 'er_diagram',
      title: diag.name,
      connectionId: conn.id,
      diagramId: diag.id,
    });
  };

  const normFilter = filter.trim().toLowerCase();

  return (
    <aside className="w-60 shrink-0 border-r border-[var(--tp-border)] bg-[var(--tp-bg)] flex flex-col h-full select-none text-xs">
      {/* Search Filter */}
      <div className="p-2 border-b border-[var(--tp-border)] flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="w-3 h-3 text-[var(--tp-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter..."
            className="w-full pl-6 pr-2 py-1 text-xs rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] focus:outline-none"
          />
        </div>
        <button
          onClick={onNewConnection}
          title="New Connection"
          className="p-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Tree */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
        {openConnections.length === 0 && (
          <div className="p-4 text-center text-[var(--tp-muted)] space-y-2">
            <Database className="w-5 h-5 mx-auto opacity-50" />
            <div>No active connection</div>
          </div>
        )}

        {openConnections.map((conn) => {
          const meta = metadataByConn[conn.id];
          const caps = getEngineCapabilities(conn.engine);
          const connKey = `c:${conn.id}`;
          const connOpen = isExpanded(connKey, true);
          const isFocused = focusedConnectionId === conn.id;

          return (
            <div key={conn.id} className="space-y-0.5">
              <div
                onClick={() => {
                  setFocusedConnection(conn.id);
                  toggle(connKey, true);
                }}
                className={`group flex items-center justify-between px-1.5 py-1 rounded cursor-pointer ${
                  isFocused
                    ? 'tp-accent-soft text-[var(--tp-text)]'
                    : 'hover:bg-[var(--tp-elevated)] text-[var(--tp-text)]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {connOpen ? (
                    <ChevronDown className="w-3 h-3 text-[var(--tp-muted)] shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 text-[var(--tp-muted)] shrink-0" />
                  )}
                  <EngineIcon engine={conn.engine} className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-semibold truncate">{conn.name}</span>
                </div>
                <div className="flex items-center gap-0.5">
                  {(conn.engine === 'embedded_mysql' || conn.engine === 'embedded_postgres') && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleTcpBridge(conn.id, !tcpBridges[conn.id]?.running).catch(() => {});
                      }}
                      title={
                        tcpBridges[conn.id]?.running
                          ? `Stop External Backend TCP (${tcpBridges[conn.id].port})`
                          : 'Expose TCP Port for External Backends'
                      }
                      className={`p-0.5 transition ${
                        tcpBridges[conn.id]?.running
                          ? 'text-sky-400 hover:text-rose-400'
                          : 'opacity-0 group-hover:opacity-100 text-[var(--tp-muted)] hover:text-sky-400'
                      }`}
                    >
                      <Plug className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRefresh(conn.id);
                    }}
                    title="Refresh"
                    className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${refreshingId === conn.id ? 'animate-spin' : ''}`}
                    />
                  </button>
                </div>
              </div>

              {tcpBridges[conn.id]?.running && (
                <div className="mx-1.5 px-2 py-1 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] flex items-center justify-between gap-1 text-[10px] font-mono text-[var(--tp-muted)]">
                  <span
                    className="truncate text-sky-400"
                    title={tcpBridges[conn.id].uri}
                  >
                    TCP :{tcpBridges[conn.id].port}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(tcpBridges[conn.id].uri).catch(() => {});
                      setCopiedBridgeId(conn.id);
                      setTimeout(() => setCopiedBridgeId(null), 1500);
                    }}
                    className="inline-flex items-center gap-0.5 text-[var(--tp-text)] hover:text-sky-400 shrink-0"
                    title={`Copy ${tcpBridges[conn.id].uri}`}
                  >
                    {copiedBridgeId === conn.id ? (
                      <>
                        <Check className="w-2.5 h-2.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-2.5 h-2.5" />
                        <span>URI</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {connOpen && meta && (
                <div className="pl-2.5 space-y-0.5">
                  {meta.schemas.map((schema) => {
                    const defaultHasObjects = meta.schemas.some(
                      (s) => s.name === meta.defaultSchema && (s.tables.length > 0 || s.views.length > 0)
                    );
                    const hasAnyPopulatedSchema = meta.schemas.some(
                      (s) => s.tables.length > 0 || s.views.length > 0
                    );
                    const shouldDefaultOpen =
                      meta.schemas.length === 1 ||
                      (schema.name === meta.defaultSchema &&
                        (defaultHasObjects || !hasAnyPopulatedSchema)) ||
                      (!defaultHasObjects && (schema.tables.length > 0 || schema.views.length > 0));
                    const sKey = `${connKey}:s:${schema.name}`;
                    const sOpen = isExpanded(sKey, shouldDefaultOpen);

                    const tables = schema.tables.filter((t) =>
                      t.name.toLowerCase().includes(normFilter)
                    );
                    const views = schema.views.filter((v) =>
                      v.name.toLowerCase().includes(normFilter)
                    );
                    const fns = schema.functions.filter((f) =>
                      f.name.toLowerCase().includes(normFilter)
                    );
                    const procs = schema.procedures.filter((p) =>
                      p.name.toLowerCase().includes(normFilter)
                    );

                    return (
                      <div key={schema.name} className="space-y-0.5">
                        <div
                          onClick={() => toggle(sKey, true)}
                          className="group flex items-center justify-between px-1.5 py-1 rounded cursor-pointer hover:bg-[var(--tp-elevated)] text-[var(--tp-muted)]"
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            {sOpen ? (
                              <ChevronDown className="w-3 h-3" />
                            ) : (
                              <ChevronRight className="w-3 h-3" />
                            )}
                            <span className="font-medium truncate">{schema.name}</span>
                          </span>
                          {caps.supportsDiagrams && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleReverseEngineer(conn, schema);
                              }}
                              title="Generate ER Diagram"
                              className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-indigo-400"
                            >
                              <Network className="w-3 h-3" />
                            </button>
                          )}
                        </div>

                        {sOpen && (
                          <div className="pl-2.5 space-y-0.5">
                            <SectionHeader
                              label={
                                caps.queryLanguage === 'document'
                                  ? 'Collections'
                                  : caps.queryLanguage === 'kv'
                                    ? 'Keyspace'
                                    : 'Tables'
                              }
                              count={tables.length}
                              onCreate={() => handleNewTable(conn, schema.name)}
                            />
                            {tables.map((t) => (
                              <div
                                key={t.name}
                                onClick={() => handleOpenTable(conn, t)}
                                className="group flex items-center justify-between px-2 py-1 rounded cursor-pointer hover:bg-[var(--tp-elevated)] text-[var(--tp-text)]"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  <Table2 className="w-3 h-3 text-blue-400 shrink-0" />
                                  <span className="truncate">{t.name}</span>
                                </span>
                                {caps.queryLanguage === 'sql' && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDropObject(conn, 'TABLE', schema.name, t.name);
                                    }}
                                    title="Drop Table"
                                    className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--tp-muted)] hover:text-rose-400"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            ))}

                            {caps.supportsViews && (
                              <>
                                <SectionHeader
                                  label="Views"
                                  count={views.length}
                                  onCreate={() =>
                                    openPanel({
                                      panelId: `view_new_${conn.id}_${Date.now().toString(36)}`,
                                      kind: 'view_editor',
                                      title: 'New View',
                                      connectionId: conn.id,
                                      schema: schema.name,
                                      isNewObject: true,
                                    })
                                  }
                                />
                                {views.map((v) => (
                                  <div
                                    key={v.name}
                                    onClick={() =>
                                      openPanel({
                                        panelId: `view_${conn.id}_${schema.name}_${v.name}`,
                                        kind: 'view_editor',
                                        title: v.name,
                                        connectionId: conn.id,
                                        schema: schema.name,
                                        objectName: v.name,
                                      })
                                    }
                                    className="group flex items-center justify-between px-2 py-1 rounded cursor-pointer hover:bg-[var(--tp-elevated)]"
                                  >
                                    <span className="flex items-center gap-1.5 truncate">
                                      <Eye className="w-3 h-3 text-emerald-400 shrink-0" />
                                      <span className="truncate">{v.name}</span>
                                    </span>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDropObject(conn, 'VIEW', schema.name, v.name);
                                      }}
                                      className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--tp-muted)] hover:text-rose-400"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))}
                              </>
                            )}

                            {caps.supportsFunctions && (
                              <>
                                <SectionHeader
                                  label="Functions"
                                  count={fns.length}
                                  onCreate={() =>
                                    openPanel({
                                      panelId: `fn_new_${conn.id}_${Date.now().toString(36)}`,
                                      kind: 'routine_editor',
                                      title: 'New Function',
                                      connectionId: conn.id,
                                      schema: schema.name,
                                      routineKind: 'function',
                                      isNewObject: true,
                                    })
                                  }
                                />
                                {fns.map((fn) => (
                                  <div
                                    key={fn.name}
                                    onClick={() =>
                                      openPanel({
                                        panelId: `fn_${conn.id}_${schema.name}_${fn.name}`,
                                        kind: 'routine_editor',
                                        title: `${fn.name}()`,
                                        connectionId: conn.id,
                                        schema: schema.name,
                                        objectName: fn.name,
                                        routineKind: 'function',
                                      })
                                    }
                                    className="group flex items-center justify-between px-2 py-1 rounded cursor-pointer hover:bg-[var(--tp-elevated)]"
                                  >
                                    <span className="flex items-center gap-1.5 truncate">
                                      <FunctionSquare className="w-3 h-3 text-violet-400 shrink-0" />
                                      <span className="truncate">{fn.name}</span>
                                    </span>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDropObject(conn, 'FUNCTION', schema.name, fn.name);
                                      }}
                                      className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--tp-muted)] hover:text-rose-400"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))}
                              </>
                            )}

                            {caps.supportsProcedures && (
                              <>
                                <SectionHeader
                                  label="Procedures"
                                  count={procs.length}
                                  onCreate={() =>
                                    openPanel({
                                      panelId: `sp_new_${conn.id}_${Date.now().toString(36)}`,
                                      kind: 'routine_editor',
                                      title: 'New Procedure',
                                      connectionId: conn.id,
                                      schema: schema.name,
                                      routineKind: 'procedure',
                                      isNewObject: true,
                                    })
                                  }
                                />
                                {procs.map((sp) => (
                                  <div
                                    key={sp.name}
                                    onClick={() =>
                                      openPanel({
                                        panelId: `sp_${conn.id}_${schema.name}_${sp.name}`,
                                        kind: 'routine_editor',
                                        title: `${sp.name}()`,
                                        connectionId: conn.id,
                                        schema: schema.name,
                                        objectName: sp.name,
                                        routineKind: 'procedure',
                                      })
                                    }
                                    className="group flex items-center justify-between px-2 py-1 rounded cursor-pointer hover:bg-[var(--tp-elevated)]"
                                  >
                                    <span className="flex items-center gap-1.5 truncate">
                                      <Cpu className="w-3 h-3 text-pink-400 shrink-0" />
                                      <span className="truncate">{sp.name}</span>
                                    </span>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDropObject(conn, 'PROCEDURE', schema.name, sp.name);
                                      }}
                                      className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--tp-muted)] hover:text-rose-400"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Dormant saved connections */}
        {dormantConnections.length > 0 && (
          <div className="pt-2 mt-2 border-t border-[var(--tp-border)] space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tp-muted)]">
              Saved Connections
            </div>
            {dormantConnections.map((conn) => (
              <button
                key={conn.id}
                onClick={() => connectToProfile(conn.id)}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[var(--tp-elevated)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] text-left"
              >
                <EngineIcon engine={conn.engine} className="w-3.5 h-3.5 shrink-0 opacity-75" />
                <span className="truncate">{conn.name}</span>
              </button>
            ))}
          </div>
        )}

        {/* ER Diagrams */}
        <div className="pt-2 mt-2 border-t border-[var(--tp-border)] space-y-0.5">
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--tp-muted)]">
              ER Diagrams ({diagrams.length})
            </span>
            <button
              onClick={async () => {
                const cid = focusedConnectionId || connections[0]?.id;
                const c = connections.find((x) => x.id === cid);
                const d = await createBlankDiagram(
                  `ER Diagram ${diagrams.length + 1}`,
                  cid,
                  c?.engine ?? 'embedded_mysql'
                );
                openPanel({
                  panelId: `diagram_${d.id}`,
                  kind: 'er_diagram',
                  title: d.name,
                  connectionId: cid || '',
                  diagramId: d.id,
                });
              }}
              className="text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          {diagrams.map((d) => (
            <div
              key={d.id}
              onClick={() =>
                openPanel({
                  panelId: `diagram_${d.id}`,
                  kind: 'er_diagram',
                  title: d.name,
                  connectionId: d.connectionId || focusedConnectionId || '',
                  diagramId: d.id,
                })
              }
              className="group flex items-center justify-between px-2 py-1 rounded cursor-pointer hover:bg-[var(--tp-elevated)]"
            >
              <span className="flex items-center gap-1.5 truncate">
                <Network className="w-3 h-3 text-indigo-400 shrink-0" />
                <span className="truncate">{d.name}</span>
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  deleteDiagram(d.id);
                }}
                className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--tp-muted)] hover:text-rose-400"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Compact Storage Path Footer */}
      {storagePaths && (
        <div className="h-7 px-2.5 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-[10px] text-[var(--tp-muted)]">
          <span className="truncate font-mono" title={storagePaths.embeddedDbDir}>
            {storagePaths.embeddedDbDir}
          </span>
          {storagePaths.embeddedDbDir.startsWith('/') && (
            <button
              onClick={() => revealPathInFinder(storagePaths.embeddedDbDir)}
              title="Reveal Inbuilt Storage Folder"
              className="p-0.5 text-blue-400 hover:text-blue-300 shrink-0 ml-1"
            >
              <FolderOpen className="w-3 h-3" />
            </button>
          )}
        </div>
      )}
    </aside>
  );
}

function SectionHeader({
  label,
  count,
  onCreate,
}: {
  label: string;
  count: number;
  onCreate?: () => void;
}) {
  return (
    <div className="flex items-center justify-between px-2 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--tp-muted)]">
      <span>
        {label} ({count})
      </span>
      {onCreate && (
        <button
          onClick={onCreate}
          title={`New ${label}`}
          className="hover:text-[var(--tp-text)]"
        >
          <Plus className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}
