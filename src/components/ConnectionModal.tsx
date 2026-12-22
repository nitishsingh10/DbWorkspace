import React, { useMemo, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Loader2,
  Lock,
  Server,
  X,
  XCircle,
} from 'lucide-react';
import {
  ConnectionProfile,
  EngineKind,
  RuntimeEngineKind,
  TestConnectionResult,
} from '../types/workbench';
import { getEngineCapabilities, normalizeEngineKind } from '../engines/sqlDialect';
import { testDatabaseConnection } from '../engines/engineService';
import { isTauriEnv } from '../engines/storageBridge';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import { EngineIcon } from './EngineBadge';

export type EngineFamilyKey =
  | 'mysql'
  | 'postgres'
  | 'mongo'
  | 'mariadb'
  | 'sqlite'
  | 'mssql'
  | 'redis';

interface FamilyDef {
  key: EngineFamilyKey;
  label: string;
  engine: EngineKind;
  supportsManagedLocal: boolean;
  defaultPort?: number;
}

const TOP_FAMILIES: FamilyDef[] = [
  { key: 'mysql', label: 'MySQL', engine: 'mysql', supportsManagedLocal: true, defaultPort: 3306 },
  {
    key: 'postgres',
    label: 'PostgreSQL',
    engine: 'postgres',
    supportsManagedLocal: true,
    defaultPort: 5432,
  },
  {
    key: 'mongo',
    label: 'MongoDB',
    engine: 'mongo',
    supportsManagedLocal: true,
    defaultPort: 27017,
  },
];

const OTHER_FAMILIES: FamilyDef[] = [
  { key: 'mariadb', label: 'MariaDB', engine: 'mariadb', supportsManagedLocal: false, defaultPort: 3306 },
  { key: 'sqlite', label: 'SQLite', engine: 'sqlite', supportsManagedLocal: false },
  { key: 'mssql', label: 'SQL Server', engine: 'mssql', supportsManagedLocal: false, defaultPort: 1433 },
  { key: 'redis', label: 'Redis', engine: 'redis', supportsManagedLocal: true, defaultPort: 6379 },
];

const ALL_FAMILIES = [...TOP_FAMILIES, ...OTHER_FAMILIES];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

interface ConnectionModalProps {
  initial?: ConnectionProfile | null;
  defaultEngine?: EngineKind;
  defaultMode?: 'local' | 'remote';
  prefill?: Partial<ConnectionProfile>;
  onClose: () => void;
  onSave: (profile: ConnectionProfile, connectNow: boolean, rawPassword?: string) => Promise<void>;
}

const COLORS = ['#3b82f6', '#38bdf8', '#22c55e', '#f59e0b', '#6366f1', '#ec4899', '#ef4444'];

export function ConnectionModal({
  initial,
  defaultEngine = 'mysql',
  defaultMode,
  prefill,
  onClose,
  onSave,
}: ConnectionModalProps) {
  const {
    runtimes,
    storagePaths,
    downloadRuntimeEngine,
    createAndLinkLocalServer,
    connectToProfile,
  } = useWorkbenchStore();

  const seed = initial ?? prefill;
  const seedEngine = normalizeEngineKind(seed?.engine ?? defaultEngine);
  const initialFamily = ALL_FAMILIES.find((f) => f.engine === seedEngine) ?? TOP_FAMILIES[0];

  const [familyKey, setFamilyKey] = useState<EngineFamilyKey>(initialFamily.key);
  const [mode, setMode] = useState<'local' | 'remote'>(() => {
    if (initial) return initial.managedInstanceId ? 'local' : 'remote';
    if (prefill?.host || prefill?.uri) return 'remote';
    if (defaultMode && initialFamily.supportsManagedLocal) return defaultMode;
    return initialFamily.supportsManagedLocal ? 'local' : 'remote';
  });
  const [showOthers, setShowOthers] = useState(
    OTHER_FAMILIES.some((f) => f.key === initialFamily.key)
  );

  const selectedFamily = ALL_FAMILIES.find((f) => f.key === familyKey) ?? TOP_FAMILIES[0];
  const engine: EngineKind = selectedFamily.engine;
  const caps = getEngineCapabilities(engine);
  const isManagedLocalMode = selectedFamily.supportsManagedLocal && mode === 'local';
  const isFileEngine = engine === 'sqlite';

  const runtimeInfo = useMemo(
    () => runtimes.find((r) => r.engine === (engine as RuntimeEngineKind)) ?? null,
    [runtimes, engine]
  );

  const [name, setName] = useState(seed?.name ?? '');
  const [color, setColor] = useState(seed?.color ?? caps.accentColor);
  const [host, setHost] = useState(seed?.host ?? '127.0.0.1');
  const [port, setPort] = useState<string>(
    seed?.port ? String(seed.port) : initial || prefill?.port ? String(selectedFamily.defaultPort ?? '') : ''
  );
  const [database, setDatabase] = useState(
    seed?.database ?? (engine === 'postgres' ? 'postgres' : engine === 'mongo' || engine === 'mysql' ? 'local_db' : '')
  );
  const [username, setUsername] = useState(
    seed?.username ?? (engine === 'mysql' ? 'root' : engine === 'postgres' ? 'postgres' : '')
  );
  const [password, setPassword] = useState(seed?.password ?? '');
  const [showPassword, setShowPassword] = useState(false);
  const [requirePasswordPrompt, setRequirePasswordPrompt] = useState(
    Boolean(seed?.requirePasswordPrompt)
  );
  const [filePath, setFilePath] = useState(seed?.filePath ?? '');
  const [uri, setUri] = useState(seed?.uri ?? '');
  const [ssl, setSsl] = useState(seed?.ssl ?? false);

  const [copiedUrl, setCopiedUrl] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const previewUrl = useMemo(() => {
    const p = port.trim() || String(selectedFamily.defaultPort || 3306);
    const db = database.trim() || (engine === 'postgres' ? 'postgres' : engine === 'redis' ? '0' : 'local_db');
    const u = username.trim();
    const passPart = password ? `:${encodeURIComponent(password)}` : '';
    if (engine === 'mysql' || engine === 'mariadb') {
      return `mysql://${encodeURIComponent(u || 'root')}${passPart}@127.0.0.1:${p}/${encodeURIComponent(db)}`;
    }
    if (engine === 'postgres') {
      return `postgres://${encodeURIComponent(u || 'postgres')}${passPart}@127.0.0.1:${p}/${encodeURIComponent(db)}`;
    }
    if (engine === 'mongo') {
      const auth = u && password ? `${encodeURIComponent(u)}:${encodeURIComponent(password)}@` : '';
      return `mongodb://${auth}127.0.0.1:${p}/${encodeURIComponent(db)}${auth ? '?authSource=admin' : ''}`;
    }
    if (engine === 'redis') {
      const auth = password ? `:${encodeURIComponent(password)}@` : '';
      return `redis://${auth}127.0.0.1:${p}/0`;
    }
    return '';
  }, [engine, port, database, username, password, selectedFamily.defaultPort]);

  const handleSelectFamily = (fam: FamilyDef) => {
    setFamilyKey(fam.key);
    const nextMode = fam.supportsManagedLocal && mode === 'local' ? 'local' : fam.supportsManagedLocal && !initial ? 'local' : 'remote';
    setMode(nextMode);
    setColor(getEngineCapabilities(fam.engine).accentColor);
    if (!initial) {
      setPort(nextMode === 'remote' && fam.defaultPort ? String(fam.defaultPort) : '');
      setDatabase(
        fam.engine === 'postgres'
          ? 'postgres'
          : fam.engine === 'mysql' || fam.engine === 'mongo'
            ? 'local_db'
            : ''
      );
      setUsername(fam.engine === 'mysql' ? 'root' : fam.engine === 'postgres' ? 'postgres' : '');
    }
    setTestResult(null);
    setError(null);
  };

  const applyUriFields = (rawVal: string, showParseError = false) => {
    const trimmed = rawVal.trim();
    if (!trimmed) {
      setError(null);
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (!parsed.hostname) return;
      const proto = parsed.protocol.replace(':', '').toLowerCase();
      if (proto.startsWith('mysql')) {
        setFamilyKey('mysql');
        setMode('remote');
      } else if (proto.startsWith('mariadb')) {
        setFamilyKey('mariadb');
        setMode('remote');
      } else if (proto.startsWith('postgres')) {
        setFamilyKey('postgres');
        setMode('remote');
      } else if (proto.startsWith('mongodb')) {
        setFamilyKey('mongo');
        setMode('remote');
      } else if (proto.startsWith('mssql') || proto.startsWith('sqlserver')) {
        setFamilyKey('mssql');
        setMode('remote');
      } else if (proto.startsWith('redis')) {
        setFamilyKey('redis');
        setMode('remote');
        setSsl(proto === 'rediss');
      }
      if (parsed.hostname) setHost(parsed.hostname);
      if (parsed.port) setPort(parsed.port);
      if (parsed.username) setUsername(decodeURIComponent(parsed.username));
      if (parsed.password) setPassword(decodeURIComponent(parsed.password));
      if (parsed.pathname && parsed.pathname !== '/') {
        setDatabase(decodeURIComponent(parsed.pathname.slice(1)));
      }
      if (parsed.searchParams.get('sslmode') === 'require') setSsl(true);
      setError(null);
    } catch {
      if (showParseError) {
        setError('Invalid URL. Format: protocol://user:pass@host:port/database');
      }
    }
  };

  const handlePickFile = async () => {
    if (!isTauriEnv()) return;
    const selected = await openDialog({
      multiple: false,
      title: 'Select SQLite File',
      filters: [{ name: 'SQLite Database', extensions: ['db', 'sqlite', 'sqlite3'] }],
    });
    if (typeof selected === 'string') {
      setFilePath(selected);
      if (!name.trim()) {
        setName(selected.split(/[/\\]/).pop() || 'SQLite');
      }
    }
  };

  const buildRemoteProfile = (includeRawPassword = false): ConnectionProfile => ({
    id: initial?.id ?? `conn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name:
      name.trim() ||
      (isFileEngine
        ? `SQLite (${filePath.split(/[/\\]/).pop() || 'Local'})`
        : `${selectedFamily.label} (${host})`),
    engine,
    color,
    host: isFileEngine ? undefined : host.trim() || '127.0.0.1',
    port: isFileEngine ? undefined : port ? Number(port) : caps.defaultPort,
    database:
      database.trim() ||
      (engine === 'postgres' ? 'postgres' : engine === 'mysql' ? 'local_db' : undefined),
    username: username.trim() || undefined,
    password: includeRawPassword
      ? password || undefined
      : requirePasswordPrompt
        ? undefined
        : password || undefined,
    filePath: isFileEngine ? filePath.trim() || undefined : undefined,
    uri: isFileEngine ? undefined : uri.trim() || undefined,
    ssl,
    managedInstanceId: initial?.managedInstanceId,
    isEmbedded: isFileEngine,
    requirePasswordPrompt: requirePasswordPrompt || undefined,
    createdAt: initial?.createdAt ?? new Date().toISOString(),
    lastConnectedAt: initial?.lastConnectedAt,
  });

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await testDatabaseConnection(buildRemoteProfile(true));
      setTestResult(res);
    } catch (e) {
      setTestResult({
        ok: false,
        message: e instanceof Error ? e.message : String(e),
        latencyMs: 0,
      });
    } finally {
      setTesting(false);
    }
  };

  const ensureRuntimeReadyForModal = async (targetEngine: RuntimeEngineKind) => {
    const cur = useWorkbenchStore
      .getState()
      .runtimes.find((r) => r.engine === targetEngine);
    if (cur?.installed) return;

    setStatusNote(`Downloading official ${selectedFamily.label} server runtime...`);
    await downloadRuntimeEngine(targetEngine);

    // Wait for background install to complete cleanly
    while (true) {
      await new Promise((r) => setTimeout(r, 500));
      const latest = useWorkbenchStore
        .getState()
        .runtimes.find((r) => r.engine === targetEngine);
      if (latest?.installed) return;
      if (latest?.downloadState?.stage === 'error') {
        throw new Error(latest.downloadState.error || `Failed to install ${selectedFamily.label}`);
      }
      if (!latest?.downloadState) {
        await useWorkbenchStore.getState().refreshRuntimes();
      }
    }
  };

  const handleSubmit = async (connectNow: boolean) => {
    setSaving(true);
    setError(null);
    setStatusNote(null);
    try {
      if (isManagedLocalMode && !initial?.managedInstanceId) {
        const runtimeEngine = engine as RuntimeEngineKind;
        await ensureRuntimeReadyForModal(runtimeEngine);
        setStatusNote(`Initializing and starting real ${selectedFamily.label} process...`);
        const { profile } = await createAndLinkLocalServer({
          name: name.trim() || `${selectedFamily.label} Local`,
          engine: runtimeEngine,
          port: port.trim() ? Number(port.trim()) : undefined,
          database:
            database.trim() ||
            (runtimeEngine === 'postgres'
              ? 'postgres'
              : runtimeEngine === 'redis'
                ? '0'
                : 'local_db'),
          username: username.trim(),
          password,
          color,
          requirePasswordPrompt,
        });
        if (connectNow) {
          await connectToProfile(
            profile.id,
            requirePasswordPrompt ? { username: username.trim() || undefined, password } : undefined
          );
        }
        onClose();
        return;
      }

      await onSave(buildRemoteProfile(false), connectNow, password || undefined);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
      setStatusNote(null);
    }
  };

  const dl = runtimeInfo?.downloadState;
  const isDlActive =
    dl && (dl.stage === 'resolving' || dl.stage === 'downloading' || dl.stage === 'extracting');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-xl rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)]">
          <div className="flex items-center gap-2">
            <EngineIcon engine={engine} className="w-4 h-4" />
            <h2 className="text-sm font-semibold">
              {initial ? 'Edit Connection' : 'New Database Server / Connection'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4 text-xs">
          {/* Primary Top 3 */}
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[var(--tp-muted)]">Database Engine</div>
            <div className="grid grid-cols-3 gap-2">
              {TOP_FAMILIES.map((fam) => {
                const active = familyKey === fam.key;
                return (
                  <button
                    key={fam.key}
                    type="button"
                    disabled={Boolean(initial)}
                    onClick={() => handleSelectFamily(fam)}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-md border font-medium transition disabled:opacity-75 ${
                      active
                        ? 'border-blue-500 bg-blue-500/12 text-[var(--tp-text)]'
                        : 'border-[var(--tp-border)] bg-[var(--tp-bg)] hover:border-[var(--tp-muted)] text-[var(--tp-muted)]'
                    }`}
                  >
                    <EngineIcon engine={fam.engine} className="w-4 h-4 shrink-0" />
                    <span>{fam.label}</span>
                  </button>
                );
              })}
            </div>

            {!initial && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowOthers((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--tp-muted)] hover:text-[var(--tp-text)] py-1"
                >
                  {showOthers ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <span>Others (MariaDB, SQLite, SQL Server, Redis)</span>
                </button>

                {showOthers && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1.5">
                    {OTHER_FAMILIES.map((fam) => {
                      const active = familyKey === fam.key;
                      return (
                        <button
                          key={fam.key}
                          type="button"
                          onClick={() => handleSelectFamily(fam)}
                          className={`flex items-center gap-1.5 px-2.5 py-2 rounded-md border text-[11px] font-medium transition ${
                            active
                              ? 'border-blue-500 bg-blue-500/12 text-[var(--tp-text)]'
                              : 'border-[var(--tp-border)] bg-[var(--tp-bg)] hover:border-[var(--tp-muted)] text-[var(--tp-muted)]'
                          }`}
                        >
                          <EngineIcon engine={fam.engine} className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{fam.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Local Managed Server vs Remote URL */}
          {selectedFamily.supportsManagedLocal && !initial && (
            <div className="flex items-center gap-1 p-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-bg)] w-fit">
              <button
                type="button"
                onClick={() => {
                  setMode('local');
                  setPort('');
                }}
                className={`px-3 py-1 rounded text-xs font-medium transition ${
                  mode === 'local'
                    ? 'tp-accent-btn'
                    : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
                }`}
              >
                Local Server (Real Process)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('remote');
                  if (!port && selectedFamily.defaultPort) setPort(String(selectedFamily.defaultPort));
                }}
                className={`px-3 py-1 rounded text-xs font-medium transition ${
                  mode === 'remote'
                    ? 'tp-accent-btn'
                    : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
                }`}
              >
                Connect via URL / Host
              </button>
            </div>
          )}

          {/* Runtime Download Status Banner in Local Mode */}
          {isManagedLocalMode && runtimeInfo && (
            <div className="rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Server className="w-4 h-4 shrink-0 text-blue-400" />
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {runtimeInfo.installed
                        ? `${runtimeInfo.label} ${runtimeInfo.installedVersion || ''} Ready`
                        : `${runtimeInfo.label} not downloaded yet`}
                    </div>
                    <div className="text-[11px] text-[var(--tp-muted)] truncate font-mono">
                      {runtimeInfo.installed
                        ? runtimeInfo.binPath
                        : `${runtimeInfo.sourceLabel} • ~${runtimeInfo.approxSizeMb} MB`}
                    </div>
                  </div>
                </div>
                {!runtimeInfo.installed && !isDlActive && (
                  <button
                    type="button"
                    onClick={() => downloadRuntimeEngine(runtimeInfo.engine)}
                    className="px-2.5 py-1.5 rounded-md tp-accent-btn text-[11px] font-medium inline-flex items-center gap-1.5 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" /> Download
                  </button>
                )}
              </div>

              {isDlActive && dl && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--tp-muted)]">
                    <span>{dl.message}</span>
                    <span className="font-mono">
                      {formatBytes(dl.downloadedBytes)}
                      {dl.totalBytes > 0 ? ` / ${formatBytes(dl.totalBytes)}` : ''} ({dl.percent}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--tp-elevated)] overflow-hidden">
                    <div
                      className="h-full bg-blue-500 transition-all duration-300"
                      style={{ width: `${dl.stage === 'extracting' ? 100 : dl.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {dl?.stage === 'error' && dl.error && (
                <div className="text-[11px] text-rose-400">{dl.error}</div>
              )}
            </div>
          )}

          {/* Name & Color */}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                Name
              </label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`${selectedFamily.label} ${isManagedLocalMode ? 'Local' : 'Server'}`}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                Tag
              </label>
              <div className="flex items-center gap-1.5 h-[30px] px-2 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={`w-4 h-4 rounded-full ${
                      color === c ? 'ring-2 ring-white/80' : 'opacity-65 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Managed Local Instance Settings */}
          {isManagedLocalMode && (
            <div className="space-y-3 rounded-md border border-[var(--tp-border)] bg-[var(--tp-bg)] p-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Database Name
                  </label>
                  <input
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    placeholder={engine === 'postgres' ? 'postgres' : 'local_db'}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Port (blank = auto from {selectedFamily.defaultPort})
                  </label>
                  <input
                    value={port}
                    onChange={(e) => setPort(e.target.value.replace(/[^\d]/g, ''))}
                    placeholder={`Auto (${selectedFamily.defaultPort})`}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-[var(--tp-border)]/70">
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Username
                  </label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={engine === 'postgres' ? 'postgres' : engine === 'mysql' ? 'root' : 'admin'}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Password (optional)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoCorrect="off"
                      autoCapitalize="off"
                      autoComplete="new-password"
                      spellCheck={false}
                      placeholder={initial?.requirePasswordPrompt ? 'Unchanged unless typed' : 'Empty password'}
                      className="w-full pl-2.5 pr-8 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      title={showPassword ? 'Hide Password' : 'Show Password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              {previewUrl && (
                <div className="rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] px-2.5 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] text-[var(--tp-muted)] uppercase tracking-wider">
                      Backend Connection URL
                    </div>
                    <div className="font-mono text-[11px] truncate text-[var(--tp-text)]">
                      {previewUrl}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(previewUrl).catch(() => {});
                      setCopiedUrl(true);
                      setTimeout(() => setCopiedUrl(false), 1500);
                    }}
                    className="px-2 py-1 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-elevated)] text-[10px] inline-flex items-center gap-1 shrink-0"
                  >
                    {copiedUrl ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    {copiedUrl ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}

              <label className="flex items-center gap-2 text-[11px] text-[var(--tp-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={requirePasswordPrompt}
                  onChange={(e) => setRequirePasswordPrompt(e.target.checked)}
                  className="accent-blue-500"
                />
                <Lock className="w-3 h-3" />
                <span>Ask for password when opening Workspace</span>
              </label>

              <div className="text-[11px] text-[var(--tp-muted)] font-mono truncate">
                Instances Dir: {storagePaths?.instancesDir || storagePaths?.appDataDir}
              </div>
            </div>
          )}

          {/* SQLite File Picker */}
          {isFileEngine && (
            <div>
              <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                SQLite Database File (leave blank to auto-create in AppData)
              </label>
              <div className="flex gap-2">
                <input
                  value={filePath}
                  onChange={(e) => setFilePath(e.target.value)}
                  placeholder="/path/to/database.sqlite"
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
                />
                <button
                  type="button"
                  onClick={handlePickFile}
                  className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Browse
                </button>
              </div>
            </div>
          )}

          {/* Remote / Docker URL Form */}
          {!isManagedLocalMode && !isFileEngine && (
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                  Connection URL (optional — auto-fills fields below)
                </label>
                <input
                  value={uri}
                  onChange={(e) => {
                    const val = e.target.value;
                    setUri(val);
                    applyUriFields(val, false);
                  }}
                  onBlur={() => applyUriFields(uri, Boolean(uri.trim()))}
                  placeholder="mysql://user:pass@host:3306/db"
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Host
                  </label>
                  <input
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="127.0.0.1"
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Port
                  </label>
                  <input
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    placeholder={String(selectedFamily.defaultPort || '')}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    User
                  </label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoCorrect="off"
                      autoCapitalize="off"
                      autoComplete="new-password"
                      spellCheck={false}
                      className="w-full pl-2.5 pr-8 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      title={showPassword ? 'Hide Password' : 'Show Password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Database
                  </label>
                  <input
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-[var(--tp-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={ssl}
                  onChange={(e) => setSsl(e.target.checked)}
                  className="accent-blue-500"
                />
                Use SSL / TLS
              </label>
            </div>
          )}

          {statusNote && (
            <div className="rounded p-2.5 bg-blue-500/10 border border-blue-500/30 text-blue-300 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{statusNote}</span>
            </div>
          )}

          {testResult && (
            <div
              className={`rounded p-2.5 flex items-start gap-2 border ${
                testResult.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-medium">{testResult.message}</div>
                <div className="opacity-75">{testResult.latencyMs} ms</div>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded p-2.5 bg-rose-500/10 border border-rose-500/30 text-rose-400">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] text-xs">
          {!isManagedLocalMode || initial?.managedInstanceId ? (
            <button
              type="button"
              onClick={handleTest}
              disabled={testing || saving}
              className="px-3 py-1.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-surface)] inline-flex items-center gap-1.5"
            >
              {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Test
            </button>
          ) : (
            <span className="text-[11px] text-[var(--tp-muted)]">
              Starts real <code className="font-mono">{selectedFamily.key}</code> background process
            </span>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-3 py-1.5 rounded text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
            >
              Cancel
            </button>
            {(!isManagedLocalMode || initial) && (
              <button
                type="button"
                onClick={() => handleSubmit(false)}
                disabled={saving}
                className="px-3 py-1.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-surface)]"
              >
                Save
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSubmit(true)}
              disabled={saving}
              className="px-3.5 py-1.5 rounded tp-accent-btn font-medium inline-flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {isManagedLocalMode && !initial
                ? runtimeInfo?.installed
                  ? 'Create & Start Server'
                  : 'Download & Start Server'
                : 'Connect'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
