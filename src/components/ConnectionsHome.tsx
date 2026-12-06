import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  Edit3,
  FolderOpen,
  Loader2,
  Network,
  Plus,
  PowerOff,
  Search,
  Trash2,
} from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import { revealPathInFinder } from '../engines/engineService';
import { getEngineCapabilities } from '../engines/sqlDialect';
import { ConnectionProfile, EngineKind } from '../types/workbench';
import { EngineIcon } from './EngineBadge';

interface ConnectionsHomeProps {
  onNewConnection: (defaultEngine?: EngineKind) => void;
  onEditConnection: (profile: ConnectionProfile) => void;
}

export function ConnectionsHome({
  onNewConnection,
  onEditConnection,
}: ConnectionsHomeProps) {
  const {
    connections,
    activeConnectionIds,
    connectingIds,
    diagrams,
    storagePaths,
    connectToProfile,
    disconnectProfile,
    deleteConnection,
    openPanel,
    createBlankDiagram,
  } = useWorkbenchStore();

  const [error, setError] = useState<string | null>(null);
  const [othersOpen, setOthersOpen] = useState(false);
  const [search, setSearch] = useState('');

  const filteredConnections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        getEngineCapabilities(c.engine).label.toLowerCase().includes(q) ||
        (c.database ?? '').toLowerCase().includes(q)
    );
  }, [connections, search]);

  const handleOpenConnection = async (profile: ConnectionProfile) => {
    setError(null);
    try {
      const meta = await connectToProfile(profile.id);
      const firstTable = meta.schemas[0]?.tables[0]?.name;
      if (firstTable && getEngineCapabilities(profile.engine).queryLanguage === 'sql') {
        openPanel({
          panelId: `table_${profile.id}_${meta.defaultSchema}_${firstTable}`,
          kind: 'table_data',
          title: firstTable,
          connectionId: profile.id,
          schema: meta.defaultSchema,
          objectName: firstTable,
        });
      } else {
        openPanel({
          kind: 'query',
          title: `SQL — ${profile.name}`,
          connectionId: profile.id,
          schema: meta.defaultSchema,
          initialSql:
            profile.engine === 'embedded_document' || profile.engine === 'mongo'
              ? 'show collections;'
              : profile.engine === 'embedded_kv' || profile.engine === 'redis'
                ? 'PING'
                : '',
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--tp-bg)] text-[var(--tp-text)]">
      {/* Main Area */}
      <div className="flex-1 overflow-y-auto px-6 py-8">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Calm Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-semibold tracking-tight">Connections</h1>
              <p className="text-xs text-[var(--tp-muted)] mt-0.5">
                Start a zero-install local database or connect to an external server.
              </p>
            </div>

            <button
              onClick={() => onNewConnection('embedded_mysql')}
              className="px-3.5 py-2 rounded-lg text-xs font-medium tp-accent-btn inline-flex items-center gap-1.5 shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" /> New Connection
            </button>
          </div>

          {/* Quick Create & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--tp-border)]">
            <div className="flex flex-wrap items-center gap-1.5 relative">
              <span className="text-[11px] text-[var(--tp-muted)] mr-1">Quick start:</span>
              <button
                onClick={() => onNewConnection('embedded_mysql')}
                className="px-2.5 py-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1.5 transition"
              >
                <EngineIcon engine="mysql" className="w-3.5 h-3.5" /> MySQL
              </button>
              <button
                onClick={() => onNewConnection('embedded_postgres')}
                className="px-2.5 py-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1.5 transition"
              >
                <EngineIcon engine="postgres" className="w-3.5 h-3.5" /> PGSQL
              </button>
              <button
                onClick={() => onNewConnection('embedded_document')}
                className="px-2.5 py-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1.5 transition"
              >
                <EngineIcon engine="mongo" className="w-3.5 h-3.5" /> Mongo
              </button>

              <div className="relative">
                <button
                  onClick={() => setOthersOpen((v) => !v)}
                  className="px-2.5 py-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1 text-[var(--tp-muted)] hover:text-[var(--tp-text)] transition"
                >
                  Others <ChevronDown className="w-3 h-3" />
                </button>
                {othersOpen && (
                  <div className="absolute left-0 mt-1.5 w-44 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] shadow-xl z-20 py-1 text-xs">
                    {(
                      [
                        ['mariadb', 'MariaDB'],
                        ['embedded_sqlite', 'SQLite'],
                        ['mssql', 'SQL Server'],
                        ['embedded_duckdb', 'DuckDB'],
                        ['embedded_kv', 'Redis / KV'],
                      ] as const
                    ).map(([eng, label]) => (
                      <button
                        key={eng}
                        onClick={() => {
                          setOthersOpen(false);
                          onNewConnection(eng);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[var(--tp-elevated)] flex items-center gap-2 transition"
                      >
                        <EngineIcon engine={eng} className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {connections.length > 3 && (
              <div className="relative w-full sm:w-48">
                <Search className="w-3 h-3 text-[var(--tp-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter connections..."
                  className="w-full pl-7 pr-2.5 py-1 text-xs rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] focus:outline-none"
                />
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-400">
              {error}
            </div>
          )}

          {/* Connections List */}
          {connections.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--tp-border)] bg-[var(--tp-surface)] px-6 py-12 text-center space-y-3">
              <div className="text-sm font-medium">Ready to explore databases</div>
              <p className="text-xs text-[var(--tp-muted)] max-w-md mx-auto leading-relaxed">
                Pick MySQL, PostgreSQL, or MongoDB above to spin up an instant local database on
                your machine with zero extra setup, or connect to a remote server.
              </p>
              <div className="pt-1">
                <button
                  onClick={() => onNewConnection('embedded_mysql')}
                  className="px-4 py-1.5 rounded-lg text-xs font-medium tp-accent-btn inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Create First Database
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] divide-y divide-[var(--tp-border)] overflow-hidden">
              {filteredConnections.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[var(--tp-muted)]">
                  No connections matching "{search}".
                </div>
              ) : (
                filteredConnections.map((conn) => {
                  const isConnected = activeConnectionIds.includes(conn.id);
                  const isConnecting = Boolean(connectingIds[conn.id]);
                  const caps = getEngineCapabilities(conn.engine);
                  return (
                    <div
                      key={conn.id}
                      onDoubleClick={() => handleOpenConnection(conn)}
                      className="group px-4 py-3 flex items-center justify-between gap-4 hover:bg-[var(--tp-elevated)]/55 cursor-pointer transition"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: conn.color || caps.accentColor }}
                        />
                        <EngineIcon engine={conn.engine} className="w-4 h-4 shrink-0" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium truncate">{conn.name}</span>
                            {isConnected && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--tp-muted)] truncate mt-0.5">
                            {caps.label}
                            {conn.database ? ` • ${conn.database}` : ''}
                            {!conn.isEmbedded && conn.host ? ` • ${conn.host}:${conn.port || ''}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition">
                          {isConnected && (
                            <button
                              onClick={() => disconnectProfile(conn.id)}
                              title="Disconnect"
                              className="p-1.5 rounded-md text-[var(--tp-muted)] hover:text-rose-400 hover:bg-[var(--tp-bg)]"
                            >
                              <PowerOff className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => onEditConnection(conn)}
                            title="Edit Connection"
                            className="p-1.5 rounded-md text-[var(--tp-muted)] hover:text-[var(--tp-text)] hover:bg-[var(--tp-bg)]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => deleteConnection(conn.id)}
                            title="Delete Connection"
                            className="p-1.5 rounded-md text-[var(--tp-muted)] hover:text-rose-400 hover:bg-[var(--tp-bg)]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <button
                          onClick={() => handleOpenConnection(conn)}
                          disabled={isConnecting}
                          className="ml-1 px-3 py-1 rounded-md text-xs font-medium border tp-accent-soft inline-flex items-center gap-1.5 transition hover:brightness-110"
                        >
                          {isConnecting && <Loader2 className="w-3 h-3 animate-spin" />}
                          {isConnected ? 'Open' : 'Connect'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Quiet ER Diagrams Footer / List */}
          {diagrams.length > 0 ? (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--tp-muted)]">
                  ER Diagrams ({diagrams.length})
                </span>
                <button
                  onClick={async () => {
                    const cid = activeConnectionIds[0] ?? connections[0]?.id;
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
                  className="text-[11px] hover:underline inline-flex items-center gap-1"
                  style={{ color: 'var(--tp-accent)' }}
                >
                  <Plus className="w-3 h-3" /> New Diagram
                </button>
              </div>
              <div className="rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] divide-y divide-[var(--tp-border)] overflow-hidden">
                {diagrams.map((d) => (
                  <button
                    key={d.id}
                    onClick={() =>
                      openPanel({
                        panelId: `diagram_${d.id}`,
                        kind: 'er_diagram',
                        title: d.name,
                        connectionId: d.connectionId || connections[0]?.id || '',
                        diagramId: d.id,
                      })
                    }
                    className="w-full px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[var(--tp-elevated)]/55 text-left transition"
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <Network className="w-3.5 h-3.5 text-indigo-400" />
                      {d.name}
                    </span>
                    <span className="text-[11px] text-[var(--tp-muted)]">
                      {d.tables.length} tables • {d.relations.length} FKs
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end">
              <button
                onClick={async () => {
                  const cid = activeConnectionIds[0] ?? connections[0]?.id;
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
                className="text-xs text-[var(--tp-muted)] hover:text-[var(--tp-text)] inline-flex items-center gap-1.5 transition"
              >
                <Network className="w-3.5 h-3.5 text-indigo-400" /> Create ER Diagram
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Storage Path Bar */}
      {storagePaths && (
        <div className="h-8 px-4 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-[11px] text-[var(--tp-muted)]">
          <div className="truncate font-mono" title={storagePaths.embeddedDbDir}>
            Local DB Folder: {storagePaths.embeddedDbDir}
          </div>
          {storagePaths.embeddedDbDir.startsWith('/') && (
            <button
              onClick={() => revealPathInFinder(storagePaths.embeddedDbDir)}
              className="inline-flex items-center gap-1 hover:underline shrink-0 ml-3"
              style={{ color: 'var(--tp-accent)' }}
            >
              <FolderOpen className="w-3 h-3" /> Reveal Folder
            </button>
          )}
        </div>
      )}
    </div>
  );
}
