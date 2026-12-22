import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { WorkbenchPanelParams } from '../../types/workbench';

interface KvEntry {
  key: string;
  type: string;
  value: unknown;
}

export function KvBrowserPanel({ params }: { params: WorkbenchPanelParams }) {
  const { connections, executeSqlForConnection } = useWorkbenchStore();
  const conn = connections.find((c) => c.id === params.connectionId);

  const [entries, setEntries] = useState<KvEntry[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [keyType, setKeyType] = useState('string');
  const [valueDraft, setValueDraft] = useState('');

  const load = useCallback(async () => {
    if (!conn) return;
    const res = await executeSqlForConnection(conn.id, 'KEYS *', 'Scan Keys');
    const keys = (res.resultSets[0]?.rows ?? []).map((r) => String(r[0]));
    setEntries(keys.map((k) => ({ key: k, type: 'string', value: '' })));
  }, [conn, executeSqlForConnection]);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const handleSave = async () => {
    if (!conn || !selectedKey.trim()) return;
    await executeSqlForConnection(
      conn.id,
      `SET ${JSON.stringify(selectedKey.trim())} ${JSON.stringify(valueDraft)}`,
      'Redis SET'
    );
    await load();
  };

  return (
    <div className="h-full flex flex-col bg-[var(--tp-surface)] text-[var(--tp-text)]">
      <div className="px-3 py-1.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
        <span className="font-semibold">Redis Keyspace ({entries.length})</span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              setSelectedKey(`key:${Date.now().toString(36)}`);
              setKeyType('string');
              setValueDraft('');
            }}
            className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add Key
          </button>
          <button
            onClick={() => load()}
            className="p-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex">
        <div className="w-1/2 border-r border-[var(--tp-border)] overflow-y-auto divide-y divide-[var(--tp-border)]">
          {entries.length === 0 ? (
            <div className="p-6 text-xs text-[var(--tp-muted)]">No keys in Redis keyspace.</div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.key}
                onClick={async () => {
                  if (!conn) return;
                  setSelectedKey(entry.key);
                  setKeyType(entry.type);
                  const typeRes = await executeSqlForConnection(
                    conn.id,
                    `TYPE ${JSON.stringify(entry.key)}`
                  );
                  const detectedType = String(typeRes.resultSets[0]?.rows[0]?.[0] || 'string');
                  setKeyType(detectedType);
                  if (detectedType === 'string') {
                    const res = await executeSqlForConnection(
                      conn.id,
                      `GET ${JSON.stringify(entry.key)}`
                    );
                    const val = res.resultSets[0]?.rows[0]?.[0];
                    setValueDraft(val === null || val === undefined ? '' : String(val));
                  } else {
                    setValueDraft(`Use Redis Query tab to inspect "${detectedType}" value.`);
                  }
                }}
                className="px-3 py-2 cursor-pointer hover:bg-[var(--tp-elevated)]/60 flex items-center justify-between text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono font-medium truncate">{entry.key}</div>
                </div>
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!conn) return;
                    await executeSqlForConnection(conn.id, `DEL ${JSON.stringify(entry.key)}`);
                    await load();
                  }}
                  className="p-1 text-[var(--tp-muted)] hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="w-1/2 p-3 flex flex-col gap-2 text-xs">
          <div className="grid grid-cols-3 gap-2">
            <input
              value={selectedKey}
              onChange={(e) => setSelectedKey(e.target.value)}
              placeholder="Key name"
              autoCorrect="off"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              className="col-span-2 px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
            />
            <div className="px-2 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] text-[var(--tp-muted)] font-mono uppercase flex items-center">
              {keyType}
            </div>
          </div>
          <textarea
            value={valueDraft}
            onChange={(e) => setValueDraft(e.target.value)}
            placeholder="Value..."
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            className="flex-1 p-3 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono text-xs"
          />
          <button
            onClick={handleSave}
            className="self-end px-3.5 py-1.5 rounded tp-accent-btn font-medium inline-flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Save (SET)
          </button>
        </div>
      </div>
    </div>
  );
}
