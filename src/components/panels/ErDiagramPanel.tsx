import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Connection,
  Controls,
  Edge,
  EdgeLabelRenderer,
  EdgeProps,
  getBezierPath,
  Handle,
  MarkerType,
  MiniMap,
  Node,
  NodeProps,
  Position,
  ReactFlow,
  ReactFlowInstance,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import { toPng } from 'html-to-image';
import {
  Code2,
  Database,
  Download,
  Edit3,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Link2,
  Plus,
  RefreshCw,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import {
  generateDiagramForwardSql,
  getCommonDataTypes,
  getEngineCapabilities,
} from '../../engines/sqlDialect';
import {
  ColumnMeta,
  DiagramRelationEdgeData,
  DiagramTableNodeData,
  EngineKind,
  ErDiagram,
  WorkbenchPanelParams,
} from '../../types/workbench';

type ErTableNode = Node<
  {
    table: DiagramTableNodeData;
    displayMode: ErDiagram['displayMode'];
    fkColumns: Set<string>;
    onEditTable: (tableId: string) => void;
    onRemoveTable: (tableId: string) => void;
  },
  'erTable'
>;

type ErEdge = Edge<{
  relation: DiagramRelationEdgeData;
  labelOffsetY: number;
  onSelectRelation: (relId: string) => void;
}>;

function ErTableNodeView({ data }: NodeProps<ErTableNode>) {
  const { table, displayMode, fkColumns, onEditTable, onRemoveTable } = data;
  const visibleCols =
    displayMode === 'compact'
      ? []
      : displayMode === 'keys'
        ? table.columns.filter((c) => c.isPrimaryKey || fkColumns.has(c.name) || c.isUnique)
        : table.columns;

  return (
    <div className="min-w-[230px] max-w-[290px] rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-lg overflow-hidden">
      <div
        className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[var(--tp-border)]"
        style={{ backgroundColor: `${table.color || '#3b82f6'}1c` }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Table2 className="w-3.5 h-3.5 shrink-0" style={{ color: table.color || '#3b82f6' }} />
          <div className="min-w-0">
            <div className="text-[10px] text-[var(--tp-muted)] font-mono leading-none">
              {table.schema}
            </div>
            <div className="text-xs font-semibold truncate">{table.tableName}</div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0 nodrag">
          <button
            onClick={() => onEditTable(table.id)}
            title="Edit Columns"
            className="p-1 rounded hover:bg-[var(--tp-elevated)] text-[var(--tp-muted)] hover:text-blue-400"
          >
            <Edit3 className="w-3 h-3" />
          </button>
          <button
            onClick={() => onRemoveTable(table.id)}
            title="Remove"
            className="p-1 rounded hover:bg-[var(--tp-elevated)] text-[var(--tp-muted)] hover:text-rose-400"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {visibleCols.length === 0 && (
        <div className="relative px-3 py-2 text-[11px] text-[var(--tp-muted)] flex justify-between">
          <Handle type="target" position={Position.Left} id="tL:__table__" className="!w-2 !h-2 !bg-blue-400" />
          <Handle type="source" position={Position.Left} id="sL:__table__" className="!w-2 !h-2 !bg-indigo-400 opacity-0" />
          <span>{table.columns.length} columns</span>
          <Handle type="target" position={Position.Right} id="tR:__table__" className="!w-2 !h-2 !bg-blue-400 opacity-0" />
          <Handle type="source" position={Position.Right} id="sR:__table__" className="!w-2 !h-2 !bg-indigo-400" />
        </div>
      )}

      {visibleCols.length > 0 && (
        <div className="divide-y divide-[var(--tp-border)] text-[11px]">
          {visibleCols.map((col) => {
            const isFk = fkColumns.has(col.name);
            return (
              <div
                key={col.name}
                className="relative px-3 py-1 flex items-center justify-between gap-2 hover:bg-[var(--tp-elevated)]/60"
              >
                <Handle
                  type="target"
                  position={Position.Left}
                  id={`tL:${col.name}`}
                  className="!w-2 !h-2 !bg-blue-400 !border-[var(--tp-surface)]"
                />
                <Handle
                  type="source"
                  position={Position.Left}
                  id={`sL:${col.name}`}
                  className="!w-2 !h-2 !bg-indigo-400 !border-[var(--tp-surface)] opacity-0"
                />
                <div className="flex items-center gap-1.5 min-w-0">
                  {col.isPrimaryKey ? (
                    <KeyRound className="w-3 h-3 text-amber-400 shrink-0" />
                  ) : isFk ? (
                    <Link2 className="w-3 h-3 text-indigo-400 shrink-0" />
                  ) : (
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        col.nullable ? 'bg-slate-600' : 'bg-blue-400'
                      }`}
                    />
                  )}
                  <span className={`font-mono truncate ${col.isPrimaryKey ? 'font-semibold' : ''}`}>
                    {col.name}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-[var(--tp-muted)] shrink-0">
                  {col.dataType}
                </span>
                <Handle
                  type="target"
                  position={Position.Right}
                  id={`tR:${col.name}`}
                  className="!w-2 !h-2 !bg-blue-400 !border-[var(--tp-surface)] opacity-0"
                />
                <Handle
                  type="source"
                  position={Position.Right}
                  id={`sR:${col.name}`}
                  className="!w-2 !h-2 !bg-indigo-400 !border-[var(--tp-surface)]"
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ErRelationEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  markerEnd,
}: EdgeProps<ErEdge>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const rel = data?.relation;

  return (
    <>
      <path
        id={id}
        d={edgePath}
        fill="none"
        stroke="#6366f1"
        strokeWidth={1.6}
        markerEnd={markerEnd}
      />
      {rel && (
        <EdgeLabelRenderer>
          <button
            onClick={() => data?.onSelectRelation(rel.id)}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY + (data?.labelOffsetY ?? 0)}px)`,
              zIndex: 20,
            }}
            className="nodrag nopan pointer-events-auto absolute px-2 py-0.5 rounded text-[10px] font-mono bg-[var(--tp-surface)] border border-indigo-500/60 text-indigo-300 hover:bg-indigo-500 hover:text-white shadow-sm whitespace-nowrap"
          >
            {rel.cardinality} • {rel.sourceColumn} → {rel.targetColumn}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const NODE_TYPES = { erTable: ErTableNodeView };
const EDGE_TYPES = { erRelation: ErRelationEdgeView };

export function ErDiagramPanel({ params }: { params: WorkbenchPanelParams }) {
  const {
    connections,
    metadataByConn,
    diagrams,
    saveDiagram,
    createBlankDiagram,
    connectToProfile,
    executeSqlForConnection,
    openPanel,
  } = useWorkbenchStore();

  const diagram = useMemo(
    () => diagrams.find((d) => d.id === params.diagramId) ?? diagrams[0],
    [diagrams, params.diagramId]
  );

  const [sourceConnId, setSourceConnId] = useState(
    diagram?.connectionId || params.connectionId || connections[0]?.id || ''
  );
  const [targetEngine, setTargetEngine] = useState<EngineKind>(
    diagram?.targetEngine ?? 'embedded_mysql'
  );
  const [editingTableId, setEditingTableId] = useState<string | null>(null);
  const [editingRelId, setEditingRelId] = useState<string | null>(null);
  const [forwardSql, setForwardSql] = useState<string | null>(null);
  const [reverseModalOpen, setReverseModalOpen] = useState(false);

  const flowWrapperRef = useRef<HTMLDivElement>(null);
  const rfInstanceRef = useRef<ReactFlowInstance<Node, ErEdge> | null>(null);

  useEffect(() => {
    if (!diagram) {
      createBlankDiagram('ER Diagram 1', sourceConnId || undefined, targetEngine);
    }
  }, [diagram, createBlankDiagram, sourceConnId, targetEngine]);

  const updateDiagram = useCallback(
    (updater: (prev: ErDiagram) => ErDiagram) => {
      if (!diagram) return;
      saveDiagram(updater(diagram));
    },
    [diagram, saveDiagram]
  );

  const handleEditTable = useCallback((id: string) => setEditingTableId(id), []);
  const handleRemoveTable = useCallback(
    (id: string) => {
      updateDiagram((prev) => ({
        ...prev,
        tables: prev.tables.filter((t) => t.id !== id),
        relations: prev.relations.filter(
          (r) => r.sourceTableId !== id && r.targetTableId !== id
        ),
      }));
    },
    [updateDiagram]
  );

  const flowNodes = useMemo<Node[]>(() => {
    if (!diagram) return [];
    const fkLookup = new Map<string, Set<string>>();
    for (const r of diagram.relations) {
      const set = fkLookup.get(r.sourceTableId) ?? new Set<string>();
      set.add(r.sourceColumn);
      fkLookup.set(r.sourceTableId, set);
    }
    return diagram.tables.map((tbl) => ({
      id: tbl.id,
      type: 'erTable',
      position: tbl.position,
      data: {
        table: tbl,
        displayMode: diagram.displayMode,
        fkColumns: fkLookup.get(tbl.id) ?? new Set<string>(),
        onEditTable: handleEditTable,
        onRemoveTable: handleRemoveTable,
      },
    }));
  }, [diagram, handleEditTable, handleRemoveTable]);

  const flowEdges = useMemo<ErEdge[]>(() => {
    if (!diagram) return [];
    const posById = new Map(diagram.tables.map((t) => [t.id, t.position]));
    return diagram.relations.map((rel, idx) => {
      const srcPos = posById.get(rel.sourceTableId);
      const tgtPos = posById.get(rel.targetTableId);
      const srcIsRightOfTgt = srcPos && tgtPos ? srcPos.x >= tgtPos.x : true;
      const isCompact = diagram.displayMode === 'compact';
      const srcColKey = isCompact ? '__table__' : rel.sourceColumn;
      const tgtColKey = isCompact ? '__table__' : rel.targetColumn;
      return {
        id: rel.id,
        type: 'erRelation',
        source: rel.sourceTableId,
        target: rel.targetTableId,
        sourceHandle: `${srcIsRightOfTgt ? 'sL' : 'sR'}:${srcColKey}`,
        targetHandle: `${srcIsRightOfTgt ? 'tR' : 'tL'}:${tgtColKey}`,
        markerEnd: { type: MarkerType.ArrowClosed, color: '#6366f1' },
        data: {
          relation: rel,
          labelOffsetY: idx % 2 === 0 ? -12 : 12,
          onSelectRelation: (id) => setEditingRelId(id),
        },
      };
    });
  }, [diagram]);

  const [nodes, setNodes, onNodesChange] = useNodesState(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(flowEdges);

  useEffect(() => {
    setNodes(flowNodes);
  }, [flowNodes, setNodes]);

  useEffect(() => {
    setEdges(flowEdges);
  }, [flowEdges, setEdges]);

  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      updateDiagram((prev) => ({
        ...prev,
        tables: prev.tables.map((t) =>
          t.id === node.id ? { ...t, position: node.position } : t
        ),
      }));
    },
    [updateDiagram]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!diagram || !connection.source || !connection.target) return;
      const srcTbl = diagram.tables.find((t) => t.id === connection.source);
      const tgtTbl = diagram.tables.find((t) => t.id === connection.target);
      if (!srcTbl || !tgtTbl) return;

      const srcCol =
        connection.sourceHandle?.replace(/^(sL|sR|s):/, '') ||
        srcTbl.columns[0]?.name ||
        'id';
      const tgtCol =
        connection.targetHandle?.replace(/^(tL|tR|t):/, '') ||
        tgtTbl.columns.find((c) => c.isPrimaryKey)?.name ||
        tgtTbl.columns[0]?.name ||
        'id';

      const newRel: DiagramRelationEdgeData = {
        id: `rel_${Date.now().toString(36)}`,
        name: `fk_${srcTbl.tableName}_${srcCol}`,
        sourceTableId: srcTbl.id,
        sourceColumn: srcCol,
        targetTableId: tgtTbl.id,
        targetColumn: tgtCol,
        cardinality: '1:N',
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      };
      updateDiagram((prev) => ({
        ...prev,
        relations: [...prev.relations, newRel],
      }));
    },
    [diagram, updateDiagram]
  );

  const handleAutoLayout = () => {
    if (!diagram) return;
    const inDegree = new Map<string, number>();
    const children = new Map<string, string[]>();
    for (const t of diagram.tables) {
      inDegree.set(t.id, 0);
      children.set(t.id, []);
    }
    for (const r of diagram.relations) {
      if (r.sourceTableId !== r.targetTableId) {
        inDegree.set(r.sourceTableId, (inDegree.get(r.sourceTableId) ?? 0) + 1);
        children.get(r.targetTableId)?.push(r.sourceTableId);
      }
    }

    const level = new Map<string, number>();
    const queue = diagram.tables
      .filter((t) => (inDegree.get(t.id) ?? 0) === 0)
      .map((t) => t.id);
    for (const id of queue) level.set(id, 0);

    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const curLvl = level.get(cur) ?? 0;
      for (const nxt of children.get(cur) ?? []) {
        level.set(nxt, Math.max(level.get(nxt) ?? 0, curLvl + 1));
        if (!queue.includes(nxt)) queue.push(nxt);
      }
    }

    const byLevel = new Map<number, DiagramTableNodeData[]>();
    for (const t of diagram.tables) {
      const l = level.get(t.id) ?? 0;
      const arr = byLevel.get(l) ?? [];
      arr.push(t);
      byLevel.set(l, arr);
    }

    const positioned = diagram.tables.map((t) => {
      const l = level.get(t.id) ?? 0;
      const colList = byLevel.get(l) ?? [];
      const rowIdx = colList.findIndex((x) => x.id === t.id);
      return {
        ...t,
        position: { x: 60 + l * 430, y: 60 + rowIdx * 340 },
      };
    });

    updateDiagram((prev) => ({ ...prev, tables: positioned }));
    setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.22 }), 60);
  };

  const handleReverseEngineer = async (connId: string) => {
    let meta = metadataByConn[connId];
    if (!meta) {
      meta = await connectToProfile(connId);
    }
    const conn = connections.find((c) => c.id === connId);
    const importedTables: DiagramTableNodeData[] = [];
    const importedRels: DiagramRelationEdgeData[] = [];

    let idx = 0;
    for (const s of meta.schemas) {
      for (const tbl of s.tables) {
        const tableId = `${s.name}.${tbl.name}`;
        importedTables.push({
          id: tableId,
          schema: s.name,
          tableName: tbl.name,
          color: conn?.color || '#3b82f6',
          columns: tbl.columns,
          position: { x: 60 + (idx % 3) * 380, y: 60 + Math.floor(idx / 3) * 320 },
        });
        idx++;

        tbl.foreignKeys.forEach((fk, fi) => {
          importedRels.push({
            id: `${tableId}.${fk.name}.${fi}`,
            name: fk.name,
            sourceTableId: tableId,
            sourceColumn: fk.columnName,
            targetTableId: `${fk.referencedSchema || s.name}.${fk.referencedTable}`,
            targetColumn: fk.referencedColumn,
            cardinality: '1:N',
            onDelete: fk.onDelete || 'NO ACTION',
            onUpdate: fk.onUpdate || 'NO ACTION',
          });
        });
      }
    }

    updateDiagram((prev) => ({
      ...prev,
      connectionId: connId,
      targetEngine: conn?.engine ?? prev.targetEngine,
      tables: importedTables,
      relations: importedRels,
    }));
    setReverseModalOpen(false);
    setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.2 }), 80);
  };

  const handleAddBlankTable = () => {
    const newId = `tbl_${Date.now().toString(36)}`;
    const newTbl: DiagramTableNodeData = {
      id: newId,
      schema: 'public',
      tableName: `table_${(diagram?.tables.length ?? 0) + 1}`,
      color: '#3b82f6',
      columns: [
        {
          name: 'id',
          dataType: 'INT',
          nullable: false,
          isPrimaryKey: true,
          isUnique: true,
          isAutoIncrement: true,
          ordinalPosition: 1,
        },
        {
          name: 'name',
          dataType: 'VARCHAR(120)',
          nullable: false,
          isPrimaryKey: false,
          isUnique: false,
          isAutoIncrement: false,
          ordinalPosition: 2,
        },
      ],
      position: { x: 120 + (diagram?.tables.length ?? 0) * 40, y: 100 },
    };
    updateDiagram((prev) => ({ ...prev, tables: [...prev.tables, newTbl] }));
    setEditingTableId(newId);
  };

  const handleExportPng = async () => {
    if (!flowWrapperRef.current) return;
    const dataUrl = await toPng(flowWrapperRef.current, {
      backgroundColor: '#181a1f',
      pixelRatio: 2,
    });
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${diagram?.name || 'er-diagram'}.png`;
    a.click();
  };

  if (!diagram) return null;

  const editingTable = diagram.tables.find((t) => t.id === editingTableId);
  const editingRel = diagram.relations.find((r) => r.id === editingRelId);

  return (
    <div className="h-full flex flex-col bg-[var(--tp-bg)] text-[var(--tp-text)]">
      {/* Toolbar */}
      <div className="px-3 py-1.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          <input
            value={diagram.name}
            onChange={(e) => updateDiagram((p) => ({ ...p, name: e.target.value }))}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-semibold text-xs w-40"
          />

          <button
            onClick={() => setReverseModalOpen(true)}
            className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Import DB
          </button>

          <button
            onClick={handleAddBlankTable}
            className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Table
          </button>

          <button
            onClick={handleAutoLayout}
            className="px-2.5 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)] inline-flex items-center gap-1"
          >
            <LayoutGrid className="w-3.5 h-3.5" /> Auto-Layout
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={diagram.displayMode}
            onChange={(e) =>
              updateDiagram((p) => ({
                ...p,
                displayMode: e.target.value as ErDiagram['displayMode'],
              }))
            }
            className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
          >
            <option value="all">All Columns</option>
            <option value="keys">Keys Only</option>
            <option value="compact">Names Only</option>
          </select>

          <button
            onClick={() => setForwardSql(generateDiagramForwardSql(diagram, targetEngine))}
            className="px-2.5 py-1 rounded bg-blue-500 hover:bg-blue-400 text-white font-medium inline-flex items-center gap-1"
          >
            <Code2 className="w-3.5 h-3.5" /> Generate SQL
          </button>

          <button
            onClick={handleExportPng}
            title="Export PNG"
            className="p-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-bg)]"
          >
            <ImageIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas */}
      <div ref={flowWrapperRef} className="flex-1 min-h-0 relative">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={onConnect}
          onInit={(inst) => {
            rfInstanceRef.current = inst;
          }}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          fitView
          className="dark"
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#2e333d" />
          <Controls />
          <MiniMap
            nodeColor="#3b82f6"
            maskColor="rgba(24, 26, 31, 0.75)"
            style={{ width: 132, height: 82, backgroundColor: '#1e2127', border: '1px solid #2e333d' }}
          />
        </ReactFlow>

        {diagram.tables.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="pointer-events-auto p-5 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] text-center space-y-3 max-w-sm shadow-xl">
              <Database className="w-6 h-6 text-blue-400 mx-auto" />
              <div className="text-xs font-semibold">Empty ER Diagram</div>
              <p className="text-[11px] text-[var(--tp-muted)]">
                Import tables from an active database or add a table to begin modeling.
              </p>
              <div className="flex justify-center gap-2">
                <button
                  onClick={() => setReverseModalOpen(true)}
                  className="px-3 py-1.5 rounded text-xs font-medium bg-blue-500 hover:bg-blue-400 text-white"
                >
                  Import From DB
                </button>
                <button
                  onClick={handleAddBlankTable}
                  className="px-3 py-1.5 rounded text-xs border border-[var(--tp-border)] hover:bg-[var(--tp-elevated)]"
                >
                  Add Table
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {reverseModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Import Schema From Database</h3>
              <button onClick={() => setReverseModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <select
              value={sourceConnId}
              onChange={(e) => setSourceConnId(e.target.value)}
              className="w-full px-2.5 py-2 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({getEngineCapabilities(c.engine).shortLabel})
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <button onClick={() => setReverseModalOpen(false)} className="px-3 py-1.5 text-[var(--tp-muted)]">
                Cancel
              </button>
              <button
                onClick={() => handleReverseEngineer(sourceConnId)}
                disabled={!sourceConnId}
                className="px-3.5 py-1.5 rounded bg-blue-500 hover:bg-blue-400 text-white font-medium disabled:opacity-40"
              >
                Import
              </button>
            </div>
          </div>
        </div>
      )}

      {editingTable && (
        <DiagramTableModal
          table={editingTable}
          targetEngine={targetEngine}
          onClose={() => setEditingTableId(null)}
          onSave={(updated) => {
            updateDiagram((p) => ({
              ...p,
              tables: p.tables.map((t) => (t.id === updated.id ? updated : t)),
            }));
            setEditingTableId(null);
          }}
        />
      )}

      {editingRel && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Edit Relationship</h3>
              <button onClick={() => setEditingRelId(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              value={editingRel.name}
              onChange={(e) =>
                updateDiagram((p) => ({
                  ...p,
                  relations: p.relations.map((r) =>
                    r.id === editingRel.id ? { ...r, name: e.target.value } : r
                  ),
                }))
              }
              autoCorrect="off"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              className="w-full px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={editingRel.cardinality}
                onChange={(e) =>
                  updateDiagram((p) => ({
                    ...p,
                    relations: p.relations.map((r) =>
                      r.id === editingRel.id
                        ? { ...r, cardinality: e.target.value as '1:1' | '1:N' | 'N:M' }
                        : r
                    ),
                  }))
                }
                className="px-2 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
              >
                <option value="1:1">1:1</option>
                <option value="1:N">1:N</option>
                <option value="N:M">N:M</option>
              </select>
              <select
                value={editingRel.onDelete}
                onChange={(e) =>
                  updateDiagram((p) => ({
                    ...p,
                    relations: p.relations.map((r) =>
                      r.id === editingRel.id ? { ...r, onDelete: e.target.value } : r
                    ),
                  }))
                }
                className="px-2 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
              >
                <option value="CASCADE">CASCADE</option>
                <option value="RESTRICT">RESTRICT</option>
                <option value="SET NULL">SET NULL</option>
                <option value="NO ACTION">NO ACTION</option>
              </select>
              <select
                value={editingRel.onUpdate}
                onChange={(e) =>
                  updateDiagram((p) => ({
                    ...p,
                    relations: p.relations.map((r) =>
                      r.id === editingRel.id ? { ...r, onUpdate: e.target.value } : r
                    ),
                  }))
                }
                className="px-2 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
              >
                <option value="CASCADE">CASCADE</option>
                <option value="RESTRICT">RESTRICT</option>
                <option value="NO ACTION">NO ACTION</option>
              </select>
            </div>
            <div className="flex justify-between pt-1">
              <button
                onClick={() => {
                  updateDiagram((p) => ({
                    ...p,
                    relations: p.relations.filter((r) => r.id !== editingRel.id),
                  }));
                  setEditingRelId(null);
                }}
                className="px-3 py-1 rounded bg-rose-500/15 text-rose-400"
              >
                Delete
              </button>
              <button
                onClick={() => setEditingRelId(null)}
                className="px-3.5 py-1 rounded bg-blue-500 text-white font-medium"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {forwardSql !== null && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] overflow-hidden shadow-2xl">
            <div className="px-4 py-2.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
              <div className="flex items-center gap-3">
                <span className="font-semibold">Generated SQL DDL</span>
                <select
                  value={targetEngine}
                  onChange={(e) => {
                    const nextEng = e.target.value as EngineKind;
                    setTargetEngine(nextEng);
                    setForwardSql(generateDiagramForwardSql(diagram, nextEng));
                  }}
                  className="px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)]"
                >
                  <option value="embedded_mysql">MySQL</option>
                  <option value="embedded_postgres">PostgreSQL</option>
                  <option value="embedded_sqlite">SQLite</option>
                  <option value="mssql">SQL Server</option>
                  <option value="embedded_duckdb">DuckDB</option>
                </select>
              </div>
              <button onClick={() => setForwardSql(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4">
              <textarea
                value={forwardSql}
                onChange={(e) => setForwardSql(e.target.value)}
                rows={14}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                className="w-full p-3 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono text-xs"
              />
            </div>
            <div className="px-4 py-2.5 border-t border-[var(--tp-border)] flex justify-between items-center text-xs">
              <button
                onClick={() => {
                  const blob = new Blob([forwardSql], { type: 'text/sql' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${diagram.name}.sql`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="px-3 py-1 rounded border border-[var(--tp-border)] inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Export .sql
              </button>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    openPanel({
                      kind: 'query',
                      title: `DDL — ${diagram.name}`,
                      connectionId: sourceConnId,
                      initialSql: forwardSql,
                    });
                    setForwardSql(null);
                  }}
                  className="px-3 py-1 rounded border border-[var(--tp-border)]"
                >
                  Open in SQL Tab
                </button>
                <button
                  onClick={async () => {
                    if (!sourceConnId) return;
                    await executeSqlForConnection(
                      sourceConnId,
                      forwardSql,
                      `Execute DDL ${diagram.name}`
                    );
                    setForwardSql(null);
                  }}
                  disabled={!sourceConnId}
                  className="px-3.5 py-1 rounded bg-blue-500 hover:bg-blue-400 text-white font-medium disabled:opacity-40"
                >
                  Execute on DB
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DiagramTableModal({
  table,
  targetEngine,
  onClose,
  onSave,
}: {
  table: DiagramTableNodeData;
  targetEngine: EngineKind;
  onClose: () => void;
  onSave: (tbl: DiagramTableNodeData) => void;
}) {
  const [draft, setDraft] = useState<DiagramTableNodeData>(() => structuredClone(table));
  const types = getCommonDataTypes(targetEngine);

  const addCol = () => {
    const col: ColumnMeta = {
      name: `col_${draft.columns.length + 1}`,
      dataType: types[0] || 'TEXT',
      nullable: true,
      isPrimaryKey: false,
      isUnique: false,
      isAutoIncrement: false,
      ordinalPosition: draft.columns.length + 1,
    };
    setDraft((p) => ({ ...p, columns: [...p.columns, col] }));
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-lg border border-[var(--tp-border)] bg-[var(--tp-surface)] overflow-hidden shadow-2xl text-xs">
        <div className="px-4 py-2.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between">
          <span className="font-semibold">Edit Table</span>
          <button onClick={onClose}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3 max-h-[70vh] overflow-y-auto">
          <div className="grid grid-cols-2 gap-3">
            <input
              value={draft.schema}
              onChange={(e) => setDraft((p) => ({ ...p, schema: e.target.value }))}
              placeholder="Schema"
              autoCorrect="off"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
            />
            <input
              value={draft.tableName}
              onChange={(e) => setDraft((p) => ({ ...p, tableName: e.target.value }))}
              placeholder="Table Name"
              autoCorrect="off"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              className="px-2.5 py-1.5 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
            />
          </div>

          <div className="flex justify-between items-center">
            <span className="font-semibold">Columns</span>
            <button
              onClick={addCol}
              className="px-2 py-1 rounded border border-[var(--tp-border)] inline-flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Add Column
            </button>
          </div>

          <div className="space-y-1.5">
            {draft.columns.map((c, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  value={c.name}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      columns: p.columns.map((x, j) =>
                        j === idx ? { ...x, name: e.target.value } : x
                      ),
                    }))
                  }
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  className="col-span-4 px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
                />
                <input
                  value={c.dataType}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      columns: p.columns.map((x, j) =>
                        j === idx ? { ...x, dataType: e.target.value } : x
                      ),
                    }))
                  }
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  className="col-span-4 px-2 py-1 rounded border border-[var(--tp-border)] bg-[var(--tp-bg)] font-mono"
                />
                <label className="col-span-1 flex items-center gap-1 justify-center">
                  <input
                    type="checkbox"
                    checked={c.isPrimaryKey}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        columns: p.columns.map((x, j) =>
                          j === idx ? { ...x, isPrimaryKey: e.target.checked } : x
                        ),
                      }))
                    }
                  />
                  PK
                </label>
                <label className="col-span-2 flex items-center gap-1 justify-center">
                  <input
                    type="checkbox"
                    checked={!c.nullable}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        columns: p.columns.map((x, j) =>
                          j === idx ? { ...x, nullable: !e.target.checked } : x
                        ),
                      }))
                    }
                  />
                  NN
                </label>
                <button
                  onClick={() =>
                    setDraft((p) => ({
                      ...p,
                      columns: p.columns.filter((_, j) => j !== idx),
                    }))
                  }
                  className="col-span-1 text-rose-400 justify-self-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
        <div className="px-4 py-2.5 border-t border-[var(--tp-border)] flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1 text-[var(--tp-muted)]">
            Cancel
          </button>
          <button
            onClick={() => onSave(draft)}
            className="px-3.5 py-1 rounded bg-blue-500 text-white font-medium"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
