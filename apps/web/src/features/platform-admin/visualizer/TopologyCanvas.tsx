import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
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
  type TopologyNodeDef,
  type VisualizerTopologySnapshot,
} from './visualizer-topology';

export interface ActivePacketAnimation {
  id: string;
  event: VisualizerEvent;
  source: string;
  destination: string;
  progress: number; // 0..1
}

interface TopologyCanvasProps {
  technology: VisualizerTechnology;
  snapshot: VisualizerTopologySnapshot | null;
  activePackets: ActivePacketAnimation[];
  selectedEvent: VisualizerEvent | null;
  selectedNodeId: string | null;
  nodeTrafficCounts: Record<string, { incoming: number; outgoing: number }>;
  zoom: number;
  pan: { x: number; y: number };
  onZoomChange: (nextZoom: number) => void;
  onPanChange: (nextPan: { x: number; y: number }) => void;
  onResetView: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectPacket: (event: VisualizerEvent) => void;
}

function getNodeCenter(node: TopologyNodeDef) {
  const w = node.width ?? 170;
  const h = node.height ?? 62;
  return {
    x: node.x + w / 2,
    y: node.y + h / 2,
    width: w,
    height: h,
  };
}

function getNodeBadgeMeta(
  node: TopologyNodeDef,
  snapshot: VisualizerTopologySnapshot | null,
): { badgeText?: string; stateColor: string } {
  if (!snapshot) return { stateColor: 'bg-slate-300' };

  if (node.id === 'u:redis' || node.id === 'redis-server') {
    return {
      badgeText: `${snapshot.redis.dbSize} keys | H:${snapshot.redis.cacheStats.hits} M:${snapshot.redis.cacheStats.misses}`,
      stateColor: snapshot.redis.status === 'available' ? 'bg-emerald-500' : 'bg-red-500',
    };
  }
  if (node.id === 'redis-keyspace') {
    return {
      badgeText: `${snapshot.redis.sampleKeys.length} cached`,
      stateColor: snapshot.redis.status === 'available' ? 'bg-emerald-500' : 'bg-red-500',
    };
  }
  if (node.id === 'u:postgres' || node.id === 'u:outbox') {
    return {
      badgeText: `Pending:${snapshot.outbox.pending} Pub:${snapshot.outbox.published}`,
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
        badgeText: `R:${q.messagesReady} U:${q.messagesUnacknowledged} C:${q.consumers}`,
        stateColor: q.consumers > 0 ? 'bg-emerald-500' : 'bg-amber-500',
      };
    }
  }
  if (node.id === 'dlq:operational') {
    const dlqCount = snapshot.rabbitmq.queues
      .filter((q) => q.isDlq)
      .reduce((s, q) => s + q.messagesTotal, 0);
    return {
      badgeText: `DLQ msgs: ${dlqCount}`,
      stateColor: dlqCount > 0 ? 'bg-red-500' : 'bg-slate-400',
    };
  }
  if (node.id.startsWith('consumer:')) {
    const qName = node.id.replace('consumer:', '');
    const q = snapshot.rabbitmq.queues.find((item) => item.name === qName);
    const paused = snapshot.activeFaults.some((f) => f.experimentKey === 'rabbitmq_consumer_paused');
    return {
      badgeText: paused ? 'PAUSED' : `${q?.consumers ?? 0} active`,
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
      badgeText: paused ? 'PAUSED' : `${snapshot.kafka.groupState} (${snapshot.kafka.members.length})`,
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
      return <Network className="h-3.5 w-3.5 text-sky-600" />;
    case 'service':
      return <Server className="h-3.5 w-3.5 text-indigo-600" />;
    case 'cache':
      return <HardDrive className="h-3.5 w-3.5 text-rose-600" />;
    case 'database':
      return <Database className="h-3.5 w-3.5 text-emerald-600" />;
    case 'exchange':
      return <GitBranch className="h-3.5 w-3.5 text-amber-600" />;
    case 'queue':
      return <Layers className="h-3.5 w-3.5 text-violet-600" />;
    case 'dlq':
      return <ShieldAlert className="h-3.5 w-3.5 text-red-600" />;
    case 'consumer':
    case 'worker':
      return <Cpu className="h-3.5 w-3.5 text-cyan-600" />;
    case 'broker':
      return <Radio className="h-3.5 w-3.5 text-orange-600" />;
    default:
      return <Activity className="h-3.5 w-3.5 text-indigo-600" />;
  }
}

export function TopologyCanvas({
  technology,
  snapshot,
  activePackets,
  selectedEvent,
  selectedNodeId,
  nodeTrafficCounts,
  zoom,
  pan,
  onZoomChange,
  onPanChange,
  onResetView,
  onSelectNode,
  onSelectPacket,
}: TopologyCanvasProps) {
  const graph = TOPOLOGY_GRAPHS[technology];
  const draggingRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const nodeLookup = useMemo(() => {
    const map = new Map<string, TopologyNodeDef>();
    for (const node of graph.nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [graph.nodes]);

  const highlightedNodes = useMemo(() => {
    const set = new Set<string>();
    if (selectedNodeId) set.add(selectedNodeId);
    for (const pkt of activePackets) {
      set.add(pkt.source);
      set.add(pkt.destination);
    }
    if (selectedEvent) {
      const resolved = resolveNodesForMode(selectedEvent, technology);
      if (resolved) {
        set.add(resolved.source);
        set.add(resolved.destination);
      }
    }
    return set;
  }, [activePackets, selectedEvent, selectedNodeId, technology]);

  const selectedEdgePair = useMemo(() => {
    if (!selectedEvent) return null;
    return resolveNodesForMode(selectedEvent, technology);
  }, [selectedEvent, technology]);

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
        'relative flex-1 overflow-hidden rounded-lg border border-slate-200 bg-slate-950/95 select-none',
        isDragging ? 'cursor-grabbing' : 'cursor-grab',
      )}
      style={{ minHeight: 500 }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const delta = e.deltaY > 0 ? -0.1 : 0.1;
          onZoomChange(Math.min(1.6, Math.max(0.55, Math.round((zoom + delta) * 100) / 100)));
        }
      }}
      data-testid="visualizer-canvas"
    >
      {/* Subtle Packet Tracer engineering grid background */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'radial-gradient(circle, rgba(148,163,184,0.45) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      {/* Canvas header overlay */}
      <div className="pointer-events-none absolute top-3 left-3 z-20 flex items-center gap-2 rounded-md border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 backdrop-blur">
        <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
        <div>
          <p className="text-xs font-semibold text-slate-100">{graph.title}</p>
          <p className="text-[11px] text-slate-400">{graph.subtitle}</p>
        </div>
      </div>

      {/* Zoom / Pan controls */}
      <div
        className="absolute top-3 right-3 z-20 flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/90 p-1 backdrop-blur"
        data-topology-interactive="true"
      >
        <button
          type="button"
          onClick={() => onZoomChange(Math.max(0.55, Math.round((zoom - 0.15) * 100) / 100))}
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
          className="h-full w-full max-w-[1180px]"
          style={{ minWidth: 900, minHeight: 500 }}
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
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#6366f1" />
            </marker>
          </defs>

          {/* 1. Directional Edges */}
          {graph.edges.map((edge) => {
            const fromNode = nodeLookup.get(edge.from);
            const toNode = nodeLookup.get(edge.to);
            if (!fromNode || !toNode) return null;
            const c1 = getNodeCenter(fromNode);
            const c2 = getNodeCenter(toNode);
            const midX = (c1.x + c2.x) / 2;
            const midY = (c1.y + c2.y) / 2;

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

            return (
              <g key={edge.id}>
                <line
                  x1={c1.x}
                  y1={c1.y}
                  x2={c2.x}
                  y2={c2.y}
                  stroke={isEdgeActive ? '#818cf8' : '#334155'}
                  strokeWidth={isEdgeActive ? 2.8 : 1.75}
                  strokeDasharray={edge.dashed ? '6 5' : undefined}
                  markerEnd={isEdgeActive ? 'url(#arrow-active)' : 'url(#arrow-default)'}
                />
                {edge.label && (
                  <g transform={`translate(${midX}, ${midY - 8})`}>
                    <rect
                      x={-(edge.label.length * 3.1 + 6)}
                      y={-9}
                      width={edge.label.length * 6.2 + 12}
                      height={16}
                      rx={4}
                      fill="#0f172a"
                      stroke={isEdgeActive ? '#6366f1' : '#1e293b'}
                      strokeWidth={1}
                    />
                    <text
                      textAnchor="middle"
                      y={2}
                      fill={isEdgeActive ? '#c7d2fe' : '#94a3b8'}
                      fontSize="9.5"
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
          {graph.nodes.map((node) => {
            const w = node.width ?? 170;
            const h = node.height ?? 64;
            const isSelected = selectedNodeId === node.id;
            const isActive = highlightedNodes.has(node.id);
            const counts = nodeTrafficCounts[node.id] ?? { incoming: 0, outgoing: 0 };
            const { badgeText, stateColor } = getNodeBadgeMeta(node, snapshot);

            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                onClick={() => onSelectNode(node.id)}
                className="cursor-pointer"
                data-topology-interactive="true"
                data-testid={`topology-node-${node.id}`}
              >
                {isActive && (
                  <rect
                    x={-4}
                    y={-4}
                    width={w + 8}
                    height={h + 8}
                    rx={12}
                    fill="none"
                    stroke={isSelected ? '#38bdf8' : '#6366f1'}
                    strokeWidth={2}
                    opacity={0.75}
                  />
                )}
                <foreignObject x={0} y={0} width={w} height={h}>
                  <div
                    className={cn(
                      'flex h-full w-full flex-col justify-between rounded-lg border px-2.5 py-1.5 text-left shadow-lg transition-colors',
                      isSelected
                        ? 'border-sky-400 bg-slate-900 text-white'
                        : isActive
                          ? 'border-indigo-400 bg-slate-900/95 text-slate-100'
                          : 'border-slate-700/90 bg-slate-900/90 text-slate-200 hover:border-slate-500',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-100">
                          <NodeKindIcon kind={node.kind} />
                        </span>
                        <span className="truncate text-[11px] font-semibold leading-tight">
                          {node.label}
                        </span>
                      </div>
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', stateColor)} />
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[9.5px]">
                      <span className="truncate text-slate-400">
                        {badgeText ?? node.sublabel}
                      </span>
                      {(counts.incoming > 0 || counts.outgoing > 0) && (
                        <span className="shrink-0 rounded bg-slate-800 px-1 py-0.5 font-mono text-[9px] text-indigo-300">
                          {counts.incoming}↓/{counts.outgoing}↑
                        </span>
                      )}
                    </div>
                  </div>
                </foreignObject>
              </g>
            );
          })}

          {/* 3. Traveling Packet / Message / Job Tokens */}
          {activePackets.map((packet) => {
            const srcNode = nodeLookup.get(packet.source);
            const dstNode = nodeLookup.get(packet.destination);
            if (!srcNode || !dstNode) return null;
            const c1 = getNodeCenter(srcNode);
            const c2 = getNodeCenter(dstNode);
            const t = Math.min(1, Math.max(0, packet.progress));
            const px = c1.x + (c2.x - c1.x) * t;
            const py = c1.y + (c2.y - c1.y) * t;
            const visual = getStatusVisualColor(packet.event.status);
            const isSelectedPkt = selectedEvent?.eventId === packet.event.eventId;

            return (
              <g
                key={packet.id}
                transform={`translate(${px}, ${py})`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPacket(packet.event);
                }}
                className="cursor-pointer"
                data-topology-interactive="true"
                data-testid={`packet-token-${packet.event.eventType}`}
              >
                <circle r={isSelectedPkt ? 16 : 13} fill={visual.stroke} opacity={0.22} />
                <rect
                  x={-11}
                  y={-8}
                  width={22}
                  height={16}
                  rx={4}
                  fill={visual.fill}
                  stroke={visual.stroke}
                  strokeWidth={isSelectedPkt ? 2.5 : 1.75}
                />
                {/* Envelope flap */}
                <path
                  d="M -10 -7 L 0 1 L 10 -7"
                  fill="none"
                  stroke={visual.stroke}
                  strokeWidth={1.3}
                />
                {packet.event.label && (
                  <g transform="translate(0, -16)">
                    <rect
                      x={-Math.min(95, packet.event.label.length * 3.1 + 8)}
                      y={-12}
                      width={Math.min(190, packet.event.label.length * 6.2 + 16)}
                      height={14}
                      rx={3}
                      fill="#020617"
                      stroke={visual.stroke}
                      strokeWidth={0.9}
                    />
                    <text
                      textAnchor="middle"
                      y={-2}
                      fill="#f8fafc"
                      fontSize="8.5"
                      fontFamily="ui-monospace, monospace"
                    >
                      {packet.event.label.slice(0, 30)}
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
