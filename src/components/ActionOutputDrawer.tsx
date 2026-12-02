import React from 'react';
import { CheckCircle2, Clock, History, Terminal, X, XCircle } from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';

export function ActionOutputDrawer() {
  const {
    bottomDrawerOpen,
    bottomDrawerTab,
    actionLogs,
    queryHistory,
    setBottomDrawer,
    openPanel,
  } = useWorkbenchStore();

  if (!bottomDrawerOpen) return null;

  return (
    <div className="h-48 shrink-0 border-t border-[var(--tp-border)] bg-[var(--tp-surface)] flex flex-col">
      <div className="h-8 px-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setBottomDrawer(true, 'output')}
            className={`px-2 py-0.5 rounded inline-flex items-center gap-1.5 font-medium ${
              bottomDrawerTab === 'output'
                ? 'bg-[var(--tp-surface)] text-[var(--tp-text)]'
                : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" /> Output ({actionLogs.length})
          </button>
          <button
            onClick={() => setBottomDrawer(true, 'history')}
            className={`px-2 py-0.5 rounded inline-flex items-center gap-1.5 font-medium ${
              bottomDrawerTab === 'history'
                ? 'bg-[var(--tp-surface)] text-[var(--tp-text)]'
                : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
            }`}
          >
            <History className="w-3.5 h-3.5" /> History ({queryHistory.length})
          </button>
        </div>

        <button
          onClick={() => setBottomDrawer(false)}
          className="p-1 rounded text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto text-xs font-mono">
        {bottomDrawerTab === 'output' ? (
          actionLogs.length === 0 ? (
            <div className="p-4 text-[var(--tp-muted)]">No activity yet.</div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-[var(--tp-elevated)] text-[10px] uppercase text-[var(--tp-muted)] border-b border-[var(--tp-border)]">
                <tr>
                  <th className="px-3 py-1 w-24">Time</th>
                  <th className="px-3 py-1 w-40">Connection</th>
                  <th className="px-3 py-1 w-32">Action</th>
                  <th className="px-3 py-1">Details</th>
                  <th className="px-3 py-1 w-20 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--tp-border)]">
                {actionLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[var(--tp-elevated)]/40">
                    <td className="px-3 py-1 text-[var(--tp-muted)]">{log.timestamp}</td>
                    <td className="px-3 py-1 truncate max-w-[160px]">{log.connectionName}</td>
                    <td className="px-3 py-1">
                      <span className="inline-flex items-center gap-1">
                        {log.status === 'success' ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <XCircle className="w-3 h-3 text-rose-400" />
                        )}
                        {log.action}
                      </span>
                    </td>
                    <td
                      className={`px-3 py-1 truncate max-w-xl ${
                        log.status === 'error' ? 'text-rose-400' : 'text-[var(--tp-muted)]'
                      }`}
                      title={log.details}
                    >
                      {log.details}
                    </td>
                    <td className="px-3 py-1 text-right text-[var(--tp-muted)]">
                      {log.durationMs !== undefined ? `${log.durationMs} ms` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : queryHistory.length === 0 ? (
          <div className="p-4 text-[var(--tp-muted)]">No queries executed yet.</div>
        ) : (
          <div className="divide-y divide-[var(--tp-border)]">
            {queryHistory.map((item) => (
              <div
                key={item.id}
                onClick={() =>
                  openPanel({
                    kind: 'query',
                    title: `SQL — ${item.connectionName}`,
                    connectionId: item.connectionId,
                    initialSql: item.sql,
                  })
                }
                className="px-3 py-1.5 hover:bg-[var(--tp-elevated)]/50 cursor-pointer flex items-center justify-between gap-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        item.status === 'success' ? 'bg-emerald-400' : 'bg-rose-400'
                      }`}
                    />
                    <span className="font-semibold">{item.connectionName}</span>
                    <span className="text-[var(--tp-muted)]">
                      {new Date(item.executedAt).toLocaleTimeString()}
                    </span>
                    <span className="text-[var(--tp-muted)] inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {item.durationMs} ms
                    </span>
                  </div>
                  <div className="text-[var(--tp-muted)] truncate mt-0.5">{item.sql}</div>
                </div>
                <span className="text-[11px] text-blue-400 shrink-0">Open</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
