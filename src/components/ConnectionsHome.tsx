import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  Container,
  Copy,
  Cpu,
  Download,
  Edit3,
  FolderOpen,
  Loader2,
  Lock,
  Network,
  Play,
  Plus,
  PowerOff,
  RefreshCw,
  RotateCw,
  Search,
  Server,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import { fetchManagedInstanceLogs, revealPathInFinder } from '../engines/engineService';
import { getEngineCapabilities } from '../engines/sqlDialect';
import {
  ConnectionProfile,
  DetectedDbInstance,
  EngineKind,
  ManagedLocalInstance,
} from '../types/workbench';
import { EngineIcon } from './EngineBadge';

interface ConnectionsHomeProps {
  onNewConnection: (
    defaultEngine?: EngineKind,
    prefill?: Partial<ConnectionProfile>,
    defaultMode?: 'local' | 'remote'
  ) => void;
  onEditConnection: (profile: ConnectionProfile) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

export function ConnectionsHome({
  onNewConnection,
  onEditConnection,
}: ConnectionsHomeProps) {
  const {
    connections,
    runtimes,
    managedInstances,
    instanceBusyIds,
    activeConnectionIds,
    connectingIds,
    diagrams,
    storagePaths,
    discovery,
    scanningDiscovery,
    refreshRuntimes,
    downloadRuntimeEngine,
    refreshManagedInstances,
    startServerInstance,
    stopServerInstance,
    restartServerInstance,
    refreshDiscovery,
    connectToProfile,
    disconnectProfile,
    deleteConnection,
    openPanel,
    createBlankDiagram,
  } = useWorkbenchStore();

  const [error, setError] = useState<string | null>(null);
  const [othersOpen, setOthersOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [logsModal, setLogsModal] = useState<{ name: string; logs: string } | null>(null);
  const [promptTarget, setPromptTarget] = useState<ConnectionProfile | null>(null);
  const [promptUser, setPromptUser] = useState('');
  const [promptPassword, setPromptPassword] = useState('');
  const [promptError, setPromptError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConnectionProfile | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    refreshRuntimes().catch(() => {});
    refreshManagedInstances().catch(() => {});
    refreshDiscovery().catch(() => {});
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshManagedInstances().catch(() => {});
        refreshDiscovery().catch(() => {});
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [refreshRuntimes, refreshManagedInstances, refreshDiscovery]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(key);
    setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 1500);
  };

  const filteredConnections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        getEngineCapabilities(c.engine).label.toLowerCase().includes(q) ||
        (c.database ?? '').toLowerCase().includes(q) ||
        (c.username ?? '').toLowerCase().includes(q) ||
        (c.uri ?? '').toLowerCase().includes(q)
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
          profile.engine === 'mongo'
            ? 'show collections;'
            : profile.engine === 'redis'
              ? 'PING'
              : '',
      });
    }
  };

  const handleOpenConnection = async (
    profile: ConnectionProfile,
    credOverride?: { username?: string; password?: string }
  ) => {
    if (
      profile.requirePasswordPrompt &&
      !credOverride &&
      !activeConnectionIds.includes(profile.id)
    ) {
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

  const handleOpenLogs = async (inst: ManagedLocalInstance) => {
    try {
      const logs = await fetchManagedInstanceLogs(inst.id);
      setLogsModal({ name: inst.name, logs: logs || 'No logs recorded yet.' });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const findSavedMatch = (item: DetectedDbInstance) =>
    connections.find(
      (c) =>
        (c.host || '127.0.0.1') === item.host &&
        Number(c.port) === Number(item.port)
    );

  const detected = discovery?.detected ?? [];
  const activeCount = activeConnectionIds.length;
  const runningInstancesCount = managedInstances.filter((i) => i.status === 'running').length;

  return (
    <div className="h-full flex flex-col bg-[var(--tp-bg)] text-[var(--tp-text)]">
      <div className="flex-1 overflow-y-auto px-6 py-8">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-lg font-semibold tracking-tight">Connections</h1>
                {runningInstancesCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    {runningInstancesCount} local server{runningInstancesCount > 1 ? 's' : ''} running
                  </span>
                )}
                {activeCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium tp-accent-soft border">
                    {activeCount} connected
                  </span>
                )}
                {detected.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--tp-elevated)] border border-[var(--tp-border)] text-[var(--tp-muted)]">
                    {detected.length} external detected
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--tp-muted)] mt-0.5">
                Download &amp; run real MySQL, PostgreSQL, MongoDB, or Redis servers locally with
                real ports and connection URLs, or connect to Docker / remote hosts.
              </p>
            </div>

            <button
              onClick={() => onNewConnection('mysql', undefined, 'local')}
              className="px-3.5 py-2 rounded-lg text-xs font-medium tp-accent-btn inline-flex items-center gap-1.5 shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" /> New Server / Connection
            </button>
          </div>

          {/* Quick Create & Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--tp-border)]">
            <div className="flex flex-wrap items-center gap-1.5 relative">
              <span className="text-[11px] text-[var(--tp-muted)] mr-1">Quick start:</span>
              <button
                onClick={() => onNewConnection('mysql', undefined, 'local')}
                className="px-2.5 py-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1.5 transition"
              >
                <EngineIcon engine="mysql" className="w-3.5 h-3.5" /> MySQL
              </button>
              <button
                onClick={() => onNewConnection('postgres', undefined, 'local')}
                className="px-2.5 py-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] text-xs font-medium inline-flex items-center gap-1.5 transition"
              >
                <EngineIcon engine="postgres" className="w-3.5 h-3.5" /> PGSQL
              </button>
              <button
                onClick={() => onNewConnection('mongo', undefined, 'local')}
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
                        ['sqlite', 'SQLite'],
                        ['mssql', 'SQL Server'],
                        ['redis', 'Redis'],
                      ] as const
                    ).map(([eng, label]) => (
                      <button
                        key={eng}
                        onClick={() => {
                          setOthersOpen(false);
                          onNewConnection(eng, undefined, eng === 'redis' ? 'local' : 'remote');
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

            {connections.length > 2 && (
              <div className="relative w-full sm:w-48">
                <Search className="w-3 h-3 text-[var(--tp-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter connections..."
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full pl-7 pr-2.5 py-1 text-xs rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] focus:outline-none"
                />
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-400 whitespace-pre-wrap">
              {error}
            </div>
          )}

          {/* Managed Local Database Runtimes & Processes */}
          <div className="rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] overflow-hidden">
            <div className="px-4 py-2 bg-[var(--tp-elevated)]/65 border-b border-[var(--tp-border)] flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-2 font-medium text-[var(--tp-text)]">
                <Server className="w-3.5 h-3.5 text-blue-400" />
                <span>Local Database Engines (Background OS Processes)</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  refreshRuntimes().catch(() => {});
                  refreshManagedInstances().catch(() => {});
                }}
                className="inline-flex items-center gap-1 text-[var(--tp-muted)] hover:text-[var(--tp-text)] transition"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
            </div>

            {/* Downloadable Runtime Cards (MySQL default first, plus PGSQL, MongoDB, Redis) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-[var(--tp-border)]">
              {runtimes.map((rt) => {
                const dl = rt.downloadState;
                const downloading =
                  dl &&
                  (dl.stage === 'resolving' ||
                    dl.stage === 'downloading' ||
                    dl.stage === 'extracting');
                return (
                  <div
                    key={rt.engine}
                    className="bg-[var(--tp-surface)] px-3.5 py-2.5 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <EngineIcon engine={rt.engine} className="w-4 h-4 shrink-0" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-medium truncate">{rt.shortLabel}</span>
                            {rt.isDefault && !rt.installed && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-blue-500/15 text-blue-400">
                                Default
                              </span>
                            )}
                            {rt.installed && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 font-mono">
                                {rt.installedVersion || 'installed'}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-[var(--tp-muted)] truncate">
                            {rt.installed
                              ? `${rt.activeSource === 'system' ? 'System binary' : 'Downloaded runtime'} • Port ${rt.defaultPort}`
                              : `~${rt.approxSizeMb} MB • ${rt.sourceLabel}`}
                          </div>
                        </div>
                      </div>

                      {rt.installed ? (
                        <button
                          onClick={() => onNewConnection(rt.engine, undefined, 'local')}
                          className="px-2.5 py-1 rounded-md text-[11px] font-medium border tp-accent-soft hover:brightness-110 transition shrink-0 inline-flex items-center gap-1"
                        >
                          <Plus className="w-3 h-3" /> New Server
                        </button>
                      ) : downloading ? (
                        <span className="text-[11px] font-mono text-blue-400 shrink-0">
                          {dl.stage === 'extracting' ? 'Extracting...' : `${dl.percent}%`}
                        </span>
                      ) : (
                        <button
                          onClick={() => downloadRuntimeEngine(rt.engine)}
                          className="px-2.5 py-1 rounded-md text-[11px] font-medium tp-accent-btn transition shrink-0 inline-flex items-center gap-1"
                        >
                          <Download className="w-3 h-3" /> Download
                        </button>
                      )}
                    </div>

                    {downloading && dl && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-[var(--tp-muted)]">
                          <span className="truncate">{dl.message}</span>
                          <span className="font-mono shrink-0 ml-2">
                            {formatBytes(dl.downloadedBytes)}
                            {dl.totalBytes > 0 ? ` / ${formatBytes(dl.totalBytes)}` : ''}
                          </span>
                        </div>
                        <div className="h-1 rounded-full bg-[var(--tp-elevated)] overflow-hidden">
                          <div
                            className="h-full bg-blue-500 transition-all duration-300"
                            style={{ width: `${dl.stage === 'extracting' ? 100 : dl.percent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {dl?.stage === 'error' && dl.error && (
                      <div className="text-[10px] text-rose-400 truncate" title={dl.error}>
                        {dl.error}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Active / Configured Managed Instances with exact Port & Copyable URL */}
            {managedInstances.length > 0 && (
              <div className="border-t border-[var(--tp-border)] divide-y divide-[var(--tp-border)]">
                {managedInstances.map((inst) => {
                  const isRunning = inst.status === 'running';
                  const isBusy = Boolean(instanceBusyIds[inst.id]);
                  const linkedConn = connections.find((c) => c.managedInstanceId === inst.id);
                  return (
                    <div
                      key={inst.id}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 hover:bg-[var(--tp-elevated)]/35 transition"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isRunning ? 'bg-emerald-400' : 'bg-[var(--tp-muted)]/50'
                          }`}
                        />
                        <EngineIcon engine={inst.engine} className="w-4 h-4 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-medium truncate">{inst.name}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                                isRunning
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-[var(--tp-bg)] text-[var(--tp-muted)] border border-[var(--tp-border)]'
                              }`}
                            >
                              {isRunning ? `Running • :${inst.port}` : `Stopped • :${inst.port}`}
                            </span>
                            {isRunning && inst.pid && (
                              <span className="text-[10px] font-mono text-[var(--tp-muted)]">
                                PID {inst.pid}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-1">
                            <code className="text-[11px] font-mono text-[var(--tp-muted)] truncate max-w-[360px]">
                              {inst.url}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyText(inst.id, inst.url)}
                              title="Copy Connection URL"
                              className="px-1.5 py-0.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] hover:bg-[var(--tp-elevated)] text-[10px] inline-flex items-center gap-1 shrink-0"
                            >
                              {copiedId === inst.id ? (
                                <Check className="w-2.5 h-2.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-2.5 h-2.5" />
                              )}
                              {copiedId === inst.id ? 'Copied' : 'URL'}
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isRunning ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => stopServerInstance(inst.id).catch((e) => setError(String(e)))}
                              title="Stop Server"
                              className="px-2 py-1 rounded border border-[var(--tp-border)] hover:text-rose-400 hover:bg-[var(--tp-bg)] text-[11px] inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Square className="w-3 h-3" />
                              )}
                              Stop
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => restartServerInstance(inst.id).catch((e) => setError(String(e)))}
                              title="Restart Server"
                              className="p-1.5 rounded border border-[var(--tp-border)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] hover:bg-[var(--tp-bg)] disabled:opacity-50"
                            >
                              <RotateCw className="w-3 h-3" />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => startServerInstance(inst.id).catch((e) => setError(String(e)))}
                            className="px-2.5 py-1 rounded border tp-accent-soft text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Play className="w-3 h-3" />
                            )}
                            Start
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenLogs(inst)}
                          title="Server Logs"
                          className="p-1.5 rounded border border-[var(--tp-border)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] hover:bg-[var(--tp-bg)]"
                        >
                          <Terminal className="w-3 h-3" />
                        </button>
                        {linkedConn && (
                          <button
                            type="button"
                            onClick={() => handleOpenConnection(linkedConn)}
                            className="px-2.5 py-1 rounded tp-accent-btn text-[11px] font-medium"
                          >
                            {activeConnectionIds.includes(linkedConn.id) ? 'Open' : 'Connect'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Auto-Detected Running External & Docker DB Servers */}
          <div className="rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] overflow-hidden">
            <div className="px-4 py-2 bg-[var(--tp-elevated)]/65 border-b border-[var(--tp-border)] flex items-center justify-between text-[11px]">
              <div className="flex items-center gap-2 font-medium text-[var(--tp-text)]">
                <Activity className="w-3.5 h-3.5 text-emerald-400" />
                <span>External Docker &amp; System Databases</span>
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
                  No external Docker containers or standalone DB processes detected on standard ports.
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
                              onNewConnection(
                                item.engine,
                                {
                                  name: item.containerName
                                    ? `${item.label} (${item.containerName})`
                                    : `${item.label} (${item.port})`,
                                  engine: item.engine,
                                  host: item.host,
                                  port: item.port,
                                },
                                'remote'
                              )
                            }
                            className="px-3 py-1 rounded-md text-xs font-medium tp-accent-btn transition"
                          >
                            Set Up &amp; Connect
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
            <div className="rounded-xl border border-dashed border-[var(--tp-border)] bg-[var(--tp-surface)] px-6 py-8 text-center space-y-3">
              <div className="text-sm font-medium">No saved connections yet</div>
              <p className="text-xs text-[var(--tp-muted)] max-w-md mx-auto leading-relaxed">
                Download MySQL above (or create a PostgreSQL / MongoDB / Redis local server) or
                connect via URL to a Docker or cloud database.
              </p>
              <div className="pt-1">
                <button
                  onClick={() => onNewConnection('mysql', undefined, 'local')}
                  className="px-4 py-1.5 rounded-lg text-xs font-medium tp-accent-btn inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Start Local MySQL Server
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] divide-y divide-[var(--tp-border)] overflow-hidden">
              {filteredConnections.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[var(--tp-muted)]">
                  No connections matching &ldquo;{search}&rdquo;.
                </div>
              ) : (
                filteredConnections.map((conn) => {
                  const isConnected = activeConnectionIds.includes(conn.id);
                  const isConnecting = Boolean(connectingIds[conn.id]);
                  const caps = getEngineCapabilities(conn.engine);
                  const hasAuth = Boolean(conn.password || conn.requirePasswordPrompt);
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
                            {conn.managedInstanceId && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/12 text-blue-400">
                                Local Process
                              </span>
                            )}
                            {isConnected && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--tp-muted)] truncate mt-0.5">
                            {caps.label}
                            {conn.database ? ` • ${conn.database}` : ''}
                            {conn.username ? ` • ${conn.username}` : ''}
                            {conn.host ? ` • ${conn.host}:${conn.port || ''}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {conn.uri && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              copyText(`conn_${conn.id}`, conn.uri!);
                            }}
                            title={`Copy URL (${conn.uri})`}
                            className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] hover:bg-[var(--tp-elevated)] text-[10px] font-mono text-[var(--tp-muted)] hover:text-[var(--tp-text)] inline-flex items-center gap-1"
                          >
                            {copiedId === `conn_${conn.id}` ? (
                              <Check className="w-2.5 h-2.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-2.5 h-2.5" />
                            )}
                            :{conn.port || caps.defaultPort}
                          </button>
                        )}
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition">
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

          {/* ER Diagrams */}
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
                      c?.engine ?? 'mysql'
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
                    c?.engine ?? 'mysql'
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
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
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
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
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

      {/* Server Logs Modal */}
      {logsModal && (
        <div
          onClick={() => setLogsModal(null)}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden text-xs flex flex-col max-h-[80vh]"
          >
            <div className="px-4 py-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2">
                <Terminal className="w-4 h-4 text-blue-400" />
                {logsModal.name} — Server Log
              </span>
              <button
                type="button"
                onClick={() => setLogsModal(null)}
                className="text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="p-4 overflow-auto font-mono text-[11px] leading-relaxed bg-[var(--tp-bg)] whitespace-pre-wrap">
              {logsModal.logs}
            </pre>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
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
                {deleteTarget.managedInstanceId
                  ? 'This will stop the local database server process and delete its database files from disk.'
                  : deleteTarget.isEmbedded
                    ? 'This removes the connection profile and permanently deletes its SQLite database file from disk.'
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
          <div className="truncate font-mono" title={storagePaths.instancesDir || storagePaths.appDataDir}>
            Data Dir: {storagePaths.instancesDir || storagePaths.appDataDir}
          </div>
          {storagePaths.appDataDir.startsWith('/') && (
            <button
              onClick={() => revealPathInFinder(storagePaths.appDataDir)}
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
