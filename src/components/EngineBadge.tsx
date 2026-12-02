import React from 'react';
import {
  Braces,
  Database,
  Flame,
  HardDrive,
  KeyRound,
  Layers,
  Server,
} from 'lucide-react';
import { EngineKind } from '../types/workbench';
import { getEngineCapabilities } from '../engines/sqlDialect';

export function EngineIcon({
  engine,
  className = 'w-4 h-4',
}: {
  engine: EngineKind;
  className?: string;
}) {
  switch (engine) {
    case 'embedded_mysql':
    case 'mysql':
      return <Server className={className} style={{ color: '#3b82f6' }} />;
    case 'mariadb':
      return <Server className={className} style={{ color: '#6366f1' }} />;
    case 'embedded_postgres':
    case 'postgres':
      return <Database className={className} style={{ color: '#38bdf8' }} />;
    case 'embedded_document':
    case 'mongo':
      return <Braces className={className} style={{ color: '#22c55e' }} />;
    case 'embedded_sqlite':
    case 'sqlite':
      return <HardDrive className={className} style={{ color: '#10b981' }} />;
    case 'embedded_duckdb':
      return <Flame className={className} style={{ color: '#f59e0b' }} />;
    case 'embedded_kv':
    case 'redis':
      return <KeyRound className={className} style={{ color: '#ef4444' }} />;
    case 'mssql':
      return <Layers className={className} style={{ color: '#ec4899' }} />;
  }
}

export function EngineBadge({
  engine,
  compact = false,
}: {
  engine: EngineKind;
  compact?: boolean;
}) {
  const caps = getEngineCapabilities(engine);
  return (
    <span className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] font-medium border border-[var(--tp-border)] bg-[var(--tp-elevated)] text-[var(--tp-text)]">
      <EngineIcon engine={engine} className="w-3 h-3 shrink-0" />
      <span>{compact ? caps.shortLabel : caps.label}</span>
    </span>
  );
}
