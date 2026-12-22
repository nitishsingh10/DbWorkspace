import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { apiRequest } from '../../engines/storageBridge';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { WorkbenchPanelParams } from '../../types/workbench';

interface KvEntry {
  key: string;
  type: 'string' | 'hash' | 'list' | 'set';
  value: unknown;
  expiresAt?: number | null;
}

export function KvBrowserPanel({ params }: { params: WorkbenchPanelParams }) {
  const { connections, executeSqlForConnection, refreshSchema } = useWorkbenchStore();
  const conn = connections.find((c) => c.id === params.connectionId);
  const isEmbedded = conn?.engine === 'embedded_kv';

  const [entries, setEntries] = useState<KvEntry[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [keyType, setKeyType] = useState<'string' | 'hash' | 'list' | 'set'>('string');
  const [valueDraft, setValueDraft] = useState('');

  const load = useCallback(async () => {
    if (isEmbedded) {
      const list = await apiRequest<KvEntry[]>('/api/kv/list', {
        method: 'POST',
        body: { connectionId: params.connectionId },
      });
      setEntries(list);
    } else if (conn) {
      const res = await executeSqlForConnection(conn.id, 'KEYS *', 'Scan Keys');
      const keys = (res.resultSets[0]?.rows ?? []).map((r) => String(r[0]));
      setEntries(keys.map((k) => ({ key: k, type: 'string', value: '' })));
    }
  }, [isEmbedded, params.connectionId, conn, executeSqlForConnection]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async () => {
    if (!selectedKey.trim()) return;
    if (isEmbedded) {
      let parsed: unknown = valueDraft;
      if (keyType !== 'string') {
        parsed = JSON.parse(valueDraft);
      }
      await apiRequest('/api/kv/upsert', {
        method: 'POST',
        body: {
          connectionId: params.connectionId,
          entry: { key: selectedKey.trim(), type: keyType, value: parsed, expiresAt: null },
        },
      });
      await load();
      await refreshSchema(params.connectionId);
    } else if (conn) {
      await executeSqlForConnection(
        conn.id,
        `SET ${JSON.stringify(selectedKey)} ${JSON.stringify(valueDraft)}`,
        'Redis SET'
      );
      await load();
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--tp-surface)] text-[var(--tp-text)]">
      <div className="px-3 py-1.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
        <span className="font-semibold">Key-Value Store ({entries.length})</span>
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
            onClick={load}
            className="p-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex">
        <div className="w-1/2 border-r border-[var(--tp-border)] overflow-y-auto divide-y divide-[var(--tp-border)]">
          {entries.length === 0 ? (
            <div className="p-6 text-xs text-[var(--tp-muted)]">No keys stored yet.</div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.key}
                onClick={async () => {
                  setSelectedKey(entry.key);
                  setKeyType(entry.type);
                  if (!isEmbedded && conn) {
                    const res = await executeSqlForConnection(
                      conn.id,
                      `GET ${JSON.stringify(entry.key)}`
                    );
                    const val = res.resultSets[0]?.rows[0]?.[0];
                    setValueDraft(val === null || val === undefined ? '' : String(val));
                  } else {
                    setValueDraft(
                      typeof entry.value === 'string'
                        ? entry.value
                        : JSON.stringify(entry.value, null, 2)
                    );
                  }
                }}
                className="px-3 py-2 cursor-pointer hover:bg-[var(--tp-elevated)]/60 flex items-center justify-between text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono font-medium truncate">{entry.key}</div>
                  <div className="text-[10px] text-[var(--tp-muted)] uppercase">{entry.type}</div>
                </div>
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (isEmbedded) {
                      await apiRequest('/api/kv/delete', {
                        method: 'POST',
                        body: { connectionId: params.connectionId, key: entry.key },
                      });
                    } else if (conn) {
                      await executeSqlForConnection(conn.id, `DEL ${JSON.stringify(entry.key)}`);
                    }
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
            <select
              value={keyType}
              onChange={(e) => setKeyType(e.target.value as KvEntry['type'])}
              disabled={!isEmbedded}
              className="px-2 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
            >
              <option value="string">string</option>
              <option value="hash">hash (JSON)</option>
              <option value="list">list (JSON)</option>
            </select>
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
            className="self-end px-3.5 py-1.5 rounded bg-blue-500 hover:bg-blue-400 text-white font-medium inline-flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Save
          </button>
        </div>
      </div>
    </div>
  );
}
