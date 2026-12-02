import React from 'react';
import {
  Database,
  Moon,
  Network,
  PanelBottom,
  PanelLeft,
  Plus,
  Search,
  Sun,
  TerminalSquare,
  Upload,
} from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';

interface TopToolbarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onNewConnection: () => void;
  onOpenImportWizard: () => void;
}

export function TopToolbar({
  sidebarOpen,
  onToggleSidebar,
  onNewConnection,
  onOpenImportWizard,
}: TopToolbarProps) {
  const {
    theme,
    activeView,
    connections,
    activeConnectionIds,
    focusedConnectionId,
    metadataByConn,
    diagrams,
    bottomDrawerOpen,
    setTheme,
    setActiveView,
    setCommandPaletteOpen,
    setBottomDrawer,
    openPanel,
    createBlankDiagram,
    connectToProfile,
  } = useWorkbenchStore();

  const targetConnId = focusedConnectionId || activeConnectionIds[0] || connections[0]?.id;
  const targetConn = connections.find((c) => c.id === targetConnId);

  const handleNewQueryWindow = async () => {
    if (!targetConn) {
      onNewConnection();
      return;
    }
    if (!activeConnectionIds.includes(targetConn.id)) {
      await connectToProfile(targetConn.id);
    }
    const meta = metadataByConn[targetConn.id];
    openPanel({
      kind: 'query',
      title: `SQL — ${targetConn.name}`,
      connectionId: targetConn.id,
      schema: meta?.defaultSchema,
    });
  };

  const handleNewDiagram = async () => {
    const diag = await createBlankDiagram(
      `ER Diagram ${diagrams.length + 1}`,
      targetConn?.id,
      targetConn?.engine ?? 'embedded_mysql'
    );
    openPanel({
      panelId: `diagram_${diag.id}`,
      kind: 'er_diagram',
      title: diag.name,
      connectionId: targetConn?.id || '',
      diagramId: diag.id,
    });
  };

  return (
    <header className="h-10 shrink-0 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] px-2.5 flex items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-1.5">
        {activeView === 'workspace' && (
          <button
            onClick={onToggleSidebar}
            title="Toggle Sidebar"
            className={`p-1.5 rounded hover:bg-[var(--tp-surface)] ${
              sidebarOpen ? 'text-[var(--tp-text)]' : 'text-[var(--tp-muted)]'
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        )}

        <button
          onClick={() => setActiveView(activeView === 'home' ? 'workspace' : 'home')}
          className="px-2 py-1 rounded hover:bg-[var(--tp-surface)] font-medium inline-flex items-center gap-1.5 text-[var(--tp-text)]"
        >
          <Database className="w-3.5 h-3.5 text-blue-500" />
          <span>{activeView === 'home' ? 'Workspace' : 'Connections'}</span>
        </button>

        <div className="h-4 w-px bg-[var(--tp-border)] mx-0.5" />

        <button
          onClick={handleNewQueryWindow}
          className="px-2 py-1 rounded hover:bg-[var(--tp-surface)] text-[var(--tp-text)] inline-flex items-center gap-1 font-medium"
          title="New Query Window"
        >
          <TerminalSquare className="w-3.5 h-3.5 text-blue-400" />
          <span>SQL</span>
        </button>

        <button
          onClick={handleNewDiagram}
          className="px-2 py-1 rounded hover:bg-[var(--tp-surface)] text-[var(--tp-text)] inline-flex items-center gap-1 font-medium"
          title="New ER Diagram"
        >
          <Network className="w-3.5 h-3.5 text-indigo-400" />
          <span>Diagram</span>
        </button>

        <button
          onClick={onOpenImportWizard}
          className="hidden sm:inline-flex px-2 py-1 rounded hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] items-center gap-1"
          title="Import CSV / JSON"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Import</span>
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setCommandPaletteOpen(true)}
          className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] inline-flex items-center gap-2"
        >
          <Search className="w-3 h-3" />
          <span className="hidden sm:inline">Open Anything</span>
          <kbd className="text-[10px] opacity-75">⌘K</kbd>
        </button>

        <button
          onClick={onNewConnection}
          title="New Connection"
          className="px-2 py-1 rounded bg-blue-500 hover:bg-blue-400 text-white font-medium inline-flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Connection</span>
        </button>

        <button
          onClick={() => setBottomDrawer(!bottomDrawerOpen)}
          title="Output & History"
          className={`p-1.5 rounded hover:bg-[var(--tp-surface)] ${
            bottomDrawerOpen ? 'text-blue-400' : 'text-[var(--tp-muted)]'
          }`}
        >
          <PanelBottom className="w-4 h-4" />
        </button>

        <button
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          title="Toggle Theme"
          className="p-1.5 rounded hover:bg-[var(--tp-surface)] text-[var(--tp-muted)]"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
}
