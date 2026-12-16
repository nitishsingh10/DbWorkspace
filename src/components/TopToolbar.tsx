import React from 'react';
import {
  Info,
  Network,
  Palette,
  PanelBottom,
  PanelLeft,
  Plus,
  Search,
  TerminalSquare,
  Upload,
} from 'lucide-react';
import brandLogo from '../assets/logo.png';
import { useWorkbenchStore } from '../store/useWorkbenchStore';

interface TopToolbarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onNewConnection: () => void;
  onOpenImportWizard: () => void;
  onOpenThemes: () => void;
  onOpenUpdates: () => void;
}

export function TopToolbar({
  sidebarOpen,
  onToggleSidebar,
  onNewConnection,
  onOpenImportWizard,
  onOpenThemes,
  onOpenUpdates,
}: TopToolbarProps) {
  const {
    themeConfig,
    updateInfo,
    activeView,
    connections,
    activeConnectionIds,
    focusedConnectionId,
    metadataByConn,
    diagrams,
    actionLogs,
    bottomDrawerOpen,
    setActiveView,
    setCommandPaletteOpen,
    setBottomDrawer,
    openPanel,
    createBlankDiagram,
    connectToProfile,
  } = useWorkbenchStore();

  const targetConnId = focusedConnectionId || activeConnectionIds[0] || connections[0]?.id;
  const targetConn = connections.find((c) => c.id === targetConnId);
  const latestError = actionLogs[0]?.status === 'error';

  const handleNewQueryWindow = async () => {
    if (!targetConn) {
      onNewConnection();
      return;
    }
    if (!activeConnectionIds.includes(targetConn.id)) {
      await connectToProfile(targetConn.id);
    }
    const latestMeta = useWorkbenchStore.getState().metadataByConn[targetConn.id];
    const targetSchema =
      latestMeta?.schemas.find(
        (s) => s.name === latestMeta.defaultSchema && (s.tables.length > 0 || s.views.length > 0)
      )?.name ||
      latestMeta?.schemas.find((s) => s.tables.length > 0 || s.views.length > 0)?.name ||
      latestMeta?.defaultSchema;
    openPanel({
      kind: 'query',
      title: `SQL — ${targetConn.name}`,
      connectionId: targetConn.id,
      schema: targetSchema,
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
    <header className="h-11 shrink-0 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] px-3 flex items-center justify-between gap-3 text-xs">
      {/* Left: Brand & View Switcher */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-2 pr-1">
          <img
            src={brandLogo}
            alt="DbWorkspace"
            className="w-5 h-5 rounded-md shadow-xs shrink-0"
          />
          <span className="font-semibold tracking-tight text-[var(--tp-text)] hidden sm:inline">
            DbWorkspace
          </span>
        </div>

        <div className="inline-flex items-center rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] p-0.5">
          <button
            onClick={() => setActiveView('home')}
            className={`px-2.5 py-0.5 rounded-md font-medium transition ${
              activeView === 'home'
                ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-xs'
                : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
            }`}
          >
            Connections
          </button>
          <button
            onClick={() => setActiveView('workspace')}
            className={`px-2.5 py-0.5 rounded-md font-medium transition ${
              activeView === 'workspace'
                ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-xs'
                : 'text-[var(--tp-muted)] hover:text-[var(--tp-text)]'
            }`}
          >
            Workspace
          </button>
        </div>

        {activeView === 'workspace' && (
          <>
            <button
              onClick={onToggleSidebar}
              title="Toggle Schema Sidebar"
              className={`p-1.5 rounded-md hover:bg-[var(--tp-surface)] transition ${
                sidebarOpen ? 'text-[var(--tp-text)]' : 'text-[var(--tp-muted)]'
              }`}
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            <div className="h-4 w-px bg-[var(--tp-border)]" />

            <button
              onClick={handleNewQueryWindow}
              className="px-2 py-1 rounded-md hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] inline-flex items-center gap-1.5 font-medium transition"
              title="New SQL Query Tab"
            >
              <TerminalSquare className="w-3.5 h-3.5" style={{ color: 'var(--tp-accent)' }} />
              <span>SQL</span>
            </button>

            <button
              onClick={handleNewDiagram}
              className="px-2 py-1 rounded-md hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] inline-flex items-center gap-1.5 font-medium transition"
              title="New ER Diagram"
            >
              <Network className="w-3.5 h-3.5 text-indigo-400" />
              <span>Diagram</span>
            </button>

            <button
              onClick={onOpenImportWizard}
              className="hidden md:inline-flex px-2 py-1 rounded-md hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] items-center gap-1.5 transition"
              title="Import CSV / JSON"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import</span>
            </button>
          </>
        )}
      </div>

      {/* Right: Search, Output, Custom Themes, Updates, + New */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setCommandPaletteOpen(true)}
          className="px-2.5 py-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] inline-flex items-center gap-2 transition"
        >
          <Search className="w-3 h-3" />
          <span className="hidden sm:inline">Search</span>
          <kbd className="text-[10px] opacity-70 font-mono">⌘K</kbd>
        </button>

        <button
          onClick={() => setBottomDrawer(!bottomDrawerOpen)}
          title="Output & Query History"
          className={`relative p-1.5 rounded-md hover:bg-[var(--tp-surface)] transition ${
            bottomDrawerOpen ? 'text-[var(--tp-text)] bg-[var(--tp-surface)]' : 'text-[var(--tp-muted)]'
          }`}
        >
          <PanelBottom className="w-4 h-4" />
          {latestError && (
            <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-rose-500" />
          )}
        </button>

        <button
          onClick={onOpenThemes}
          title={`Theme: ${themeConfig.name}`}
          className="px-2 py-1.5 rounded-md hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] inline-flex items-center gap-1.5 transition"
        >
          <Palette className="w-3.5 h-3.5" />
          <span
            className="w-2 h-2 rounded-full border border-white/20"
            style={{ backgroundColor: themeConfig.accent }}
          />
        </button>

        <button
          onClick={onOpenUpdates}
          title="About & Check for Updates"
          className="relative p-1.5 rounded-md hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] transition"
        >
          <Info className="w-4 h-4" />
          {updateInfo?.available && (
            <span
              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: 'var(--tp-accent)' }}
            />
          )}
        </button>

        <button
          onClick={onNewConnection}
          title="New Connection"
          className="ml-0.5 px-2.5 py-1 rounded-md font-medium tp-accent-btn inline-flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Connection</span>
        </button>
      </div>
    </header>
  );
}
