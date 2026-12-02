import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Focus,
  GitBranch,
  HardDrive,
  Layers,
  Maximize2,
  Network,
  Radio,
  Server,
  ShieldAlert,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { VisualizerEvent, VisualizerTechnology } from '@opspulse/shared-types';
import { cn } from '@/lib/utils';
import {
  getStatusVisualColor,
  resolveNodesForMode,
  TOPOLOGY_GRAPHS,
  type TopologyEdgeDef,
  type TopologyNodeDef,
  type VisualizerTopologySnapshot,
} from './visualizer-topology';

export interface ActivePacketSpec {
  id: string;
  event: VisualizerEvent;
  source: string;
  destination: string;
  startedAtMs: number;
  durationMs: number;
  frozenProgress?: number;
}

interface TopologyCanvasProps {
  technology: VisualizerTechnology;
  snapshot: VisualizerTopologySnapshot | null;
  activePackets: ActivePacketSpec[];
  selectedEvent: VisualizerEvent | null;
  selectedNodeId: string | null;
  selectedEdgeId?: string | null;
  focusNodeIds?: readonly string[] | null;
  isolateFocusNodes?: boolean;
  completedNodeIds?: ReadonlySet<string>;
  failedNodeIds?: ReadonlySet<string>;
  retryingNodeIds?: ReadonlySet<string>;
  showLaneHeaders?: boolean;
  nodeTrafficCounts: Record<string, { incoming: number; outgoing: number }>;
  zoom: number;
  pan: { x: number; y: number };
  onZoomChange: (nextZoom: number) => void;
  onPanChange: (nextPan: { x: number; y: number }) => void;
  onResetView: () => void;
  onFitActivePath?: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge?: (edge: TopologyEdgeDef) => void;
  onSelectPacket: (event: VisualizerEvent) => void;
}

function getNodeCenter(node: TopologyNodeDef) {
  const w = node.width ?? 186;
  const h = node.height ?? 74;
  return {
    x: node.x + w / 2,
    y: node.y + h / 2,
    width: w,
    height: h,
  };
}

function computeQuadraticCurve(
  c1: { x: number; y: number },
  c2: { x: number; y: number },
  curveOffset = 0,
) {
  const midX = (c1.x + c2.x) / 2;
  const midY = (c1.y + c2.y) / 2;
  if (!curveOffset) {
    return { cx: midX, cy: midY, labelX: midX, labelY: midY - 10 };
  }
  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const cx = midX + nx * curveOffset;
  const cy = midY + ny * curveOffset;
  // Midpoint along quadratic Bezier at t=0.5
  const labelX = 0.25 * c1.x + 0.5 * cx + 0.25 * c2.x;
  const labelY = 0.25 * c1.y + 0.5 * cy + 0.25 * c2.y - 8;
  return { cx, cy, labelX, labelY };
}

function evalBezierPoint(
  p0: { x: number; y: number },
  ctrl: { cx: number; cy: number },
  p2: { x: number; y: number },
  t: number,
) {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * ctrl.cx + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * ctrl.cy + t * t * p2.y,
  };
}

function getNodeBadgeMeta(
  node: TopologyNodeDef,
  snapshot: VisualizerTopologySnapshot | null,
): { badgeText?: string; stateColor: string } {
  if (!snapshot) return { stateColor: 'bg-slate-400' };

  if (node.id === 'u:redis' || node.id === 'redis-server') {
    return {
      badgeText: `${snapshot.redis.dbSize} keys | Hit:${snapshot.redis.cacheStats.hits} Miss:${snapshot.redis.cacheStats.misses}`,
      stateColor: snapshot.redis.status === 'available' ? 'bg-emerald-500' : 'bg-red-500',
    };
  }
  if (node.id === 'redis-keyspace') {
    return {
      badgeText: `${snapshot.redis.sampleKeys.length} active keys`,
      stateColor: snapshot.redis.status === 'available' ? 'bg-emerald-500' : 'bg-red-500',
    };
  }
  if (node.id === 'u:postgres' || node.id === 'postgres-storage' || node.id === 'pg-pool') {
    const pg = snapshot.postgres;
    if (pg) {
      return {
        badgeText: `${pg.status === 'available' ? 'UP' : 'DOWN'} | ${pg.latencyMs}ms | Pool ${pg.activeConnections}/${pg.maxConnections}`,
        stateColor: pg.status === 'available' ? 'bg-emerald-500' : 'bg-red-500',
      };
    }
  }
  if (node.id === 'u:outbox' || node.id === 'postgres-outbox') {
    return {
      badgeText: `Pending:${snapshot.outbox.pending} Published:${snapshot.outbox.published}`,
      stateColor: snapshot.outbox.failed > 0 ? 'bg-amber-500' : 'bg-emerald-500',
    };
  }
  if (node.id === 'u:rabbitmq') {
    const ready = snapshot.rabbitmq.queues
      .filter((q) => !q.isDlq)
      .reduce((s, q) => s + q.messagesReady, 0);
    return {
      badgeText: `${snapshot.rabbitmq.queues.length} queues | Ready:${ready}`,
      stateColor: snapshot.rabbitmq.status === 'available' ? 'bg-emerald-500' : 'bg-red-500',
    };
  }
  if (node.id.startsWith('queue:')) {
    const qName = node.id.replace('queue:', '');
    const q = snapshot.rabbitmq.queues.find((item) => item.name === qName);
    if (q) {
      return {
        badgeText: `Ready:${q.messagesReady} Unacked:${q.messagesUnacknowledged} C:${q.consumers}`,
        stateColor: q.consumers > 0 ? 'bg-emerald-500' : 'bg-amber-500',
      };
    }
  }
  if (node.id === 'dlq:operational') {
    const dlqCount = snapshot.rabbitmq.queues
      .filter((q) => q.isDlq)
      .reduce((s, q) => s + q.messagesTotal, 0);
    return {
      badgeText: `DLQ messages: ${dlqCount}`,
      stateColor: dlqCount > 0 ? 'bg-red-500' : 'bg-slate-400',
    };
  }
  if (node.id.startsWith('consumer:')) {
    const qName = node.id.replace('consumer:', '');
    const q = snapshot.rabbitmq.queues.find((item) => item.name === qName);
    const paused = snapshot.activeFaults.some((f) => f.experimentKey === 'rabbitmq_consumer_paused');
    return {
      badgeText: paused ? 'PAUSED (fault)' : `${q?.consumers ?? 0} consumer active`,
      stateColor: paused ? 'bg-amber-500' : (q?.consumers ?? 0) > 0 ? 'bg-emerald-500' : 'bg-slate-400',
    };
  }
  if (node.id === 'u:kafka' || node.id === 'kafka-broker') {
    const totalLag = snapshot.kafka.topics.reduce(
      (sum, t) => sum + t.partitions.reduce((s, p) => s + p.lag, 0),
      0,
    );
    return {
      badgeText: `Lag: ${totalLag}`,
      stateColor: snapshot.kafka.status === 'available' ? 'bg-emerald-500' : 'bg-red-500',
    };
  }
  if (node.id.startsWith('partition:')) {
    const [, topic, partText] = node.id.split(':');
    const pNum = Number(partText);
    const part = snapshot.kafka.topics
      .find((t) => t.name === topic)
      ?.partitions.find((p) => p.partition === pNum);
    if (part) {
      return {
        badgeText: `Off:${part.high} Cmt:${part.committedOffset} Lag:${part.lag}`,
        stateColor: part.lag > 0 ? 'bg-amber-500' : 'bg-emerald-500',
      };
    }
  }
  if (node.id === 'kafka-consumer-group' || node.id === 'kafka-consumer-0') {
    const paused = snapshot.activeFaults.some((f) => f.experimentKey === 'kafka_consumer_paused');
    return {
      badgeText: paused ? 'PAUSED (fault)' : `${snapshot.kafka.groupState} (${snapshot.kafka.members.length} member)`,
      stateColor: paused ? 'bg-amber-500' : 'bg-emerald-500',
    };
  }
  if (node.id.startsWith('bullmq-queue:')) {
    const qName = node.id.replace('bullmq-queue:', '');
    const q = snapshot.bullmq.queues.find((item) => item.name === qName);
    if (q) {
      return {
        badgeText: q.isPaused ? 'PAUSED' : `W:${q.counts.waiting} A:${q.counts.active} D:${q.counts.delayed}`,
        stateColor: q.isPaused ? 'bg-amber-500' : 'bg-emerald-500',
      };
    }
  }
  if (node.id.startsWith('bullmq-state:')) {
    const stateName = node.id.replace('bullmq-state:', '') as
      | 'waiting'
      | 'active'
      | 'delayed'
      | 'completed'
      | 'failed'
      | 'retry';
    if (stateName !== 'retry') {
      const sum = snapshot.bullmq.queues.reduce(
        (acc, q) => acc + (q.counts[stateName] ?? 0),
        0,
      );
      return {
        badgeText: `${sum} jobs`,
        stateColor:
          stateName === 'failed' && sum > 0
            ? 'bg-red-500'
            : stateName === 'active' && sum > 0
              ? 'bg-indigo-500'
              : 'bg-emerald-500',
      };
    }
  }
  if (node.id === 'u:bullmq' || node.id === 'bullmq-worker') {
    const anyPaused = snapshot.bullmq.queues.some((q) => q.isPaused);
    return {
      badgeText: anyPaused ? 'PAUSED' : `Concurrency ${snapshot.bullmq.workerConcurrency}`,
      stateColor: anyPaused ? 'bg-amber-500' : 'bg-emerald-500',
    };
  }

  return { stateColor: 'bg-emerald-500' };
}

function NodeKindIcon({ kind }: { kind: TopologyNodeDef['kind'] }) {
  switch (kind) {
    case 'client':
      return <Network className="h-4 w-4 text-sky-600" />;
    case 'service':
      return <Server className="h-4 w-4 text-indigo-600" />;
    case 'cache':
      return <HardDrive className="h-4 w-4 text-rose-600" />;
    case 'database':
      return <Database className="h-4 w-4 text-emerald-600" />;
    case 'exchange':
      return <GitBranch className="h-4 w-4 text-amber-600" />;
    case 'queue':
      return <Layers className="h-4 w-4 text-violet-600" />;
    case 'dlq':
      return <ShieldAlert className="h-4 w-4 text-red-600" />;
    case 'consumer':
    case 'worker':
      return <Cpu className="h-4 w-4 text-cyan-600" />;
    case 'broker':
      return <Radio className="h-4 w-4 text-orange-600" />;
    default:
      return <Activity className="h-4 w-4 text-indigo-600" />;
  }
}

export function TopologyCanvas({
  technology,
  snapshot,
  activePackets,
  selectedEvent,
  selectedNodeId,
  selectedEdgeId = null,
  focusNodeIds = null,
  isolateFocusNodes = false,
  completedNodeIds,
  failedNodeIds,
  retryingNodeIds,
  showLaneHeaders = true,
  nodeTrafficCounts,
  zoom,
  pan,
  onZoomChange,
  onPanChange,
  onResetView,
  onFitActivePath,
  onSelectNode,
  onSelectEdge,
  onSelectPacket,
}: TopologyCanvasProps) {
  const graph = TOPOLOGY_GRAPHS[technology];
  const draggingRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [frameNow, setFrameNow] = useState<number>(() => performance.now());

  const hasLiveAnimation = useMemo(
    () => activePackets.some((p) => p.frozenProgress === undefined),
    [activePackets],
  );

  // Single consolidated RAF clock for smooth 60fps packet traversal with zero timer leaks
  useEffect(() => {
    if (!hasLiveAnimation) return;
    let frameId = 0;
    const tick = (now: number) => {
      setFrameNow(now);
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [hasLiveAnimation]);

  const visibleNodes = useMemo(() => {
    if (!isolateFocusNodes || !focusNodeIds || focusNodeIds.length === 0) {
      return graph.nodes;
    }
    const allowed = new Set(focusNodeIds);
    const filtered = graph.nodes.filter((n) => allowed.has(n.id));
    return filtered.length > 0 ? filtered : graph.nodes;
  }, [focusNodeIds, graph.nodes, isolateFocusNodes]);

  const nodeLookup = useMemo(() => {
    const map = new Map<string, TopologyNodeDef>();
    for (const node of visibleNodes) {
      map.set(node.id, node);
    }
    return map;
  }, [visibleNodes]);

  const visibleEdges = useMemo(
    () => graph.edges.filter((e) => nodeLookup.has(e.from) && nodeLookup.has(e.to)),
    [graph.edges, nodeLookup],
  );

  const selectedEdgePair = useMemo(() => {
    if (!selectedEvent) return null;
    return resolveNodesForMode(selectedEvent, technology);
  }, [selectedEvent, technology]);

  const focusNodeSet = useMemo(
    () => (focusNodeIds && focusNodeIds.length > 0 ? new Set(focusNodeIds) : null),
    [focusNodeIds],
  );

  const activeNodeSet = useMemo(() => {
    const set = new Set<string>();
    for (const pkt of activePackets) {
      set.add(pkt.source);
      set.add(pkt.destination);
    }
    if (selectedEdgePair) {
      set.add(selectedEdgePair.source);
      set.add(selectedEdgePair.destination);
    }
    return set;
  }, [activePackets, selectedEdgePair]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-topology-interactive="true"]')) {
      return;
    }
    draggingRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - draggingRef.current.x;
    const dy = e.clientY - draggingRef.current.y;
    onPanChange({
      x: draggingRef.current.panX + dx,
      y: draggingRef.current.panY + dy,
    });
  };

  const handlePointerUp = () => {
    draggingRef.current = null;
    setIsDragging(false);
  };

  return (
    <div
      className={cn(
        'relative flex-1 overflow-hidden rounded-lg border border-slate-200 bg-slate-950 select-none',
        isDragging ? 'cursor-grabbing' : 'cursor-grab',
      )}
      style={{ minHeight: 540 }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const delta = e.deltaY > 0 ? -0.1 : 0.1;
          onZoomChange(Math.min(1.6, Math.max(0.65, Math.round((zoom + delta) * 100) / 100)));
        }
      }}
      data-testid="visualizer-canvas"
    >
      {/* Engineering Dot Grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'radial-gradient(circle, rgba(148,163,184,0.45) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      {/* Top-left Graph Title Badge */}
      <div className="pointer-events-none absolute top-3 left-3 z-20 flex items-center gap-2 rounded-md border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 backdrop-blur">
        <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
        <div>
          <p className="text-xs font-semibold text-slate-100">{graph.title}</p>
          <p className="text-[11px] text-slate-400">{graph.subtitle}</p>
        </div>
      </div>

      {/* Top-right Zoom, Pan & Active-Path Controls */}
      <div
        className="absolute top-3 right-3 z-20 flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/90 p-1 backdrop-blur"
        data-topology-interactive="true"
      >
        {onFitActivePath && (
          <button
            type="button"
            onClick={onFitActivePath}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-indigo-300 hover:bg-slate-800 hover:text-white"
            title="Fit active path to viewport"
          >
            <Focus className="h-3.5 w-3.5" />
            Fit Path
          </button>
        )}
        <button
          type="button"
          onClick={() => onZoomChange(Math.max(0.65, Math.round((zoom - 0.15) * 100) / 100))}
          className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
          title="Zoom out"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <span className="px-1.5 text-[11px] font-mono text-slate-300">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => onZoomChange(Math.min(1.6, Math.round((zoom + 0.15) * 100) / 100))}
          className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
          title="Zoom in"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onResetView}
          className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
          title="Reset canvas zoom and pan"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Bottom-left Visual Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-3 rounded-md border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-[10.5px] text-slate-300 backdrop-blur">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-indigo-500 ring-2 ring-indigo-400/50" />
          Active
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
          Completed / Hit
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
          Miss / Waiting
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-orange-500" />
          Retrying
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
          Error / DLQ
        </span>
      </div>

      {/* Interactive Pan/Zoom Stage */}
      <div
        className="absolute inset-0 flex items-center justify-center"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: 'center center',
        }}
      >
        <svg
          viewBox={`0 0 ${graph.viewBoxWidth} ${graph.viewBoxHeight}`}
          className="h-full w-full max-w-[1240px]"
          style={{ minWidth: 820, minHeight: 500 }}
        >
          <defs>
            <marker
              id="arrow-default"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
            </marker>
            <marker
              id="arrow-active"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#818cf8" />
            </marker>
          </defs>

          {/* 0. Structured Architectural Lanes */}
          {showLaneHeaders &&
            graph.lanes.map((lane) => (
              <g key={lane.label} transform={`translate(${lane.x}, 10)`}>
                <rect
                  x={0}
                  y={0}
                  width={lane.width}
                  height={graph.viewBoxHeight - 20}
                  rx={10}
                  fill="rgba(15, 23, 42, 0.45)"
                  stroke="rgba(51, 65, 85, 0.45)"
                  strokeDasharray="4 4"
                />
                <text
                  x={lane.width / 2}
                  y={16}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize="10"
                  fontWeight="700"
                  letterSpacing="0.08em"
                >
                  {lane.label}
                </text>
              </g>
            ))}

          {/* 1. Directional & Curved Edges */}
          {visibleEdges.map((edge) => {
            const fromNode = nodeLookup.get(edge.from);
            const toNode = nodeLookup.get(edge.to);
            if (!fromNode || !toNode) return null;
            const c1 = getNodeCenter(fromNode);
            const c2 = getNodeCenter(toNode);
            const curve = computeQuadraticCurve(c1, c2, edge.curveOffset ?? 0);
            const pathD = edge.curveOffset
              ? `M ${c1.x} ${c1.y} Q ${curve.cx} ${curve.cy} ${c2.x} ${c2.y}`
              : `M ${c1.x} ${c1.y} L ${c2.x} ${c2.y}`;

            const isEdgeActive =
              activePackets.some(
                (p) =>
                  (p.source === edge.from && p.destination === edge.to) ||
                  (edge.bidirectional && p.source === edge.to && p.destination === edge.from),
              ) ||
              Boolean(
                selectedEdgePair &&
                  ((selectedEdgePair.source === edge.from &&
                    selectedEdgePair.destination === edge.to) ||
                    (edge.bidirectional &&
                      selectedEdgePair.source === edge.to &&
                      selectedEdgePair.destination === edge.from)),
              );
            const isSelectedEdge = selectedEdgeId === edge.id;
            const isHovered = hoveredEdgeId === edge.id;
            const isSubdued =
              focusNodeSet !== null &&
              (!focusNodeSet.has(edge.from) || !focusNodeSet.has(edge.to)) &&
              !isEdgeActive;

            return (
              <g
                key={edge.id}
                opacity={isSubdued ? 0.22 : 1}
                className="cursor-pointer"
                data-topology-interactive="true"
                onClick={() => onSelectEdge?.(edge)}
                onMouseEnter={() => setHoveredEdgeId(edge.id)}
                onMouseLeave={() => setHoveredEdgeId(null)}
              >
                {/* Invisible wider hit target for reliable edge clicking/hovering */}
                <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} />
                <path
                  d={pathD}
                  fill="none"
                  stroke={
                    isSelectedEdge
                      ? '#38bdf8'
                      : isEdgeActive || isHovered
                        ? '#818cf8'
                        : '#475569'
                  }
                  strokeWidth={isSelectedEdge || isEdgeActive || isHovered ? 3 : 1.8}
                  strokeDasharray={edge.dashed ? '6 5' : undefined}
                  markerEnd={
                    isEdgeActive || isSelectedEdge || isHovered
                      ? 'url(#arrow-active)'
                      : 'url(#arrow-default)'
                  }
                />
                {edge.label && (
                  <g transform={`translate(${curve.labelX}, ${curve.labelY})`}>
                    <rect
                      x={-(edge.label.length * 3.2 + 8)}
                      y={-10}
                      width={edge.label.length * 6.4 + 16}
                      height={17}
                      rx={4}
                      fill="#020617"
                      stroke={isEdgeActive || isSelectedEdge ? '#6366f1' : '#334155'}
                      strokeWidth={1}
                    />
                    <text
                      textAnchor="middle"
                      y={2}
                      fill={isEdgeActive || isSelectedEdge ? '#c7d2fe' : '#cbd5e1'}
                      fontSize="10"
                      fontFamily="ui-monospace, monospace"
                    >
                      {edge.label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* 2. Infrastructure Component Nodes */}
          {visibleNodes.map((node) => {
            const w = node.width ?? 186;
            const h = node.height ?? 74;
            const isSelected = selectedNodeId === node.id;
            const isActive = activeNodeSet.has(node.id);
            const isFailed = failedNodeIds?.has(node.id) ?? false;
            const isRetrying = retryingNodeIds?.has(node.id) ?? false;
            const isCompleted = !isActive && !isFailed && (completedNodeIds?.has(node.id) ?? false);
            const isDimmed =
              focusNodeSet !== null &&
              !focusNodeSet.has(node.id) &&
              !isSelected &&
              !isActive &&
              !isCompleted;

            const counts = nodeTrafficCounts[node.id] ?? { incoming: 0, outgoing: 0 };
            const { badgeText, stateColor } = getNodeBadgeMeta(node, snapshot);

            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                onClick={() => onSelectNode(node.id)}
                opacity={isDimmed ? 0.3 : 1}
                className="cursor-pointer transition-opacity duration-200"
                data-topology-interactive="true"
                data-testid={`topology-node-${node.id}`}
              >
                {(isActive || isSelected || isFailed || isCompleted) && (
                  <rect
                    x={-4}
                    y={-4}
                    width={w + 8}
                    height={h + 8}
                    rx={12}
                    fill="none"
                    stroke={
                      isFailed
                        ? '#ef4444'
                        : isRetrying
                          ? '#f97316'
                          : isSelected
                            ? '#38bdf8'
                            : isActive
                              ? '#818cf8'
                              : '#10b981'
                    }
                    strokeWidth={isActive || isFailed ? 2.5 : 1.75}
                    opacity={0.85}
                  />
                )}
                <foreignObject x={0} y={0} width={w} height={h}>
                  <div
                    className={cn(
                      'flex h-full w-full flex-col justify-between rounded-lg border px-3 py-2 text-left shadow-xl transition-colors',
                      isSelected
                        ? 'border-sky-400 bg-slate-900 text-white'
                        : isFailed
                          ? 'border-red-500 bg-red-950/60 text-red-50'
                          : isActive
                            ? 'border-indigo-400 bg-slate-900 text-white'
                            : isCompleted
                              ? 'border-emerald-500/80 bg-slate-900/95 text-slate-100'
                              : 'border-slate-700/90 bg-slate-900/95 text-slate-100 hover:border-slate-500',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-100">
                          <NodeKindIcon kind={node.kind} />
                        </span>
                        <span className="truncate text-xs font-semibold leading-tight">
                          {node.label}
                        </span>
                      </div>
                      {isCompleted ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', stateColor)} />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1.5 text-[10px]">
                      <span className="truncate text-slate-300">
                        {badgeText ?? node.sublabel}
                      </span>
                      {(counts.incoming > 0 || counts.outgoing > 0) && (
                        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9.5px] text-indigo-300">
                          {counts.incoming}↓/{counts.outgoing}↑
                        </span>
                      )}
                    </div>
                  </div>
                </foreignObject>
              </g>
            );
          })}

          {/* 3. Traveling Packet / Message / Job Tokens along Exact Edge Curve */}
          {activePackets.map((packet) => {
            const srcNode = nodeLookup.get(packet.source);
            const dstNode = nodeLookup.get(packet.destination);
            if (!srcNode || !dstNode) return null;
            const c1 = getNodeCenter(srcNode);
            const c2 = getNodeCenter(dstNode);

            const matchingEdge = visibleEdges.find(
              (e) =>
                (e.from === packet.source && e.to === packet.destination) ||
                (e.bidirectional && e.from === packet.destination && e.to === packet.source),
            );
            const rawCurve = matchingEdge?.curveOffset ?? 0;
            const effectiveOffset =
              matchingEdge && matchingEdge.from === packet.destination ? -rawCurve : rawCurve;
            const ctrl = computeQuadraticCurve(c1, c2, effectiveOffset);

            const rawT =
              packet.frozenProgress !== undefined
                ? packet.frozenProgress
                : Math.min(1, Math.max(0, (frameNow - packet.startedAtMs) / packet.durationMs));
            const pos = evalBezierPoint(c1, ctrl, c2, rawT);

            const visual = getStatusVisualColor(packet.event.status);
            const isSelectedPkt = selectedEvent?.eventId === packet.event.eventId;

            return (
              <g
                key={packet.id}
                transform={`translate(${pos.x}, ${pos.y})`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPacket(packet.event);
                }}
                className="cursor-pointer"
                data-topology-interactive="true"
                data-testid={`packet-token-${packet.event.eventType}`}
              >
                <circle r={isSelectedPkt ? 18 : 14} fill={visual.stroke} opacity={0.25} />
                <rect
                  x={-12}
                  y={-9}
                  width={24}
                  height={18}
                  rx={4}
                  fill={visual.fill}
                  stroke={visual.stroke}
                  strokeWidth={isSelectedPkt ? 2.5 : 1.75}
                />
                <path
                  d="M -10 -7 L 0 2 L 10 -7"
                  fill="none"
                  stroke={visual.stroke}
                  strokeWidth={1.4}
                />
                {packet.event.label && (
                  <g transform="translate(0, -18)">
                    <rect
                      x={-Math.min(108, packet.event.label.length * 3.2 + 10)}
                      y={-13}
                      width={Math.min(216, packet.event.label.length * 6.4 + 20)}
                      height={15}
                      rx={4}
                      fill="#020617"
                      stroke={visual.stroke}
                      strokeWidth={1}
                    />
                    <text
                      textAnchor="middle"
                      y={-2}
                      fill="#f8fafc"
                      fontSize="9.5"
                      fontFamily="ui-monospace, monospace"
                    >
                      {packet.event.label.slice(0, 34)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
