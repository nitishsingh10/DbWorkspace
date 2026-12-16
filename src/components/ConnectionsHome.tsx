import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  Container,
  Copy,
  Cpu,
  Edit3,
  FolderOpen,
  Loader2,
  Lock,
  Network,
  Plug,
  Plus,
  PowerOff,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import { revealPathInFinder } from '../engines/engineService';
import { getEngineCapabilities } from '../engines/sqlDialect';
import { ConnectionProfile, DetectedDbInstance, EngineKind } from '../types/workbench';
import { EngineIcon } from './EngineBadge';

interface ConnectionsHomeProps {
  onNewConnection: (defaultEngine?: EngineKind, prefill?: Partial<ConnectionProfile>) => void;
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
    discovery,
    scanningDiscovery,
    tcpBridges,
    refreshDiscovery,
    connectToProfile,
    disconnectProfile,
    deleteConnection,
    toggleTcpBridge,
    openPanel,
    createBlankDiagram,
  } = useWorkbenchStore();

  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [togglingTcpId, setTogglingTcpId] = useState<string | null>(null);
  const [othersOpen, setOthersOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [promptTarget, setPromptTarget] = useState<ConnectionProfile | null>(null);
  const [promptUser, setPromptUser] = useState('');
  const [promptPassword, setPromptPassword] = useState('');
  const [promptError, setPromptError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConnectionProfile | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    refreshDiscovery();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshDiscovery();
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [refreshDiscovery]);

  const filteredConnections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        getEngineCapabilities(c.engine).label.toLowerCase().includes(q) ||
        (c.database ?? '').toLowerCase().includes(q) ||
        (c.username ?? '').toLowerCase().includes(q)
    );
  }, [connections, search]);

  const openAfterConnect = (
    profile: ConnectionProfile,
    meta: {
      defaultSchema: string;
      schemas: Array<{ name: string; tables: Array<{ name: string }> }>;
    }
  ) => {
    const preferredSchema =
      meta.schemas.find((s) => s.name === meta.defaultSchema && s.tables.length > 0) ||
      meta.schemas.find((s) => s.tables.length > 0) ||
      meta.schemas[0];
    const targetSchemaName = preferredSchema?.name || meta.defaultSchema;
    const firstTable = preferredSchema?.tables[0]?.name;
    if (firstTable && getEngineCapabilities(profile.engine).queryLanguage === 'sql') {
      openPanel({
        panelId: `table_${profile.id}_${targetSchemaName}_${firstTable}`,
        kind: 'table_data',
        title: firstTable,
        connectionId: profile.id,
        schema: targetSchemaName,
        objectName: firstTable,
      });
    } else {
      openPanel({
        kind: 'query',
        title: `SQL — ${profile.name}`,
        connectionId: profile.id,
        schema: targetSchemaName,
        initialSql:
          profile.engine === 'embedded_document' || profile.engine === 'mongo'
            ? 'show collections;'
            : profile.engine === 'embedded_kv' || profile.engine === 'redis'
              ? 'PING'
              : '',
      });
    }
  };

  const handleOpenConnection = async (
    profile: ConnectionProfile,
    credOverride?: { username?: string; password?: string }
  ) => {
    if (profile.requirePasswordPrompt && !credOverride && !activeConnectionIds.includes(profile.id)) {
      setPromptTarget(profile);
      setPromptUser(profile.username || '');
      setPromptPassword('');
      setPromptError(null);
      return;
    }

    setError(null);
    try {
      const meta = await connectToProfile(profile.id, credOverride);
      openAfterConnect(profile, meta);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/password required|access denied/i.test(msg)) {
        setPromptTarget(profile);
        setPromptUser(credOverride?.username ?? profile.username ?? '');
        setPromptPassword('');
        setPromptError(msg);
      } else {
        setError(msg);
      }
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptTarget) return;
    setPromptError(null);
    try {
      const meta = await connectToProfile(promptTarget.id, {
        username: promptUser.trim() || undefined,
        password: promptPassword,
      });
      const unlocked = promptTarget;
      setPromptTarget(null);
      setPromptPassword('');
      openAfterConnect(unlocked, meta);
    } catch (err) {
      setPromptError(err instanceof Error ? err.message : String(err));
    }
  };

  const findSavedMatch = (item: DetectedDbInstance) =>
    connections.find(
      (c) =>
        !c.isEmbedded &&
        (c.host || '127.0.0.1') === item.host &&
        Number(c.port) === Number(item.port)
    );

  const detected = discovery?.detected ?? [];
  const activeCount = activeConnectionIds.length;

  return (
    <div className="h-full flex flex-col bg-[var(--tp-bg)] text-[var(--tp-text)]">
      {/* Main Area */}
      <div className="flex-1 overflow-y-auto px-6 py-8">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Calm Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-lg font-semibold tracking-tight">Connections</h1>
                {activeCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    {activeCount} active
                  </span>
                )}
                {detected.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium tp-accent-soft border">
                    {detected.length} detected locally
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--tp-muted)] mt-0.5">
                Start a zero-install local database or connect to a running server or Docker container.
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

          {/* Auto-Detected Running Local & Docker DB Servers */}
          <div className="rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] overflow-hidden">
            <div className="px-4 py-2 bg-[var(--tp-elevated)]/65 border-b border-[var(--tp-border)] flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-2 font-medium text-[var(--tp-text)]">
                <Activity className="w-3.5 h-3.5 text-emerald-400" />
                <span>Running on This Machine (Docker & Local Processes)</span>
              </div>
              <button
                type="button"
                onClick={() => refreshDiscovery()}
                disabled={scanningDiscovery}
                className="inline-flex items-center gap-1 text-[var(--tp-muted)] hover:text-[var(--tp-text)] transition"
              >
                <RefreshCw className={`w-3 h-3 ${scanningDiscovery ? 'animate-spin' : ''}`} />
                <span>{scanningDiscovery ? 'Scanning...' : 'Rescan'}</span>
              </button>
            </div>

            {detected.length === 0 ? (
              <div className="px-4 py-2.5 text-[11px] text-[var(--tp-muted)] flex items-center justify-between gap-2">
                <span>
                  No running Docker DB containers or local DB servers detected on localhost ports.
                </span>
                {discovery && (
                  <span className="shrink-0 opacity-80">
                    Docker: {discovery.dockerAvailable ? 'Ready' : 'Not running'}
                  </span>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[var(--tp-border)]">
                {detected.map((item) => {
                  const savedMatch = findSavedMatch(item);
                  const isSavedConnected = savedMatch
                    ? activeConnectionIds.includes(savedMatch.id)
                    : false;
                  return (
                    <div
                      key={item.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-[var(--tp-elevated)]/40 transition"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                        <EngineIcon engine={item.engine} className="w-4 h-4 shrink-0" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium truncate">
                              {savedMatch ? savedMatch.name : item.label}
                            </span>
                            {item.version && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--tp-bg)] border border-[var(--tp-border)] text-[var(--tp-muted)] font-mono">
                                {item.version}
                              </span>
                            )}
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-400 inline-flex items-center gap-1">
                              {item.source === 'docker' ? (
                                <Container className="w-2.5 h-2.5" />
                              ) : (
                                <Cpu className="w-2.5 h-2.5" />
                              )}
                              {item.source === 'docker' ? 'Docker' : 'Running'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--tp-muted)] truncate mt-0.5 font-mono">
                            {item.sourceDetail} • {item.host}:{item.port}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {savedMatch ? (
                          <button
                            onClick={() => handleOpenConnection(savedMatch)}
                            className="px-3 py-1 rounded-md text-xs font-medium border tp-accent-soft hover:brightness-110 transition"
                          >
                            {isSavedConnected ? 'Open' : 'Connect'}
                          </button>
                        ) : (
                          <button
                            onClick={() =>
                              onNewConnection(item.engine, {
                                name: item.containerName
                                  ? `${item.label} (${item.containerName})`
                                  : `${item.label} (${item.port})`,
                                engine: item.engine,
                                host: item.host,
                                port: item.port,
                                isEmbedded: false,
                              })
                            }
                            className="px-3 py-1 rounded-md text-xs font-medium tp-accent-btn transition"
                          >
                            Set Up & Connect
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Saved Connections List */}
          {connections.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--tp-border)] bg-[var(--tp-surface)] px-6 py-10 text-center space-y-3">
              <div className="text-sm font-medium">Ready to explore databases</div>
              <p className="text-xs text-[var(--tp-muted)] max-w-md mx-auto leading-relaxed">
                Pick MySQL, PostgreSQL, or MongoDB above to spin up an instant local database on
                your machine with optional username/password, or connect to a running server above.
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
                  const hasAuth = Boolean(conn.password || conn.requirePasswordPrompt);
                  const supportsTcp =
                    conn.engine === 'embedded_mysql' || conn.engine === 'embedded_postgres';
                  const bridge = tcpBridges[conn.id];
                  const isTogglingTcp = togglingTcpId === conn.id;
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
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13px] font-medium truncate">{conn.name}</span>
                            {hasAuth && (
                              <span title="Password protected" className="text-[var(--tp-muted)]">
                                <Lock className="w-3 h-3" />
                              </span>
                            )}
                            {isConnected && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                                Active
                              </span>
                            )}
                            {bridge?.running && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigator.clipboard?.writeText(bridge.uri).catch(() => {});
                                  setCopiedId(conn.id);
                                  setTimeout(() => setCopiedId(null), 1600);
                                }}
                                title={`Click to copy backend URI: ${bridge.uri}`}
                                className="text-[10px] px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-400 font-mono inline-flex items-center gap-1 hover:bg-sky-500/25 transition"
                              >
                                <Plug className="w-2.5 h-2.5" />
                                <span>
                                  {copiedId === conn.id
                                    ? 'Copied URI!'
                                    : `${bridge.host}:${bridge.port}`}
                                </span>
                                {copiedId === conn.id ? (
                                  <Check className="w-2.5 h-2.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5 opacity-75" />
                                )}
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--tp-muted)] truncate mt-0.5">
                            {caps.label}
                            {conn.database ? ` • ${conn.database}` : ''}
                            {conn.username ? ` • ${conn.username}` : ''}
                            {!conn.isEmbedded && conn.host ? ` • ${conn.host}:${conn.port || ''}` : ''}
                            {bridge?.running ? ` • Backend: ${bridge.uri}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition">
                          {supportsTcp && (
                            <button
                              type="button"
                              disabled={isTogglingTcp}
                              onClick={async (e) => {
                                e.stopPropagation();
                                setTogglingTcpId(conn.id);
                                setError(null);
                                try {
                                  await toggleTcpBridge(conn.id, !bridge?.running);
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : String(err));
                                } finally {
                                  setTogglingTcpId(null);
                                }
                              }}
                              title={
                                bridge?.running
                                  ? `Stop external backend TCP port (${bridge.port})`
                                  : `Expose TCP port for external backends (${
                                      conn.tcpPort ||
                                      (conn.engine === 'embedded_postgres' ? 5433 : 3307)
                                    })`
                              }
                              className={`p-1.5 rounded-md hover:bg-[var(--tp-bg)] ${
                                bridge?.running
                                  ? 'text-sky-400 hover:text-rose-400'
                                  : 'text-[var(--tp-muted)] hover:text-sky-400'
                              }`}
                            >
                              {isTogglingTcp ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Plug className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                          {isConnected && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                disconnectProfile(conn.id);
                              }}
                              title="Disconnect"
                              className="p-1.5 rounded-md text-[var(--tp-muted)] hover:text-rose-400 hover:bg-[var(--tp-bg)]"
                            >
                              <PowerOff className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditConnection(conn);
                            }}
                            title="Edit Connection"
                            className="p-1.5 rounded-md text-[var(--tp-muted)] hover:text-[var(--tp-text)] hover:bg-[var(--tp-bg)]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget(conn);
                            }}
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

      {/* Password Prompt Modal */}
      {promptTarget && (
        <div
          onClick={() => setPromptTarget(null)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleUnlockSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden text-xs"
          >
            <div className="px-4 py-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2">
                <Lock className="w-3.5 h-3.5" style={{ color: 'var(--tp-accent)' }} />
                Unlock {promptTarget.name}
              </span>
              <button
                type="button"
                onClick={() => setPromptTarget(null)}
                className="text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                  Username
                </label>
                <input
                  value={promptUser}
                  onChange={(e) => setPromptUser(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                  Password
                </label>
                <input
                  autoFocus
                  type="password"
                  value={promptPassword}
                  onChange={(e) => setPromptPassword(e.target.value)}
                  placeholder="Enter database password"
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
                />
              </div>
              {promptError && <div className="text-rose-400 text-[11px]">{promptError}</div>}
            </div>
            <div className="px-4 py-3 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptTarget(null)}
                className="px-3 py-1.5 text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-md font-medium tp-accent-btn">
                Connect
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div
          onClick={() => !deleting && setDeleteTarget(null)}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden text-xs"
          >
            <div className="px-4 py-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2 text-rose-400">
                <Trash2 className="w-3.5 h-3.5" />
                Delete Connection
              </span>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2 text-[var(--tp-muted)] leading-relaxed">
              <p className="text-[var(--tp-text)] font-medium">
                Delete &ldquo;{deleteTarget.name}&rdquo;?
              </p>
              <p>
                {deleteTarget.isEmbedded
                  ? 'This removes the connection profile and permanently deletes its local database files from disk.'
                  : 'This removes the saved connection profile from DbWorkspace (your remote database server is untouched).'}
              </p>
            </div>
            <div className="px-4 py-3 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={async () => {
                  const targetId = deleteTarget.id;
                  setDeleting(true);
                  try {
                    await deleteConnection(targetId);
                    setDeleteTarget(null);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="px-4 py-1.5 rounded-md font-medium bg-rose-600 hover:bg-rose-500 text-white inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {deleting && <Loader2 className="w-3 h-3 animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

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
