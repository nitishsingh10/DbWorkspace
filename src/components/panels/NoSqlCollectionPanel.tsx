import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { apiRequest } from '../../engines/storageBridge';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { WorkbenchPanelParams } from '../../types/workbench';

export function NoSqlCollectionPanel({ params }: { params: WorkbenchPanelParams }) {
  const { connections, refreshSchema } = useWorkbenchStore();
  const conn = connections.find((c) => c.id === params.connectionId);
  const dbName = params.schema || conn?.database || 'test';
  const collection = params.objectName || 'items';

  const [docs, setDocs] = useState<Record<string, unknown>[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [draftJson, setDraftJson] = useState('{\n  \n}');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const items = await apiRequest<Record<string, unknown>[]>('/api/mongo/list-docs', {
        method: 'POST',
        body: { connectionId: params.connectionId, database: dbName, collection },
      });
      setDocs(items);
      if (items.length > 0) {
        const target = items[Math.min(selectedIdx, items.length - 1)];
        setDraftJson(JSON.stringify(target, null, 2));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [params.connectionId, dbName, collection, selectedIdx]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveDoc = async () => {
    setError(null);
    try {
      const parsed = JSON.parse(draftJson) as Record<string, unknown>;
      await apiRequest('/api/mongo/upsert-doc', {
        method: 'POST',
        body: { connectionId: params.connectionId, database: dbName, collection, doc: parsed },
      });
      await load();
      await refreshSchema(params.connectionId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleNewDoc = () => {
    setDraftJson(JSON.stringify({ createdAt: new Date().toISOString() }, null, 2));
  };

  const handleDelete = async (doc: Record<string, unknown>) => {
    const id = doc._id ? String(doc._id) : '';
    if (!id) return;
    await apiRequest('/api/mongo/delete-doc', {
      method: 'POST',
      body: { connectionId: params.connectionId, database: dbName, collection, id },
    });
    await load();
    await refreshSchema(params.connectionId);
  };

  return (
    <div className="h-full flex flex-col bg-[var(--tp-surface)] text-[var(--tp-text)]">
      <div className="px-3 py-1.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
        <span className="font-semibold">
          {dbName}.{collection} ({docs.length})
        </span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={handleNewDoc}
            className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> New Document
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
          {docs.length === 0 ? (
            <div className="p-6 text-xs text-[var(--tp-muted)]">
              Collection is empty. Click New Document to insert JSON.
            </div>
          ) : (
            docs.map((doc, idx) => (
              <div
                key={String(doc._id ?? idx)}
                onClick={() => {
                  setSelectedIdx(idx);
                  setDraftJson(JSON.stringify(doc, null, 2));
                }}
                className={`p-3 cursor-pointer flex items-start justify-between gap-2 text-xs ${
                  selectedIdx === idx ? 'bg-blue-500/10' : 'hover:bg-[var(--tp-elevated)]/60'
                }`}
              >
                <pre className="font-mono text-[11px] overflow-hidden line-clamp-4">
                  {JSON.stringify(doc, null, 2)}
                </pre>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(doc);
                  }}
                  className="p-1 text-[var(--tp-muted)] hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="w-1/2 flex flex-col p-3 gap-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--tp-muted)]">JSON Document</span>
            <button
              onClick={handleSaveDoc}
              className="px-3 py-1 rounded bg-blue-500 hover:bg-blue-400 text-white font-medium inline-flex items-center gap-1"
            >
              <Save className="w-3.5 h-3.5" /> Save
            </button>
          </div>
          {error && <div className="text-xs text-rose-400">{error}</div>}
          <textarea
            value={draftJson}
            onChange={(e) => setDraftJson(e.target.value)}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            className="flex-1 p-3 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono text-xs focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>
    </div>
  );
}
