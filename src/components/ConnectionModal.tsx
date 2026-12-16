import React, { useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Link2,
  Loader2,
  Lock,
  Plug,
  X,
  XCircle,
} from 'lucide-react';
import { ConnectionProfile, EngineKind, TestConnectionResult } from '../types/workbench';
import { getEngineCapabilities } from '../engines/sqlDialect';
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
  | 'duckdb'
  | 'redis';

interface FamilyDef {
  key: EngineFamilyKey;
  label: string;
  localEngine?: EngineKind;
  remoteEngine?: EngineKind;
  defaultPort?: number;
}

const TOP_FAMILIES: FamilyDef[] = [
  {
    key: 'mysql',
    label: 'MySQL',
    localEngine: 'embedded_mysql',
    remoteEngine: 'mysql',
    defaultPort: 3306,
  },
  {
    key: 'postgres',
    label: 'PostgreSQL',
    localEngine: 'embedded_postgres',
    remoteEngine: 'postgres',
    defaultPort: 5432,
  },
  {
    key: 'mongo',
    label: 'MongoDB',
    localEngine: 'embedded_document',
    remoteEngine: 'mongo',
    defaultPort: 27017,
  },
];

const OTHER_FAMILIES: FamilyDef[] = [
  { key: 'mariadb', label: 'MariaDB', remoteEngine: 'mariadb', defaultPort: 3306 },
  {
    key: 'sqlite',
    label: 'SQLite',
    localEngine: 'embedded_sqlite',
    remoteEngine: 'sqlite',
  },
  { key: 'mssql', label: 'SQL Server', remoteEngine: 'mssql', defaultPort: 1433 },
  { key: 'duckdb', label: 'DuckDB', localEngine: 'embedded_duckdb' },
  {
    key: 'redis',
    label: 'Redis',
    localEngine: 'embedded_kv',
    remoteEngine: 'redis',
    defaultPort: 6379,
  },
];

const ALL_FAMILIES = [...TOP_FAMILIES, ...OTHER_FAMILIES];

function familyFromEngine(engine: EngineKind): { family: FamilyDef; mode: 'local' | 'remote' } {
  for (const fam of ALL_FAMILIES) {
    if (fam.localEngine === engine) return { family: fam, mode: 'local' };
    if (fam.remoteEngine === engine) return { family: fam, mode: 'remote' };
  }
  return { family: TOP_FAMILIES[0], mode: 'local' };
}

interface ConnectionModalProps {
  initial?: ConnectionProfile | null;
  defaultEngine?: EngineKind;
  prefill?: Partial<ConnectionProfile>;
  onClose: () => void;
  onSave: (profile: ConnectionProfile, connectNow: boolean, rawPassword?: string) => Promise<void>;
}

const COLORS = ['#3b82f6', '#38bdf8', '#22c55e', '#f59e0b', '#6366f1', '#ec4899', '#ef4444'];

export function ConnectionModal({
  initial,
  defaultEngine = 'embedded_mysql',
  prefill,
  onClose,
  onSave,
}: ConnectionModalProps) {
  const storagePaths = useWorkbenchStore((s) => s.storagePaths);
  const seed = initial ?? prefill;
  const resolved = familyFromEngine(seed?.engine ?? defaultEngine);

  const [familyKey, setFamilyKey] = useState<EngineFamilyKey>(resolved.family.key);
  const [mode, setMode] = useState<'local' | 'remote'>(resolved.mode);
  const [showOthers, setShowOthers] = useState(
    OTHER_FAMILIES.some((f) => f.key === resolved.family.key)
  );

  const selectedFamily = ALL_FAMILIES.find((f) => f.key === familyKey) ?? TOP_FAMILIES[0];
  const engine: EngineKind =
    mode === 'local'
      ? (selectedFamily.localEngine ?? selectedFamily.remoteEngine!)
      : (selectedFamily.remoteEngine ?? selectedFamily.localEngine!);

  const caps = getEngineCapabilities(engine);
  const isEmbedded = caps.category === 'embedded';
  const isFileEngine = engine === 'sqlite' || engine === 'embedded_sqlite';

  const [name, setName] = useState(seed?.name ?? '');
  const [color, setColor] = useState(seed?.color ?? caps.accentColor);
  const [host, setHost] = useState(seed?.host ?? '127.0.0.1');
  const [port, setPort] = useState<string>(
    String(seed?.port ?? selectedFamily.defaultPort ?? '')
  );
  const [database, setDatabase] = useState(seed?.database ?? '');
  const [username, setUsername] = useState(seed?.username ?? '');
  const [password, setPassword] = useState(seed?.password ?? '');
  const [showPassword, setShowPassword] = useState(false);
  const [requirePasswordPrompt, setRequirePasswordPrompt] = useState(
    Boolean(seed?.requirePasswordPrompt)
  );
  const supportsTcpBridge =
    engine === 'embedded_mysql' || engine === 'embedded_postgres';
  const [exposeTcpPort, setExposeTcpPort] = useState<boolean>(
    seed?.exposeTcpPort ?? (seed === undefined ? true : false)
  );
  const [tcpPort, setTcpPort] = useState<string>(
    String(seed?.tcpPort ?? (engine === 'embedded_postgres' ? 5433 : 3307))
  );
  const [copiedUri, setCopiedUri] = useState(false);
  const [filePath, setFilePath] = useState(seed?.filePath ?? '');
  const [uri, setUri] = useState(seed?.uri ?? '');
  const [ssl, setSsl] = useState(seed?.ssl ?? false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSelectFamily = (fam: FamilyDef) => {
    setFamilyKey(fam.key);
    const nextMode =
      mode === 'local' && fam.localEngine
        ? 'local'
        : fam.remoteEngine
          ? 'remote'
          : 'local';
    setMode(nextMode);
    const nextEng =
      nextMode === 'local'
        ? (fam.localEngine ?? fam.remoteEngine!)
        : (fam.remoteEngine ?? fam.localEngine!);
    setColor(getEngineCapabilities(nextEng).accentColor);
    setPort(fam.defaultPort ? String(fam.defaultPort) : '');
    if (nextEng === 'embedded_mysql') setTcpPort('3307');
    else if (nextEng === 'embedded_postgres') setTcpPort('5433');
    setTestResult(null);
    setError(null);
  };

  const handleParseUri = () => {
    if (!uri.trim()) return;
    try {
      const parsed = new URL(uri.trim());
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
      setError('Invalid URI. Format: protocol://user:pass@host:port/database');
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

  const buildProfile = (includeRawPassword = false): ConnectionProfile => ({
    id: initial?.id ?? `conn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name:
      name.trim() ||
      (isEmbedded ? `${selectedFamily.label} (Local)` : `${selectedFamily.label} (${host})`),
    engine,
    color,
    host: isEmbedded || isFileEngine ? undefined : host.trim() || '127.0.0.1',
    port: isEmbedded || isFileEngine ? undefined : port ? Number(port) : caps.defaultPort,
    database:
      database.trim() ||
      (engine === 'postgres' ? 'postgres' : engine === 'embedded_mysql' ? 'local_db' : undefined),
    username: username.trim() || undefined,
    password: includeRawPassword
      ? password || undefined
      : requirePasswordPrompt
        ? undefined
        : password || undefined,
    filePath: isFileEngine ? filePath.trim() || undefined : undefined,
    uri: isEmbedded || isFileEngine ? undefined : uri.trim() || undefined,
    ssl,
    isEmbedded,
    requirePasswordPrompt: requirePasswordPrompt || undefined,
    exposeTcpPort: supportsTcpBridge ? exposeTcpPort : undefined,
    tcpPort:
      supportsTcpBridge && tcpPort.trim()
        ? Number(tcpPort.trim()) || (engine === 'embedded_postgres' ? 5433 : 3307)
        : undefined,
    createdAt: initial?.createdAt ?? new Date().toISOString(),
    lastConnectedAt: initial?.lastConnectedAt,
  });

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const res = await testDatabaseConnection(buildProfile(true));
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

  const handleSubmit = async (connectNow: boolean) => {
    setSaving(true);
    setError(null);
    try {
      await onSave(buildProfile(false), connectNow, password || undefined);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const getStorageHint = (): string => {
    const dir = storagePaths?.embeddedDbDir || 'Application Support / embedded_dbs';
    if (engine === 'embedded_sqlite') return `Stored on disk: ${dir}/<id>.sqlite`;
    if (engine === 'embedded_mysql') return `Stored on disk: ${dir}/<id>.mysql.gz`;
    if (engine === 'embedded_postgres') return `Stored on disk: ${dir}/pg_<id>/`;
    if (engine === 'embedded_duckdb') return `Stored on disk: ${dir}/<id>.duckdb`;
    if (engine === 'embedded_document') return `Stored on disk: ${dir}/docdb_<id>.json`;
    if (engine === 'embedded_kv') return `Stored on disk: ${dir}/kvdb_<id>.json`;
    return `Stored in: ${dir}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-xl rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Title bar */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)]">
          <div className="flex items-center gap-2">
            <EngineIcon engine={engine} className="w-4 h-4" />
            <h2 className="text-sm font-semibold">
              {initial ? 'Edit Connection' : 'New Connection'}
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
          {/* Primary top 3 engines: MySQL, PGSQL, Mongo */}
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[var(--tp-muted)]">Database Type</div>
            <div className="grid grid-cols-3 gap-2">
              {TOP_FAMILIES.map((fam) => {
                const active = familyKey === fam.key;
                const iconEng = fam.remoteEngine ?? fam.localEngine!;
                return (
                  <button
                    key={fam.key}
                    type="button"
                    onClick={() => handleSelectFamily(fam)}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-md border font-medium transition ${
                      active
                        ? 'border-blue-500 bg-blue-500/12 text-[var(--tp-text)]'
                        : 'border-[var(--tp-border)] bg-[var(--tp-bg)] hover:border-[var(--tp-muted)] text-[var(--tp-muted)]'
                    }`}
                  >
                    <EngineIcon engine={iconEng} className="w-4 h-4 shrink-0" />
                    <span>{fam.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Others collapsible row */}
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
                <span>Others (MariaDB, SQLite, SQL Server, DuckDB, Redis)</span>
              </button>

              {showOthers && (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 pt-1.5">
                  {OTHER_FAMILIES.map((fam) => {
                    const active = familyKey === fam.key;
                    const iconEng = fam.remoteEngine ?? fam.localEngine!;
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
                        <EngineIcon engine={iconEng} className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{fam.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Local (Inbuilt) vs Remote Server toggle */}
          {selectedFamily.localEngine && selectedFamily.remoteEngine && (
            <div className="flex items-center gap-1 p-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-bg)] w-fit">
              <button
                type="button"
                onClick={() => setMode('local')}
                className={`px-3 py-1 rounded text-xs font-medium transition ${
                  mode === 'local'
                    ? 'tp-accent-btn'
                    : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
                }`}
              >
                Local (Inbuilt)
              </button>
              <button
                type="button"
                onClick={() => setMode('remote')}
                className={`px-3 py-1 rounded text-xs font-medium transition ${
                  mode === 'remote'
                    ? 'tp-accent-btn'
                    : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
                }`}
              >
                {selectedFamily.key === 'sqlite' ? 'Existing File' : 'Remote / Server'}
              </button>
            </div>
          )}

          {/* Connection Name & Color Tag */}
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                Name
              </label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`${selectedFamily.label} ${mode === 'local' ? 'Local' : 'Connection'}`}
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

          {/* Inbuilt Local Storage Info, Database Name & Credentials */}
          {isEmbedded && (
            <div className="space-y-3 rounded-md border border-[var(--tp-border)] bg-[var(--tp-bg)] p-3">
              {engine !== 'embedded_sqlite' && (
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Database Name (optional)
                  </label>
                  <input
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    placeholder="local_db"
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] font-mono"
                  />
                </div>
              )}

              {engine === 'embedded_sqlite' && (
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    File Path (leave blank to store in AppData)
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={filePath}
                      onChange={(e) => setFilePath(e.target.value)}
                      placeholder="Auto-managed in embedded_dbs folder"
                      className="flex-1 px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] font-mono"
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

              <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-[var(--tp-border)]/70">
                <div>
                  <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                    Username (optional)
                  </label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={
                      engine === 'embedded_postgres'
                        ? 'postgres'
                        : engine === 'embedded_mysql'
                          ? 'root'
                          : 'admin'
                    }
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
                      placeholder={initial?.requirePasswordPrompt ? 'Unchanged unless typed' : 'No password'}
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

              <label className="flex items-center gap-2 text-[11px] text-[var(--tp-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={requirePasswordPrompt}
                  onChange={(e) => setRequirePasswordPrompt(e.target.checked)}
                  className="accent-blue-500"
                />
                <Lock className="w-3 h-3" />
                <span>Ask for password on connect (do not store plaintext password in saved list)</span>
              </label>

              {supportsTcpBridge && (
                <div className="pt-2 border-t border-[var(--tp-border)]/70 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-[11px] text-[var(--tp-text)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={exposeTcpPort}
                        onChange={(e) => setExposeTcpPort(e.target.checked)}
                        className="accent-blue-500"
                      />
                      <Plug className="w-3 h-3" style={{ color: 'var(--tp-accent)' }} />
                      <span>Expose local TCP port for external backends</span>
                    </label>
                    {exposeTcpPort && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-[var(--tp-muted)] font-mono">127.0.0.1:</span>
                        <input
                          type="number"
                          min={1024}
                          max={65535}
                          value={tcpPort}
                          onChange={(e) => setTcpPort(e.target.value)}
                          className="w-20 px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] font-mono text-[11px]"
                        />
                      </div>
                    )}
                  </div>
                  {exposeTcpPort && (() => {
                    const proto = engine === 'embedded_mysql' ? 'mysql' : 'postgresql';
                    const u = username.trim() || (engine === 'embedded_mysql' ? 'root' : 'postgres');
                    const dbName = database.trim() || (engine === 'embedded_mysql' ? 'local_db' : 'postgres');
                    const pNum = tcpPort.trim() || (engine === 'embedded_mysql' ? '3307' : '5433');
                    const authStr = password
                      ? `${encodeURIComponent(u)}:${encodeURIComponent(password)}@`
                      : requirePasswordPrompt
                        ? `${encodeURIComponent(u)}:<password>@`
                        : `${encodeURIComponent(u)}@`;
                    const previewUri = `${proto}://${authStr}127.0.0.1:${pNum}/${encodeURIComponent(dbName)}`;
                    return (
                      <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] font-mono text-[10px] text-[var(--tp-muted)]">
                        <span className="truncate select-all">{previewUri}</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(previewUri).catch(() => {});
                            setCopiedUri(true);
                            setTimeout(() => setCopiedUri(false), 1500);
                          }}
                          className="px-1.5 py-0.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1 shrink-0 text-[var(--tp-text)]"
                        >
                          {copiedUri ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedUri ? 'Copied' : 'Copy URI'}</span>
                        </button>
                      </div>
                    );
                  })()}
                </div>
              )}

              <div className="text-[11px] text-[var(--tp-muted)] font-mono break-all">
                {getStorageHint()}
              </div>
            </div>
          )}

          {/* SQLite Existing File */}
          {engine === 'sqlite' && (
            <div>
              <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                Database File
              </label>
              <div className="flex gap-2">
                <input
                  value={filePath}
                  onChange={(e) => setFilePath(e.target.value)}
                  placeholder="/path/to/database.sqlite"
                  className="flex-1 px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
                />
                <button
                  type="button"
                  onClick={handlePickFile}
                  className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Choose
                </button>
              </div>
            </div>
          )}

          {/* External Server Form */}
          {!isEmbedded && engine !== 'sqlite' && (
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--tp-muted)] mb-1">
                  Connection URL (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    value={uri}
                    onChange={(e) => setUri(e.target.value)}
                    placeholder="mysql://user:pass@host:3306/db"
                    className="flex-1 px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleParseUri}
                    className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1"
                  >
                    <Link2 className="w-3.5 h-3.5" /> Parse
                  </button>
                </div>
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
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="px-3 py-1.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-surface)] inline-flex items-center gap-1.5"
          >
            {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Test
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleSubmit(false)}
              disabled={saving}
              className="px-3 py-1.5 rounded border border-[var(--tp-border)] hover:bg-[var(--tp-surface)]"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => handleSubmit(true)}
              disabled={saving}
              className="px-3.5 py-1.5 rounded tp-accent-btn font-medium inline-flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Connect
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
