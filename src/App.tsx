import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useWorkbenchStore } from './store/useWorkbenchStore';
import { ConnectionProfile, EngineKind } from './types/workbench';
import { TopToolbar } from './components/TopToolbar';
import { ConnectionsHome } from './components/ConnectionsHome';
import { SidebarNavigator } from './components/SidebarNavigator';
import { PanelContentView, WorkspaceLayout } from './components/WorkspaceLayout';
import { ActionOutputDrawer } from './components/ActionOutputDrawer';
import { ConnectionModal } from './components/ConnectionModal';
import { CommandPalette } from './components/CommandPalette';
import { ImportModal } from './components/ImportModal';

export function App() {
  const {
    initialized,
    activeView,
    init,
    saveConnection,
    connectToProfile,
    getPopoutPanelPayload,
  } = useWorkbenchStore();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [connModalState, setConnModalState] = useState<{
    open: boolean;
    initial?: ConnectionProfile | null;
    defaultEngine?: EngineKind;
  }>({ open: false });
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    init();
  }, [init]);

  if (!initialized) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-[var(--tp-bg)] text-[var(--tp-muted)] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
        <div className="text-xs">Loading...</div>
      </div>
    );
  }

  const popoutPanelId = new URLSearchParams(window.location.search).get('popout');
  if (popoutPanelId) {
    const payload = getPopoutPanelPayload(popoutPanelId);
    if (!payload) {
      return (
        <div className="h-screen w-screen flex items-center justify-center bg-[var(--tp-bg)] text-xs text-[var(--tp-muted)]">
          Window payload not found.
        </div>
      );
    }
    return (
      <div className="h-screen w-screen flex flex-col bg-[var(--tp-bg)]">
        <div className="h-8 px-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
          <span className="font-semibold">{payload.title}</span>
          <span className="text-[11px] text-[var(--tp-muted)]">Detached Tab</span>
        </div>
        <div className="flex-1 min-h-0">
          <PanelContentView params={payload} />
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--tp-bg)] text-[var(--tp-text)]">
      <TopToolbar
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onNewConnection={() => setConnModalState({ open: true, defaultEngine: 'embedded_mysql' })}
        onOpenImportWizard={() => setImportOpen(true)}
      />

      <div className="flex-1 min-h-0 flex flex-col">
        {activeView === 'home' ? (
          <div className="flex-1 min-h-0">
            <ConnectionsHome
              onNewConnection={(eng) =>
                setConnModalState({ open: true, defaultEngine: eng || 'embedded_mysql' })
              }
              onEditConnection={(profile) =>
                setConnModalState({ open: true, initial: profile })
              }
            />
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex">
            {sidebarOpen && (
              <SidebarNavigator
                onNewConnection={() =>
                  setConnModalState({ open: true, defaultEngine: 'embedded_mysql' })
                }
              />
            )}
            <WorkspaceLayout />
          </div>
        )}

        <ActionOutputDrawer />
      </div>

      {connModalState.open && (
        <ConnectionModal
          initial={connModalState.initial}
          defaultEngine={connModalState.defaultEngine}
          onClose={() => setConnModalState({ open: false })}
          onSave={async (profile, connectNow) => {
            await saveConnection(profile);
            if (connectNow) {
              await connectToProfile(profile.id);
            }
          }}
        />
      )}

      {importOpen && <ImportModal onClose={() => setImportOpen(false)} />}

      <CommandPalette />
    </div>
  );
}

export default App;
