import React, { useState } from 'react';
import {
  ChevronDown,
  Edit3,
  FolderOpen,
  Loader2,
  Network,
  Plus,
  PowerOff,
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
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--tp-border)]">
            <div>
              <h1 className="text-base font-semibold">Connections</h1>
              <p className="text-xs text-[var(--tp-muted)]">
                Connect to an external database or create a local inbuilt database.
              </p>
            </div>

            <div className="flex items-center gap-1.5 relative">
              <button
                onClick={() => onNewConnection('embedded_mysql')}
                className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1.5"
              >
                <EngineIcon engine="mysql" className="w-3.5 h-3.5" /> MySQL
              </button>
              <button
                onClick={() => onNewConnection('embedded_postgres')}
                className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1.5"
              >
                <EngineIcon engine="postgres" className="w-3.5 h-3.5" /> PGSQL
              </button>
              <button
                onClick={() => onNewConnection('embedded_document')}
                className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1.5"
              >
                <EngineIcon engine="mongo" className="w-3.5 h-3.5" /> Mongo
              </button>

              <div className="relative">
                <button
                  onClick={() => setOthersOpen((v) => !v)}
                  className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1"
                >
                  Others <ChevronDown className="w-3 h-3" />
                </button>
                {othersOpen && (
                  <div className="absolute right-0 mt-1 w-44 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] shadow-xl z-20 py-1 text-xs">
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
                        className="w-full px-3 py-1.5 text-left hover:bg-[var(--tp-elevated)] flex items-center gap-2"
                      >
                        <EngineIcon engine={eng} className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                onClick={() => onNewConnection('embedded_mysql')}
                className="ml-1 px-3 py-1.5 rounded bg-blue-500 hover:bg-blue-400 text-white text-xs font-medium inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> New
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {error}
            </div>
          )}

          {/* Connections List (TablePlus clean table/list style) */}
          {connections.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--tp-border)] bg-[var(--tp-surface)] p-10 text-center space-y-3">
              <div className="text-sm font-medium">No connections yet</div>
              <p className="text-xs text-[var(--tp-muted)] max-w-md mx-auto">
                Create a connection using MySQL, PGSQL, MongoDB, or other engines. Inbuilt local
                databases start empty with zero external installation required.
              </p>
              <div className="flex justify-center gap-2 pt-2">
                <button
                  onClick={() => onNewConnection('embedded_mysql')}
                  className="px-3.5 py-1.5 rounded bg-blue-500 hover:bg-blue-400 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Create Connection
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] divide-y divide-[var(--tp-border)] overflow-hidden">
              {connections.map((conn) => {
                const isConnected = activeConnectionIds.includes(conn.id);
                const isConnecting = Boolean(connectingIds[conn.id]);
                const caps = getEngineCapabilities(conn.engine);
                return (
                  <div
                    key={conn.id}
                    onDoubleClick={() => handleOpenConnection(conn)}
                    className="group px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-[var(--tp-elevated)]/60 cursor-pointer transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: conn.color || caps.accentColor }}
                      />
                      <EngineIcon engine={conn.engine} className="w-4 h-4 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold truncate">{conn.name}</span>
                          {isConnected && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-medium">
                              Connected
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--tp-muted)] font-mono truncate">
                          {caps.label} •{' '}
                          {conn.isEmbedded
                            ? conn.filePath || conn.database || 'Local Storage'
                            : conn.filePath ||
                              `${conn.host || '127.0.0.1'}:${conn.port || ''}/${conn.database || ''}`}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleOpenConnection(conn)}
                        disabled={isConnecting}
                        className="px-2.5 py-1 rounded text-xs font-medium bg-blue-500/15 hover:bg-blue-500/25 text-blue-400 inline-flex items-center gap-1"
                      >
                        {isConnecting && <Loader2 className="w-3 h-3 animate-spin" />}
                        {isConnected ? 'Open' : 'Connect'}
                      </button>
                      {isConnected && (
                        <button
                          onClick={() => disconnectProfile(conn.id)}
                          title="Disconnect"
                          className="p-1.5 rounded text-[var(--tp-muted)] hover:text-rose-400"
                        >
                          <PowerOff className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => onEditConnection(conn)}
                        title="Edit"
                        className="p-1.5 rounded text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => deleteConnection(conn.id)}
                        title="Delete"
                        className="p-1.5 rounded text-[var(--tp-muted)] hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ER Diagrams section (only shown compactly) */}
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--tp-muted)]">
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
                className="text-xs text-blue-400 hover:underline inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> New Diagram
              </button>
            </div>

            {diagrams.length > 0 && (
              <div className="rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] divide-y divide-[var(--tp-border)]">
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
                    className="w-full px-4 py-2 flex items-center justify-between text-xs hover:bg-[var(--tp-elevated)]/60 text-left"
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
            )}
          </div>
        </div>
      </div>

      {/* Bottom Storage Path Bar */}
      {storagePaths && (
        <div className="h-8 px-4 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-[11px] text-[var(--tp-muted)]">
          <div className="truncate font-mono">
            Inbuilt DB Storage: {storagePaths.embeddedDbDir}
          </div>
          {storagePaths.embeddedDbDir.startsWith('/') && (
            <button
              onClick={() => revealPathInFinder(storagePaths.embeddedDbDir)}
              className="inline-flex items-center gap-1 text-blue-400 hover:underline shrink-0 ml-3"
            >
              <FolderOpen className="w-3 h-3" /> Reveal Folder
            </button>
          )}
        </div>
      )}
    </div>
  );
}
