import React, { useEffect, useMemo, useState } from 'react';
import {
  Cpu,
  Database,
  Eye,
  FunctionSquare,
  Network,
  Search,
  Table2,
  TerminalSquare,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';

interface PaletteItem {
  id: string;
  label: string;
  sublabel: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    connections,
    activeConnectionIds,
    metadataByConn,
    diagrams,
    connectToProfile,
    openPanel,
    createBlankDiagram,
  } = useWorkbenchStore();

  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
      }
      if (e.key === 'Escape' && commandPaletteOpen) {
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];

    out.push({
      id: 'act-new-query',
      label: 'New SQL / Query Window',
      sublabel: 'Open an independent query tab',
      icon: <TerminalSquare className="w-4 h-4 text-sky-400" />,
      run: async () => {
        const cid = activeConnectionIds[0] || connections[0]?.id;
        if (!cid) return;
        if (!activeConnectionIds.includes(cid)) await connectToProfile(cid);
        openPanel({ kind: 'query', title: 'New Query', connectionId: cid });
      },
    });

    out.push({
      id: 'act-new-diagram',
      label: 'Create New ER Diagram',
      sublabel: 'Open a new multi-table relation diagram',
      icon: <Network className="w-4 h-4 text-indigo-400" />,
      run: async () => {
        const cid = activeConnectionIds[0] || connections[0]?.id;
        const d = await createBlankDiagram(`Diagram ${diagrams.length + 1}`, cid);
        openPanel({
          panelId: `diagram_${d.id}`,
          kind: 'er_diagram',
          title: d.name,
          connectionId: cid || '',
          diagramId: d.id,
        });
      },
    });

    for (const c of connections) {
      out.push({
        id: `conn-${c.id}`,
        label: `Connect: ${c.name}`,
        sublabel: c.engine,
        icon: <Database className="w-4 h-4 text-emerald-400" />,
        run: () => connectToProfile(c.id),
      });
    }

    for (const d of diagrams) {
      out.push({
        id: `diag-${d.id}`,
        label: `Diagram: ${d.name}`,
        sublabel: `${d.tables.length} tables`,
        icon: <Network className="w-4 h-4 text-indigo-400" />,
        run: () =>
          openPanel({
            panelId: `diagram_${d.id}`,
            kind: 'er_diagram',
            title: d.name,
            connectionId: d.connectionId || '',
            diagramId: d.id,
          }),
      });
    }

    for (const [cid, meta] of Object.entries(metadataByConn)) {
      const conn = connections.find((c) => c.id === cid);
      const cname = conn?.name || cid;
      for (const s of meta.schemas) {
        for (const t of s.tables) {
          out.push({
            id: `tbl-${cid}-${s.name}-${t.name}`,
            label: `${s.name}.${t.name}`,
            sublabel: `Table • ${cname}`,
            icon: <Table2 className="w-4 h-4 text-sky-400" />,
            run: () =>
              openPanel({
                panelId: `data_${cid}_${s.name}_${t.name}`,
                kind: 'table_data',
                title: `${t.name} [Data]`,
                connectionId: cid,
                schema: s.name,
                objectName: t.name,
              }),
          });
        }
        for (const v of s.views) {
          out.push({
            id: `vw-${cid}-${s.name}-${v.name}`,
            label: `${s.name}.${v.name}`,
            sublabel: `View • ${cname}`,
            icon: <Eye className="w-4 h-4 text-emerald-400" />,
            run: () =>
              openPanel({
                panelId: `view_${cid}_${s.name}_${v.name}`,
                kind: 'view_editor',
                title: `${v.name} [View]`,
                connectionId: cid,
                schema: s.name,
                objectName: v.name,
              }),
          });
        }
        for (const fn of s.functions) {
          out.push({
            id: `fn-${cid}-${s.name}-${fn.name}`,
            label: `${s.name}.${fn.name}()`,
            sublabel: `Function • ${cname}`,
            icon: <FunctionSquare className="w-4 h-4 text-violet-400" />,
            run: () =>
              openPanel({
                panelId: `routine_${cid}_${s.name}_function_${fn.name}`,
                kind: 'routine_editor',
                title: `${fn.name} [fn]`,
                connectionId: cid,
                schema: s.name,
                objectName: fn.name,
                routineKind: 'function',
              }),
          });
        }
        for (const sp of s.procedures) {
          out.push({
            id: `sp-${cid}-${s.name}-${sp.name}`,
            label: `${s.name}.${sp.name}()`,
            sublabel: `Stored Procedure • ${cname}`,
            icon: <Cpu className="w-4 h-4 text-pink-400" />,
            run: () =>
              openPanel({
                panelId: `routine_${cid}_${s.name}_procedure_${sp.name}`,
                kind: 'routine_editor',
                title: `${sp.name} [sp]`,
                connectionId: cid,
                schema: s.name,
                objectName: sp.name,
                routineKind: 'procedure',
              }),
          });
        }
      }
    }

    return out;
  }, [connections, activeConnectionIds, metadataByConn, diagrams, connectToProfile, openPanel, createBlankDiagram]);

  if (!commandPaletteOpen) return null;

  const q = query.trim().toLowerCase();
  const filtered = items
    .filter(
      (i) =>
        i.label.toLowerCase().includes(q) || i.sublabel.toLowerCase().includes(q)
    )
    .slice(0, 30);

  return (
    <div
      onClick={() => setCommandPaletteOpen(false)}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-start justify-center pt-20 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)]">
          <Search className="w-4 h-4 text-[var(--tp-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to table, view, function, procedure, diagram, or action..."
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            className="flex-1 bg-transparent text-sm text-[var(--tp-text)] placeholder:text-[var(--tp-muted)] focus:outline-none"
          />
          <button
            onClick={() => setCommandPaletteOpen(false)}
            className="text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--tp-border)]/60">
          {filtered.length === 0 ? (
            <div className="p-4 text-xs text-[var(--tp-muted)] text-center">No matches found</div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  item.run();
                  setCommandPaletteOpen(false);
                  setQuery('');
                }}
                className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-[var(--tp-elevated)] text-left transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {item.icon}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--tp-text)] truncate">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-[var(--tp-muted)] truncate">
                      {item.sublabel}
                    </div>
                  </div>
                </div>
                <span className="text-[10px] text-[var(--tp-muted)]">Enter</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
