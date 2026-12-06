import React, { useMemo } from 'react';
import {
  DockviewApi,
  DockviewReact,
  DockviewReadyEvent,
  IDockviewHeaderActionsProps,
  IDockviewPanelHeaderProps,
  IDockviewPanelProps,
  IWatermarkPanelProps,
} from 'dockview-react';
import {
  Braces,
  Columns3,
  Cpu,
  ExternalLink,
  Eye,
  FunctionSquare,
  KeyRound,
  Network,
  Plus,
  SplitSquareHorizontal,
  SplitSquareVertical,
  TerminalSquare,
  Wrench,
  X,
} from 'lucide-react';
import brandLogo from '../assets/logo.png';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import { PanelKind, WorkbenchPanelParams } from '../types/workbench';
import { QueryWindowPanel } from './panels/QueryWindowPanel';
import { TableDataPanel } from './panels/TableDataPanel';
import { TableDesignerPanel } from './panels/TableDesignerPanel';
import { RoutineViewEditorPanel } from './panels/RoutineViewEditorPanel';
import { ErDiagramPanel } from './panels/ErDiagramPanel';
import { NoSqlCollectionPanel } from './panels/NoSqlCollectionPanel';
import { KvBrowserPanel } from './panels/KvBrowserPanel';

export function PanelContentView({ params }: { params: WorkbenchPanelParams }) {
  switch (params.kind) {
    case 'query':
      return <QueryWindowPanel params={params} />;
    case 'table_data':
      return <TableDataPanel params={params} />;
    case 'table_designer':
      return <TableDesignerPanel params={params} />;
    case 'view_editor':
    case 'routine_editor':
      return <RoutineViewEditorPanel params={params} />;
    case 'er_diagram':
      return <ErDiagramPanel params={params} />;
    case 'document_browser':
      return <NoSqlCollectionPanel params={params} />;
    case 'kv_browser':
      return <KvBrowserPanel params={params} />;
    default:
      return <div className="p-6 text-xs text-[var(--tp-muted)]">Unknown panel kind</div>;
  }
}

function PanelIcon({ kind, routineKind }: { kind: PanelKind; routineKind?: 'function' | 'procedure' }) {
  switch (kind) {
    case 'query':
      return <TerminalSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
    case 'table_data':
      return <Columns3 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    case 'table_designer':
      return <Wrench className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
    case 'view_editor':
      return <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    case 'routine_editor':
      return routineKind === 'procedure' ? (
        <Cpu className="w-3.5 h-3.5 text-pink-400 shrink-0" />
      ) : (
        <FunctionSquare className="w-3.5 h-3.5 text-violet-400 shrink-0" />
      );
    case 'er_diagram':
      return <Network className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
    case 'document_browser':
      return <Braces className="w-3.5 h-3.5 text-green-400 shrink-0" />;
    case 'kv_browser':
      return <KeyRound className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
  }
}

function WorkbenchTabHeader(props: IDockviewPanelHeaderProps) {
  const params = props.params as unknown as WorkbenchPanelParams;
  const popoutPanel = useWorkbenchStore((s) => s.popoutPanel);

  return (
    <div className="flex items-center gap-1.5 h-full max-w-[240px] group">
      <PanelIcon kind={params.kind} routineKind={params.routineKind} />
      <span className="truncate text-xs font-medium">{props.api.title}</span>
      <button
        onClick={(e) => {
          e.stopPropagation();
          popoutPanel(params);
        }}
        title="Pop Out to Separate Window"
        className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--tp-elevated)] text-[var(--tp-muted)] hover:text-[var(--tp-text)] transition ml-1"
      >
        <ExternalLink className="w-3 h-3" />
      </button>
      <button
        onClick={(e) => {
          e.stopPropagation();
          props.api.close();
        }}
        title="Close Tab"
        className="p-0.5 rounded hover:bg-[var(--tp-elevated)] text-[var(--tp-muted)] hover:text-rose-400 transition"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
}

function GroupHeaderActions(props: IDockviewHeaderActionsProps) {
  const { focusedConnectionId, connections, activeConnectionIds, metadataByConn } =
    useWorkbenchStore();
  const connId = focusedConnectionId || activeConnectionIds[0] || connections[0]?.id || '';
  const conn = connections.find((c) => c.id === connId);
  const meta = connId ? metadataByConn[connId] : undefined;

  const spawnInGroup = (direction?: 'right' | 'below') => {
    const id = `query_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const params: WorkbenchPanelParams = {
      panelId: id,
      kind: 'query',
      title: `Query — ${conn?.name || 'SQL'}`,
      connectionId: connId,
      schema: meta?.defaultSchema,
    };
    props.containerApi.addPanel({
      id,
      component: 'query',
      title: params.title,
      params,
      position: direction
        ? { referenceGroup: props.group, direction }
        : { referenceGroup: props.group },
    });
  };

  return (
    <div className="flex items-center gap-1 px-1.5 h-full">
      <button
        onClick={() => spawnInGroup()}
        title="New Query Tab in This Pane"
        className="p-1 rounded hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
      <button
        onClick={() => spawnInGroup('right')}
        title="Split Right (New Query Window)"
        className="p-1 rounded hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
      >
        <SplitSquareHorizontal className="w-3.5 h-3.5" />
      </button>
      <button
        onClick={() => spawnInGroup('below')}
        title="Split Down (New Query Window)"
        className="p-1 rounded hover:bg-[var(--tp-surface)] text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
      >
        <SplitSquareVertical className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function WorkbenchWatermark(_props: IWatermarkPanelProps) {
  const {
    connections,
    activeConnectionIds,
    focusedConnectionId,
    diagrams,
    openPanel,
    createBlankDiagram,
    connectToProfile,
  } = useWorkbenchStore();

  const targetId = focusedConnectionId || activeConnectionIds[0] || connections[0]?.id;
  const targetConn = connections.find((c) => c.id === targetId);

  return (
    <div className="h-full w-full flex items-center justify-center p-6 bg-[var(--tp-bg)] text-[var(--tp-text)]">
      <div className="max-w-md text-center space-y-4">
        <img
          src={brandLogo}
          alt="DbWorkspace"
          className="w-12 h-12 rounded-2xl mx-auto shadow-sm"
        />
        <div>
          <h3 className="text-base font-semibold">DbWorkspace Studio</h3>
          <p className="text-xs text-[var(--tp-muted)] mt-1 leading-relaxed">
            Open query windows, table grids, schema designers, and ER diagrams side by side or
            drag tabs to split panes.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            onClick={async () => {
              if (!targetConn) return;
              if (!activeConnectionIds.includes(targetConn.id)) {
                await connectToProfile(targetConn.id);
              }
              openPanel({
                kind: 'query',
                title: `Query — ${targetConn.name}`,
                connectionId: targetConn.id,
              });
            }}
            className="px-3.5 py-2 rounded-lg text-xs font-medium tp-accent-btn inline-flex items-center gap-1.5"
          >
            <TerminalSquare className="w-3.5 h-3.5" /> Open Query Window
          </button>
          <button
            onClick={async () => {
              const d = await createBlankDiagram(
                `Diagram ${diagrams.length + 1}`,
                targetConn?.id,
                targetConn?.engine ?? 'embedded_mysql'
              );
              openPanel({
                panelId: `diagram_${d.id}`,
                kind: 'er_diagram',
                title: d.name,
                connectionId: targetConn?.id || '',
                diagramId: d.id,
              });
            }}
            className="px-3.5 py-2 rounded-lg text-xs font-medium border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1.5"
          >
            <Network className="w-3.5 h-3.5 text-indigo-400" /> New ER Diagram
          </button>
        </div>
      </div>
    </div>
  );
}

const DOCK_COMPONENTS: Record<string, React.FunctionComponent<IDockviewPanelProps>> = {
  query: (p) => <PanelContentView params={p.params as unknown as WorkbenchPanelParams} />,
  table_data: (p) => <PanelContentView params={p.params as unknown as WorkbenchPanelParams} />,
  table_designer: (p) => <PanelContentView params={p.params as unknown as WorkbenchPanelParams} />,
  view_editor: (p) => <PanelContentView params={p.params as unknown as WorkbenchPanelParams} />,
  routine_editor: (p) => <PanelContentView params={p.params as unknown as WorkbenchPanelParams} />,
  er_diagram: (p) => <PanelContentView params={p.params as unknown as WorkbenchPanelParams} />,
  document_browser: (p) => <PanelContentView params={p.params as unknown as WorkbenchPanelParams} />,
  kv_browser: (p) => <PanelContentView params={p.params as unknown as WorkbenchPanelParams} />,
};

export function WorkspaceLayout() {
  const setDockApi = useWorkbenchStore((s) => s.setDockApi);

  const onReady = (event: DockviewReadyEvent) => {
    const api = event.api as DockviewApi;
    setDockApi(api);
    api.onDidActivePanelChange(() => {
      requestAnimationFrame(() => {
        const activeTab = document.querySelector('.dv-active-tab');
        activeTab?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      });
    });
  };

  const components = useMemo(() => DOCK_COMPONENTS, []);

  return (
    <div className="flex-1 min-w-0 h-full">
      <DockviewReact
        className="dockview-theme-workbench h-full w-full"
        components={components}
        defaultTabComponent={WorkbenchTabHeader}
        rightHeaderActionsComponent={GroupHeaderActions}
        watermarkComponent={WorkbenchWatermark}
        onReady={onReady}
      />
    </div>
  );
}
