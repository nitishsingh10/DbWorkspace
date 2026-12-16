import { create } from 'zustand';
import { DockviewApi } from 'dockview-react';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import {
  ActionLogItem,
  ConnectionProfile,
  DatabaseMetadata,
  DiscoveryResult,
  EngineKind,
  ErDiagram,
  QueryExecutionResult,
  QueryHistoryItem,
  SavedQuery,
  StoragePathsInfo,
  TcpBridgeStatus,
  ThemeAppearance,
  WorkbenchPanelParams,
  WorkbenchThemeConfig,
} from '../types/workbench';
import {
  DEFAULT_THEME_CONFIG,
  THEME_PRESETS,
  applyThemeToDocument,
  normalizeThemeConfig,
} from '../themes/themeManager';
import { UpdateCheckOutcome, checkForAppUpdate } from '../services/updaterService';
import {
  cleanupEmbeddedStorage,
  connectDatabase,
  disconnectDatabase,
  discoverLocalDatabases,
  executeDatabaseQuery,
  getStoragePaths,
  introspectDatabase,
  isPopoutWindow,
  startLocalTcpBridge,
  startMainWindowEngineRpcHost,
  stopLocalTcpBridge,
  updateLocalDatabaseAuth,
} from '../engines/engineService';
import { isTauriEnv, readStore, writeStore } from '../engines/storageBridge';

interface WorkbenchState {
  initialized: boolean;
  theme: ThemeAppearance;
  themeConfig: WorkbenchThemeConfig;
  autoCheckUpdates: boolean;
  updateInfo: UpdateCheckOutcome | null;
  activeView: 'home' | 'workspace';
  storagePaths: StoragePathsInfo | null;
  discovery: DiscoveryResult | null;
  scanningDiscovery: boolean;
  tcpBridges: Record<string, TcpBridgeStatus>;
  connections: ConnectionProfile[];
  activeConnectionIds: string[];
  focusedConnectionId: string | null;
  connectingIds: Record<string, boolean>;
  metadataByConn: Record<string, DatabaseMetadata>;
  diagrams: ErDiagram[];
  savedQueries: SavedQuery[];
  queryHistory: QueryHistoryItem[];
  actionLogs: ActionLogItem[];
  dockApi: DockviewApi | null;
  commandPaletteOpen: boolean;
  bottomDrawerOpen: boolean;
  bottomDrawerTab: 'output' | 'history';

  init: () => Promise<void>;
  setTheme: (theme: ThemeAppearance) => void;
  setThemeConfig: (config: WorkbenchThemeConfig) => void;
  setAutoCheckUpdates: (enabled: boolean) => Promise<void>;
  setUpdateInfo: (info: UpdateCheckOutcome | null) => void;
  setActiveView: (view: 'home' | 'workspace') => void;
  setDockApi: (api: DockviewApi | null) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setBottomDrawer: (open: boolean, tab?: 'output' | 'history') => void;
  setFocusedConnection: (id: string | null) => void;

  saveConnection: (profile: ConnectionProfile, rawPasswordForAuth?: string) => Promise<void>;
  deleteConnection: (id: string) => Promise<void>;
  refreshDiscovery: () => Promise<void>;
  toggleTcpBridge: (id: string, enable: boolean) => Promise<TcpBridgeStatus | null>;
  connectToProfile: (
    id: string,
    credentialOverride?: { username?: string; password?: string }
  ) => Promise<DatabaseMetadata>;
  disconnectProfile: (id: string) => Promise<void>;
  refreshSchema: (id: string) => Promise<DatabaseMetadata | undefined>;
  executeSqlForConnection: (
    connectionId: string,
    sql: string,
    actionLabel?: string,
    targetSchema?: string
  ) => Promise<QueryExecutionResult>;

  saveDiagram: (diagram: ErDiagram) => Promise<void>;
  deleteDiagram: (id: string) => Promise<void>;
  createBlankDiagram: (
    name: string,
    connectionId?: string,
    engine?: EngineKind
  ) => Promise<ErDiagram>;

  saveQueryBookmark: (query: SavedQuery) => Promise<void>;
  deleteQueryBookmark: (id: string) => Promise<void>;

  logAction: (entry: Omit<ActionLogItem, 'id' | 'timestamp'>) => void;
  openPanel: (params: Omit<WorkbenchPanelParams, 'panelId'> & { panelId?: string }) => void;
  popoutPanel: (params: WorkbenchPanelParams) => Promise<void>;
  getPopoutPanelPayload: (panelId: string) => WorkbenchPanelParams | null;
}

const POPOUT_STORAGE_PREFIX = 'omni_popout_payload_';
const STATE_SYNC_CHANNEL =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('omni_workbench_sync') : null;

export const useWorkbenchStore = create<WorkbenchState>((set, get) => {
  if (STATE_SYNC_CHANNEL) {
    STATE_SYNC_CHANNEL.onmessage = (ev) => {
      if (ev.data?.type === 'REFRESH_SCHEMA' && ev.data.connectionId) {
        get().refreshSchema(ev.data.connectionId);
      } else if (ev.data?.type === 'SYNC_DIAGRAMS' && Array.isArray(ev.data.diagrams)) {
        set({ diagrams: ev.data.diagrams });
      }
    };
  }

  return {
    initialized: false,
    theme: DEFAULT_THEME_CONFIG.appearance,
    themeConfig: DEFAULT_THEME_CONFIG,
    autoCheckUpdates: true,
    updateInfo: null,
    activeView: 'home',
    storagePaths: null,
    discovery: null,
    scanningDiscovery: false,
    tcpBridges: {},
    connections: [],
    activeConnectionIds: [],
    focusedConnectionId: null,
    connectingIds: {},
    metadataByConn: {},
    diagrams: [],
    savedQueries: [],
    queryHistory: [],
    actionLogs: [],
    dockApi: null,
    commandPaletteOpen: false,
    bottomDrawerOpen: false,
    bottomDrawerTab: 'output',

    init: async () => {
      if (get().initialized) return;

      const [
        storedConns,
        storedDiagrams,
        storedQueries,
        storedHistory,
        storedThemeRaw,
        storedAutoUpdates,
        paths,
      ] = await Promise.all([
        readStore<ConnectionProfile[]>('connections', []),
        readStore<ErDiagram[]>('diagrams', []),
        readStore<SavedQuery[]>('saved_queries', []),
        readStore<QueryHistoryItem[]>('query_history', []),
        readStore<unknown>('theme', DEFAULT_THEME_CONFIG),
        readStore<boolean>('auto_check_updates', true),
        getStoragePaths(),
      ]);

      const themeConfig = normalizeThemeConfig(storedThemeRaw);
      applyThemeToDocument(themeConfig);
      startMainWindowEngineRpcHost((id) => get().connections.find((c) => c.id === id));

      set({
        initialized: true,
        storagePaths: paths,
        connections: storedConns,
        diagrams: storedDiagrams,
        savedQueries: storedQueries,
        queryHistory: storedHistory,
        theme: themeConfig.appearance,
        themeConfig,
        autoCheckUpdates: storedAutoUpdates !== false,
        focusedConnectionId: storedConns[0]?.id ?? null,
      });

      if (!isPopoutWindow() && isTauriEnv() && storedAutoUpdates !== false) {
        checkForAppUpdate()
          .then((outcome) => {
            if (outcome.available) set({ updateInfo: outcome });
          })
          .catch(() => {});
      }

      if (!isPopoutWindow()) {
        get().refreshDiscovery().catch(() => {});
      }

      if (isPopoutWindow()) {
        const panelId = new URLSearchParams(window.location.search).get('popout');
        if (panelId) {
          const payload = get().getPopoutPanelPayload(panelId);
          if (payload?.connectionId) {
            try {
              await get().connectToProfile(payload.connectionId);
            } catch {
              // handled inside panel
            }
          }
        }
      }
    },

    setTheme: (appearance) => {
      const targetPreset =
        THEME_PRESETS.find((p) => p.appearance === appearance) ?? DEFAULT_THEME_CONFIG;
      get().setThemeConfig(targetPreset);
    },

    setThemeConfig: (themeConfig) => {
      applyThemeToDocument(themeConfig);
      writeStore('theme', themeConfig);
      set({ themeConfig, theme: themeConfig.appearance });
    },

    setAutoCheckUpdates: async (autoCheckUpdates) => {
      set({ autoCheckUpdates });
      await writeStore('auto_check_updates', autoCheckUpdates);
    },

    setUpdateInfo: (updateInfo) => set({ updateInfo }),

    setActiveView: (activeView) => set({ activeView }),
    setDockApi: (dockApi) => set({ dockApi }),
    setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
    setBottomDrawer: (open, tab) =>
      set((s) => ({
        bottomDrawerOpen: open,
        bottomDrawerTab: tab ?? s.bottomDrawerTab,
      })),
    setFocusedConnection: (focusedConnectionId) => set({ focusedConnectionId }),

    refreshDiscovery: async () => {
      set({ scanningDiscovery: true });
      try {
        const res = await discoverLocalDatabases();
        const activeFromEngine = (res.activeSessions || []).map((s) => s.id);
        const curConns = get().connections;
        const validActive = activeFromEngine.filter((id) =>
          curConns.some((c) => c.id === id)
        );
        const curMeta = get().metadataByConn;
        set((s) => ({
          discovery: res,
          tcpBridges: res.tcpBridges ?? s.tcpBridges,
          activeConnectionIds:
            validActive.length > 0
              ? Array.from(new Set([...s.activeConnectionIds, ...validActive]))
              : s.activeConnectionIds,
        }));
        for (const id of validActive) {
          if (!curMeta[id]) {
            get().refreshSchema(id).catch(() => {});
          }
        }
      } catch {
        // engine server may be offline in pure static preview
      } finally {
        set({ scanningDiscovery: false });
      }
    },

    saveConnection: async (profile, rawPasswordForAuth) => {
      const exists = get().connections.some((c) => c.id === profile.id);
      const next = exists
        ? get().connections.map((c) => (c.id === profile.id ? profile : c))
        : [profile, ...get().connections];
      set({ connections: next });
      await writeStore('connections', next);
      if (profile.isEmbedded) {
        const authPassword = rawPasswordForAuth !== undefined ? rawPasswordForAuth : profile.password;
        if (exists || profile.username?.trim() || authPassword) {
          await updateLocalDatabaseAuth({
            ...profile,
            password: authPassword,
          }).catch(() => {});
        }
        const isActiveConn = get().activeConnectionIds.includes(profile.id);
        const isTcpCapable =
          profile.engine === 'embedded_mysql' || profile.engine === 'embedded_postgres';
        if (isTcpCapable && profile.exposeTcpPort && (isActiveConn || get().tcpBridges[profile.id])) {
          const bridge = await startLocalTcpBridge({
            ...profile,
            password: authPassword,
          }).catch(() => null);
          if (bridge) {
            set((s) => ({ tcpBridges: { ...s.tcpBridges, [profile.id]: bridge } }));
          }
        } else if (isTcpCapable && !profile.exposeTcpPort && get().tcpBridges[profile.id]) {
          await stopLocalTcpBridge(profile.id);
          set((s) => {
            const nextMap = { ...s.tcpBridges };
            delete nextMap[profile.id];
            return { tcpBridges: nextMap };
          });
        }
      }
    },

    toggleTcpBridge: async (id, enable) => {
      const profile = get().connections.find((c) => c.id === id);
      if (!profile) return null;
      if (enable) {
        const status = await startLocalTcpBridge(profile);
        set((s) => ({ tcpBridges: { ...s.tcpBridges, [id]: status } }));
        get().refreshDiscovery().catch(() => {});
        return status;
      }
      await stopLocalTcpBridge(id);
      set((s) => {
        const nextMap = { ...s.tcpBridges };
        delete nextMap[id];
        return { tcpBridges: nextMap };
      });
      get().refreshDiscovery().catch(() => {});
      return null;
    },

    deleteConnection: async (id) => {
      const target = get().connections.find((c) => c.id === id);
      if (target) {
        await disconnectDatabase(target).catch(() => {});
        await cleanupEmbeddedStorage(target).catch(() => {});
      }
      const next = get().connections.filter((c) => c.id !== id);
      const activeIds = get().activeConnectionIds.filter((x) => x !== id);
      const meta = { ...get().metadataByConn };
      delete meta[id];
      const nextBridges = { ...get().tcpBridges };
      delete nextBridges[id];
      set({
        connections: next,
        activeConnectionIds: activeIds,
        metadataByConn: meta,
        tcpBridges: nextBridges,
        focusedConnectionId:
          get().focusedConnectionId === id
            ? (activeIds[0] ?? next[0]?.id ?? null)
            : get().focusedConnectionId,
      });
      await writeStore('connections', next);
      get().refreshDiscovery().catch(() => {});
    },

    connectToProfile: async (id, credentialOverride) => {
      const profile = get().connections.find((c) => c.id === id);
      if (!profile) throw new Error('Connection profile not found');

      const effectiveProfile: ConnectionProfile = credentialOverride
        ? {
            ...profile,
            username: credentialOverride.username ?? profile.username,
            password: credentialOverride.password ?? profile.password,
          }
        : profile;

      set((s) => ({ connectingIds: { ...s.connectingIds, [id]: true } }));
      const start = performance.now();
      try {
        const meta = await connectDatabase(effectiveProfile);
        const now = new Date().toISOString();
        const updatedConnections = get().connections.map((c) =>
          c.id === id ? { ...c, lastConnectedAt: now } : c
        );
        await writeStore('connections', updatedConnections);

        set((s) => ({
          connections: updatedConnections,
          activeConnectionIds: s.activeConnectionIds.includes(id)
            ? s.activeConnectionIds
            : [...s.activeConnectionIds, id],
          focusedConnectionId: id,
          metadataByConn: { ...s.metadataByConn, [id]: meta },
          connectingIds: { ...s.connectingIds, [id]: false },
          activeView: isPopoutWindow() ? s.activeView : 'workspace',
        }));

        get().logAction({
          connectionName: profile.name,
          action: 'Connect',
          status: 'success',
          durationMs: Math.round(performance.now() - start),
          details: meta.serverVersion,
        });

        get().refreshDiscovery().catch(() => {});
        return meta;
      } catch (err) {
        set((s) => ({ connectingIds: { ...s.connectingIds, [id]: false } }));
        const msg = err instanceof Error ? err.message : String(err);
        get().logAction({
          connectionName: profile.name,
          action: 'Connect',
          status: 'error',
          durationMs: Math.round(performance.now() - start),
          details: msg,
        });
        throw err;
      }
    },

    disconnectProfile: async (id) => {
      const profile = get().connections.find((c) => c.id === id);
      if (profile) {
        await disconnectDatabase(profile).catch(() => {});
      }
      set((s) => {
        const nextMeta = { ...s.metadataByConn };
        delete nextMeta[id];
        const nextBridges = { ...s.tcpBridges };
        delete nextBridges[id];
        const nextActive = s.activeConnectionIds.filter((x) => x !== id);
        return {
          activeConnectionIds: nextActive,
          metadataByConn: nextMeta,
          tcpBridges: nextBridges,
          focusedConnectionId:
            s.focusedConnectionId === id ? (nextActive[0] ?? null) : s.focusedConnectionId,
        };
      });
      get().refreshDiscovery().catch(() => {});
    },

    refreshSchema: async (id) => {
      const profile = get().connections.find((c) => c.id === id);
      if (!profile) return undefined;
      const meta = await introspectDatabase(profile, profile.database);
      set((s) => ({
        metadataByConn: { ...s.metadataByConn, [id]: meta },
      }));
      return meta;
    },

    executeSqlForConnection: async (
      connectionId,
      sql,
      actionLabel = 'Execute',
      targetSchema
    ) => {
      const profile = get().connections.find((c) => c.id === connectionId);
      if (!profile) throw new Error('Connection not found');

      if (!get().activeConnectionIds.includes(connectionId)) {
        await get().connectToProfile(connectionId);
      }

      const start = performance.now();
      try {
        const res = await executeDatabaseQuery(profile, sql, targetSchema);
        const totalRows = res.resultSets.reduce(
          (acc, rs) => acc + (rs.rows.length || rs.affectedRows || 0),
          0
        );

        const historyEntry: QueryHistoryItem = {
          id: `qh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          connectionId,
          connectionName: profile.name,
          engine: profile.engine,
          sql: sql.trim().slice(0, 4000),
          status: 'success',
          durationMs: res.totalDurationMs,
          rowCount: totalRows,
          executedAt: new Date().toISOString(),
        };

        const nextHistory = [historyEntry, ...get().queryHistory].slice(0, 120);
        set({ queryHistory: nextHistory });
        writeStore('query_history', nextHistory);

        get().logAction({
          connectionName: profile.name,
          action: actionLabel,
          status: 'success',
          durationMs: res.totalDurationMs,
          details: res.messages.join(' | ') || 'OK',
        });

        if (/\b(CREATE|ALTER|DROP|RENAME|TRUNCATE|USE|createCollection)\b/i.test(sql)) {
          await get().refreshSchema(connectionId).catch(() => {});
          STATE_SYNC_CHANNEL?.postMessage({ type: 'REFRESH_SCHEMA', connectionId });
        }

        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const dur = Math.round(performance.now() - start);
        const historyEntry: QueryHistoryItem = {
          id: `qh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          connectionId,
          connectionName: profile.name,
          engine: profile.engine,
          sql: sql.trim().slice(0, 4000),
          status: 'error',
          durationMs: dur,
          rowCount: 0,
          errorMessage: msg,
          executedAt: new Date().toISOString(),
        };
        const nextHistory = [historyEntry, ...get().queryHistory].slice(0, 120);
        set({ queryHistory: nextHistory });
        writeStore('query_history', nextHistory);

        get().logAction({
          connectionName: profile.name,
          action: actionLabel,
          status: 'error',
          durationMs: dur,
          details: msg,
        });
        throw err;
      }
    },

    saveDiagram: async (diagram) => {
      const updated = { ...diagram, updatedAt: new Date().toISOString() };
      const exists = get().diagrams.some((d) => d.id === updated.id);
      const next = exists
        ? get().diagrams.map((d) => (d.id === updated.id ? updated : d))
        : [updated, ...get().diagrams];
      set({ diagrams: next });
      await writeStore('diagrams', next);
      STATE_SYNC_CHANNEL?.postMessage({ type: 'SYNC_DIAGRAMS', diagrams: next });
    },

    deleteDiagram: async (id) => {
      const next = get().diagrams.filter((d) => d.id !== id);
      set({ diagrams: next });
      await writeStore('diagrams', next);
      STATE_SYNC_CHANNEL?.postMessage({ type: 'SYNC_DIAGRAMS', diagrams: next });
    },

    createBlankDiagram: async (name, connectionId, engine = 'embedded_mysql') => {
      const diagram: ErDiagram = {
        id: `diag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        connectionId,
        targetEngine: engine,
        displayMode: 'all',
        tables: [],
        notes: [],
        relations: [],
        updatedAt: new Date().toISOString(),
      };
      await get().saveDiagram(diagram);
      return diagram;
    },

    saveQueryBookmark: async (query) => {
      const exists = get().savedQueries.some((q) => q.id === query.id);
      const next = exists
        ? get().savedQueries.map((q) => (q.id === query.id ? query : q))
        : [query, ...get().savedQueries];
      set({ savedQueries: next });
      await writeStore('saved_queries', next);
    },

    deleteQueryBookmark: async (id) => {
      const next = get().savedQueries.filter((q) => q.id !== id);
      set({ savedQueries: next });
      await writeStore('saved_queries', next);
    },

    logAction: (entry) => {
      const item: ActionLogItem = {
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString(),
        ...entry,
      };
      set((s) => ({ actionLogs: [item, ...s.actionLogs].slice(0, 200) }));
    },

    openPanel: (rawParams) => {
      const panelId =
        rawParams.panelId ??
        `${rawParams.kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const params: WorkbenchPanelParams = { ...rawParams, panelId };

      set({ activeView: 'workspace' });

      const tryAdd = () => {
        const api = get().dockApi;
        if (!api) return false;
        const existing = api.getPanel(panelId);
        if (existing) {
          existing.api.setActive();
          return true;
        }
        api.addPanel({
          id: panelId,
          component: params.kind,
          title: params.title,
          params,
        });
        return true;
      };

      if (!tryAdd()) {
        setTimeout(() => {
          tryAdd();
        }, 60);
      }
    },

    popoutPanel: async (params) => {
      const payloadKey = `${POPOUT_STORAGE_PREFIX}${params.panelId}`;
      localStorage.setItem(payloadKey, JSON.stringify(params));

      if (isTauriEnv()) {
        const label = `popout-${params.panelId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}-${Date.now().toString(36)}`;
        const url = `/?popout=${encodeURIComponent(params.panelId)}`;
        const win = new WebviewWindow(label, {
          url,
          title: `${params.title} — DbWorkspace`,
          width: 1120,
          height: 760,
          resizable: true,
        });
        win.once('tauri://error', (e) => {
          get().logAction({
            connectionName: 'Workspace',
            action: 'Pop-out Window',
            status: 'error',
            details: `Failed to open native window: ${JSON.stringify(e)}`,
          });
        });
      } else {
        window.open(
          `/?popout=${encodeURIComponent(params.panelId)}`,
          '_blank',
          'width=1120,height=760'
        );
      }
    },

    getPopoutPanelPayload: (panelId) => {
      try {
        const raw = localStorage.getItem(`${POPOUT_STORAGE_PREFIX}${panelId}`);
        return raw ? (JSON.parse(raw) as WorkbenchPanelParams) : null;
      } catch {
        return null;
      }
    },
  };
});
