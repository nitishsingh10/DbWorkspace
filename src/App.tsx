import React, { useEffect, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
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
import { ThemeModal } from './components/ThemeModal';
import { UpdatesModal } from './components/UpdatesModal';

export function App() {
  const {
    initialized,
    activeView,
    updateInfo,
    setUpdateInfo,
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
    defaultMode?: 'local' | 'remote';
    prefill?: Partial<ConnectionProfile>;
  }>({ open: false });
  const [importOpen, setImportOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);

  useEffect(() => {
    init();
  }, [init]);

  if (!initialized) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-[var(--tp-bg)] text-[var(--tp-muted)] gap-2.5">
        <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--tp-accent)' }} />
        <div className="text-xs tracking-wide">Starting DbWorkspace...</div>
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
      <div className="h-screen w-screen flex flex-col bg-[var(--tp-bg)] text-[var(--tp-text)]">
        <div className="h-9 px-3 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
          <span className="font-semibold">{payload.title}</span>
          <span className="text-[11px] text-[var(--tp-muted)]">Detached Window</span>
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
        onNewConnection={() => setConnModalState({ open: true, defaultEngine: 'mysql', defaultMode: 'local' })}
        onOpenImportWizard={() => setImportOpen(true)}
        onOpenThemes={() => setThemeOpen(true)}
        onOpenUpdates={() => setUpdatesOpen(true)}
      />

      {updateInfo?.available && (
        <div className="h-8 px-4 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
          <span className="text-[var(--tp-muted)]">
            A new version <strong className="text-[var(--tp-text)]">v{updateInfo.version}</strong> is
            ready to install.
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setUpdatesOpen(true)}
              className="px-2.5 py-0.5 rounded-md font-medium tp-accent-btn inline-flex items-center gap-1 text-[11px]"
            >
              <Download className="w-3 h-3" /> Update Now
            </button>
            <button
              onClick={() => setUpdateInfo(null)}
              className="p-0.5 text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 flex flex-col">
        {activeView === 'home' ? (
          <div className="flex-1 min-h-0">
            <ConnectionsHome
              onNewConnection={(eng, prefill, mode) =>
                setConnModalState({
                  open: true,
                  defaultEngine: eng || 'mysql',
                  defaultMode: mode,
                  prefill,
                })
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
                  setConnModalState({ open: true, defaultEngine: 'mysql', defaultMode: 'local' })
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
          defaultMode={connModalState.defaultMode}
          prefill={connModalState.prefill}
          onClose={() => setConnModalState({ open: false })}
          onSave={async (profile, connectNow, rawPassword) => {
            await saveConnection(profile, rawPassword);
            if (connectNow) {
              await connectToProfile(
                profile.id,
                rawPassword !== undefined
                  ? { username: profile.username, password: rawPassword }
                  : undefined
              );
            }
          }}
        />
      )}

      {importOpen && <ImportModal onClose={() => setImportOpen(false)} />}
      {themeOpen && <ThemeModal onClose={() => setThemeOpen(false)} />}
      {updatesOpen && <UpdatesModal onClose={() => setUpdatesOpen(false)} />}

      <CommandPalette />
    </div>
  );
}

export default App;
