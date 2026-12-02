import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  VisualizerEvent,
  VisualizerProbeAction,
  VisualizerTechnology,
} from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ErrorState, LoadingState } from '@/components/ui/state-views';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  apiFetch,
  ApiClientError,
  openAuthorizedSseStream,
} from '@/lib/api-client';
import { cn, formatDateTime } from '@/lib/utils';
import { InspectionPanel } from './visualizer/InspectionPanel';
import { TopologyCanvas, type ActivePacketAnimation } from './visualizer/TopologyCanvas';
import {
  getStatusVisualColor,
  resolveNodesForMode,
  TECHNOLOGY_TABS,
  TOPOLOGY_GRAPHS,
  type VisualizerTopologySnapshot,
} from './visualizer/visualizer-topology';

interface VisualizerStateResponse {
  snapshot: VisualizerTopologySnapshot;
  events: VisualizerEvent[];
}

const MAX_CAPTURED_EVENTS = 350;

export function PlatformVisualizerPage() {
  const [technology, setTechnology] = useState<VisualizerTechnology>('unified');
  const [snapshot, setSnapshot] = useState<VisualizerTopologySnapshot | null>(null);
  const [events, setEvents] = useState<VisualizerEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // SSE stream & Packet Tracer playback controls
  const [connectionState, setConnectionState] = useState<'connecting' | 'connected' | 'disconnected'>(
    'connecting',
  );
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [cursorIndex, setCursorIndex] = useState<number>(-1);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTraceFilter, setActiveTraceFilter] = useState<string | null>(null);

  // Zoom & Pan
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Active animated tokens
  const [activePackets, setActivePackets] = useState<ActivePacketAnimation[]>([]);
  const [probeBusy, setProbeBusy] = useState<string | null>(null);

  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const isPlayingRef = useRef(isPlaying);
  const playbackSpeedRef = useRef(playbackSpeed);
  const technologyRef = useRef(technology);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    playbackSpeedRef.current = playbackSpeed;
    technologyRef.current = technology;
  }, [isPlaying, playbackSpeed, technology]);

  const spawnPacketAnimation = useCallback(
    (ev: VisualizerEvent, modeOverride?: VisualizerTechnology) => {
      const targetMode = modeOverride ?? technologyRef.current;
      const resolved = resolveNodesForMode(ev, targetMode);
      if (!resolved) return;

      const animId = `${ev.eventId}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
      const startedAt = performance.now();
      const baseDurationMs = 950 / Math.max(0.25, playbackSpeedRef.current);

      setActivePackets((prev) => [
        ...prev.slice(-14),
        {
          id: animId,
          event: ev,
          source: resolved.source,
          destination: resolved.destination,
          progress: 0.05,
        },
      ]);

      let frameId = 0;
      const step = (now: number) => {
        const elapsed = now - startedAt;
        const progress = Math.min(1, elapsed / baseDurationMs);
        setActivePackets((prev) =>
          prev.map((p) => (p.id === animId ? { ...p, progress } : p)),
        );
        if (progress < 1) {
          frameId = requestAnimationFrame(step);
        } else {
          setTimeout(() => {
            setActivePackets((prev) => prev.filter((p) => p.id !== animId));
          }, 220);
        }
      };
      frameId = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frameId);
    },
    [],
  );

  // Initial load + SSE live stream
  useEffect(() => {
    let cancelled = false;

    void apiFetch<VisualizerStateResponse>('/platform/visualizer/state?limit=150')
      .then((res) => {
        if (cancelled) return;
        setSnapshot(res.data.snapshot);
        const deduped: VisualizerEvent[] = [];
        const seen = new Set<string>();
        for (const ev of res.data.events) {
          if (!seen.has(ev.eventId)) {
            seen.add(ev.eventId);
            deduped.push(ev);
          }
        }
        seenEventIdsRef.current = seen;
        setEvents(deduped.slice(-MAX_CAPTURED_EVENTS));
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : 'Failed to load infrastructure visualizer state.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    const closeStream = openAuthorizedSseStream('/platform/visualizer/stream', {
      onOpen: () => {
        if (!cancelled) setConnectionState('connected');
      },
      onEvent: (eventName, parsed) => {
        if (cancelled) return;
        try {
          if (eventName === 'init') {
            const payload = parsed as {
              snapshot?: VisualizerTopologySnapshot;
              events?: VisualizerEvent[];
            };
            if (payload.snapshot) setSnapshot(payload.snapshot);
            if (Array.isArray(payload.events)) {
              setEvents((prev) => {
                const merged = [...prev];
                for (const ev of payload.events ?? []) {
                  if (!seenEventIdsRef.current.has(ev.eventId)) {
                    seenEventIdsRef.current.add(ev.eventId);
                    merged.push(ev);
                  }
                }
                return merged
                  .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
                  .slice(-MAX_CAPTURED_EVENTS);
              });
            }
          } else if (eventName === 'topology_snapshot') {
            setSnapshot(parsed as VisualizerTopologySnapshot);
          } else if (eventName === 'visualizer_batch' || eventName === 'visualizer_event') {
            const incomingList =
              eventName === 'visualizer_batch'
                ? ((parsed as { events?: VisualizerEvent[] }).events ?? [])
                : [parsed as VisualizerEvent];

            const freshEvents: VisualizerEvent[] = [];
            for (const ev of incomingList) {
              if (!seenEventIdsRef.current.has(ev.eventId)) {
                seenEventIdsRef.current.add(ev.eventId);
                freshEvents.push(ev);
              }
            }
            if (freshEvents.length === 0) return;

            setEvents((prev) => {
              const next = [...prev, ...freshEvents].slice(-MAX_CAPTURED_EVENTS);
              return next;
            });

            if (isPlayingRef.current) {
              // Stagger simultaneous events slightly for clear visual packet motion
              freshEvents.slice(0, 6).forEach((ev, idx) => {
                setTimeout(() => {
                  if (isPlayingRef.current) {
                    spawnPacketAnimation(ev);
                  }
                }, idx * 90);
              });
              const latest = freshEvents[freshEvents.length - 1]!;
              setSelectedEventId((curr) => curr ?? latest.eventId);
            }
          }
        } catch {
          // Ignore malformed SSE payload
        }
      },
      onError: () => {
        if (!cancelled) setConnectionState('disconnected');
      },
    });

    return () => {
      cancelled = true;
      closeStream();
    };
  }, [reconnectNonce, spawnPacketAnimation]);

  // Refresh per-technology history when switching tabs so bursts in other brokers never hide events
  useEffect(() => {
    let cancelled = false;
    void apiFetch<VisualizerStateResponse>(
      `/platform/visualizer/state?technology=${encodeURIComponent(technology)}&limit=150`,
    )
      .then((res) => {
        if (cancelled) return;
        setSnapshot(res.data.snapshot);
        setEvents((prev) => {
          const merged = [...prev];
          for (const ev of res.data.events) {
            if (!seenEventIdsRef.current.has(ev.eventId)) {
              seenEventIdsRef.current.add(ev.eventId);
              merged.push(ev);
            }
          }
          return merged
            .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
            .slice(-MAX_CAPTURED_EVENTS);
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [technology]);

  // Auto-reconnect notice if SSE closes
  useEffect(() => {
    if (connectionState !== 'disconnected') return;
    const timer = setTimeout(() => {
      setConnectionState('connecting');
      setReconnectNonce((n) => n + 1);
    }, 4000);
    return () => clearTimeout(timer);
  }, [connectionState]);

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (technology !== 'unified' && ev.technology !== technology) {
        return false;
      }
      if (statusFilter !== 'ALL' && ev.status !== statusFilter) {
        return false;
      }
      if (activeTraceFilter && ev.traceId !== activeTraceFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${ev.eventType} ${ev.source} ${ev.destination} ${ev.label ?? ''} ${ev.traceId} ${JSON.stringify(ev.metadata)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeTraceFilter, events, searchQuery, statusFilter, technology]);

  // Keep cursor synchronized cleanly in Play mode vs Paused step mode
  const selectedEvent = useMemo(() => {
    if (selectedEventId) {
      const match = filteredEvents.find((e) => e.eventId === selectedEventId);
      if (match) return match;
    }
    if (cursorIndex >= 0 && cursorIndex < filteredEvents.length) {
      return filteredEvents[cursorIndex] ?? null;
    }
    return filteredEvents[filteredEvents.length - 1] ?? null;
  }, [cursorIndex, filteredEvents, selectedEventId]);

  const nodeTrafficCounts = useMemo(() => {
    const counts: Record<string, { incoming: number; outgoing: number }> = {};
    for (const ev of filteredEvents) {
      const resolved = resolveNodesForMode(ev, technology);
      if (!resolved) continue;
      const out = counts[resolved.source] ?? { incoming: 0, outgoing: 0 };
      out.outgoing += 1;
      counts[resolved.source] = out;

      const inc = counts[resolved.destination] ?? { incoming: 0, outgoing: 0 };
      inc.incoming += 1;
      counts[resolved.destination] = inc;
    }
    return counts;
  }, [filteredEvents, technology]);

  const selectAndAnimateTimelineEvent = (ev: VisualizerEvent, idx: number) => {
    setIsPlaying(false);
    setCursorIndex(idx);
    setSelectedEventId(ev.eventId);
    const resolved = resolveNodesForMode(ev, technology);
    if (resolved) {
      setSelectedNodeId(resolved.destination);
      setActivePackets([
        {
          id: `inspect:${ev.eventId}`,
          event: ev,
          source: resolved.source,
          destination: resolved.destination,
          progress: 0.55,
        },
      ]);
      spawnPacketAnimation(ev);
    }
  };

  const handleStep = (delta: number) => {
    if (filteredEvents.length === 0) return;
    setIsPlaying(false);
    const currentIdx =
      selectedEventId
        ? filteredEvents.findIndex((e) => e.eventId === selectedEventId)
        : cursorIndex;
    const baseIdx = currentIdx >= 0 ? currentIdx : filteredEvents.length - 1;
    const nextIdx = Math.min(filteredEvents.length - 1, Math.max(0, baseIdx + delta));
    const ev = filteredEvents[nextIdx];
    if (ev) {
      selectAndAnimateTimelineEvent(ev, nextIdx);
    }
  };

  const handleTogglePlay = () => {
    const next = !isPlaying;
    setIsPlaying(next);
    if (next && filteredEvents.length > 0) {
      const last = filteredEvents[filteredEvents.length - 1]!;
      setSelectedEventId(last.eventId);
      setCursorIndex(filteredEvents.length - 1);
      setActivePackets([]);
    }
  };

  const handleClearCanvas = () => {
    // Strictly clears UI visualization buffer ONLY; never touches real brokers or Redis
    setEvents([]);
    setActivePackets([]);
    setSelectedEventId(null);
    setCursorIndex(-1);
    setActiveTraceFilter(null);
    seenEventIdsRef.current.clear();
    toast.info('Cleared local visualization buffer (real infrastructure untouched).');
  };

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleTriggerProbe = async (action: VisualizerProbeAction) => {
    setProbeBusy(action);
    try {
      const res = await apiFetch<Record<string, unknown>>('/platform/visualizer/probe', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      if (action === 'redis_cache_lookup') {
        const hit = Boolean(res.data.cacheHit);
        toast.success(
          hit
            ? 'Redis GET -> Cache HIT (value served directly from Redis).'
            : 'Redis GET -> Cache MISS -> PostgreSQL fetch -> SET EX stored.',
        );
      } else if (action === 'rabbitmq_unmatched_direct') {
        toast.success('RabbitMQ direct publish returned (312 NO_ROUTE) via basic.return.');
      } else {
        toast.success(`Executed live probe: ${action}`);
      }
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Probe action failed.');
    } finally {
      setProbeBusy(null);
    }
  };

  const handleRunMicroSimulation = async () => {
    setProbeBusy('micro_sim');
    try {
      await apiFetch('/platform/simulations', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Visualizer 5s Ticket Flow Burst',
          scenario: 'ticket_lifecycle',
          trafficProfile: 'STEADY',
          virtualUsers: 2,
          targetRps: 3,
          durationSeconds: 5,
          tenantCount: 1,
        }),
      });
      toast.success('Started real 5s ticket lifecycle simulation! Watch packets traverse live.');
    } catch (err) {
      toast.error(
        err instanceof ApiClientError
          ? err.message
          : 'Could not launch simulation burst.',
      );
    } finally {
      setProbeBusy(null);
    }
  };

  if (loading) {
    return <LoadingState label="Connecting to Live Infrastructure Flow Visualizer..." />;
  }

  if (error) {
    return (
      <ErrorState
        message={error}
        onRetry={() => setReconnectNonce((n) => n + 1)}
      />
    );
  }

  const graphNodes = TOPOLOGY_GRAPHS[technology].nodes;
  const recentTimelineRows = [...filteredEvents].reverse().slice(0, 80);

  return (
    <div className="space-y-4">
      {/* Header & Top Cisco Packet Tracer Toolbar */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                Live Infrastructure Flow Visualizer
              </h1>
              <Badge variant="default" className="font-mono uppercase text-[10px]">
                {snapshot?.environment ?? 'local'}
              </Badge>
              <Badge
                className={cn(
                  'gap-1 text-[10px]',
                  connectionState === 'connected'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    : connectionState === 'connecting'
                      ? 'bg-amber-100 text-amber-800 border-amber-200'
                      : 'bg-red-100 text-red-800 border-red-200',
                )}
              >
                {connectionState === 'connected' ? (
                  <Wifi className="h-3 w-3" />
                ) : (
                  <WifiOff className="h-3 w-3" />
                )}
                {connectionState === 'connected'
                  ? isPlaying
                    ? 'LIVE STREAM'
                    : 'PAUSED (UI ONLY)'
                  : connectionState.toUpperCase()}
              </Badge>
            </div>
            <p className="text-xs text-slate-500">
              Packet-tracer topology powered by real Redis, RabbitMQ, Kafka, and BullMQ events.
            </p>
          </div>

          {/* Technology Mode Selector */}
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
            {TECHNOLOGY_TABS.map((tabItem) => (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => {
                  setTechnology(tabItem.id);
                  setSelectedNodeId(null);
                  setActivePackets([]);
                }}
                className={cn(
                  'rounded px-2.5 py-1 text-xs font-semibold transition-colors',
                  technology === tabItem.id
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900',
                )}
              >
                {tabItem.label}
              </button>
            ))}
          </div>
        </div>

        {/* Playback Controls, Filters & Real Interactive Probes */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={isPlaying ? 'default' : 'outline'}
              onClick={handleTogglePlay}
              data-testid="visualizer-play-pause"
            >
              {isPlaying ? (
                <>
                  <Pause className="mr-1.5 h-3.5 w-3.5" /> Pause
                </>
              ) : (
                <>
                  <Play className="mr-1.5 h-3.5 w-3.5" /> Play Live
                </>
              )}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleStep(-1)}
              disabled={filteredEvents.length === 0}
              title="Step Back"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleStep(1)}
              disabled={filteredEvents.length === 0}
              title="Step Forward"
              data-testid="visualizer-step-forward"
            >
              Step <ChevronRight className="ml-1 h-3.5 w-3.5" />
            </Button>

            <Select
              value={String(playbackSpeed)}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              className="h-8 w-24 text-xs"
              aria-label="Playback speed"
            >
              <option value="0.5">0.5x Slow</option>
              <option value="1">1x Normal</option>
              <option value="2">2x Fast</option>
            </Select>

            <Button size="sm" variant="outline" onClick={handleClearCanvas}>
              <Eraser className="mr-1 h-3.5 w-3.5" /> Clear
            </Button>
            <Button size="sm" variant="outline" onClick={handleResetView}>
              <RotateCcw className="mr-1 h-3.5 w-3.5" /> Reset View
            </Button>
            {connectionState !== 'connected' && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setReconnectNonce((n) => n + 1)}
              >
                <RefreshCw className="mr-1 h-3.5 w-3.5" /> Reconnect
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 w-32 text-xs"
              aria-label="Event status filter"
            >
              <option value="ALL">All statuses</option>
              <option value="hit">Cache HIT</option>
              <option value="miss">Cache MISS</option>
              <option value="success">Success / ACK</option>
              <option value="processing">Processing</option>
              <option value="retrying">Retrying</option>
              <option value="unrouted">Unrouted</option>
              <option value="dead_lettered">Dead-Lettered</option>
              <option value="error">Error</option>
            </Select>
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter key, queue, traceId..."
              className="h-8 w-44 text-xs"
            />
            {activeTraceFilter && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setActiveTraceFilter(null)}
                className="h-8 text-xs text-indigo-700"
              >
                Clear trace filter
              </Button>
            )}
          </div>
        </div>

        {/* Real Operation Triggers (Non-Prod Safe) */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs">
          <span className="mr-1 flex items-center gap-1 font-semibold text-slate-700">
            <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
            Trigger Real Operation:
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
            onClick={() => void handleTriggerProbe('redis_cache_lookup')}
            className="h-7 bg-white text-[11px]"
          >
            Redis GET (Miss → SET → Hit)
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
            onClick={() => void handleTriggerProbe('redis_cache_invalidate')}
            className="h-7 bg-white text-[11px]"
          >
            Redis DEL (Invalidate)
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
            onClick={() => void handleTriggerProbe('redis_ops_lab')}
            className="h-7 bg-white text-[11px]"
          >
            Redis INCR / HSET / LPUSH / TTL
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
            onClick={() => void handleTriggerProbe('rabbitmq_unmatched_direct')}
            className="h-7 bg-white text-[11px]"
          >
            RabbitMQ Unmatched Direct Route
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
            onClick={() => void handleRunMicroSimulation()}
            className="h-7 text-[11px]"
          >
            <Radio className="mr-1 h-3 w-3" /> Run 5s Ticket Flow (All Brokers)
          </Button>
        </div>
      </div>

      {/* Main 3-Column Cisco Packet Tracer Workspace */}
      <div className="flex flex-col gap-3 lg:flex-row">
        {/* B. Left Sidebar — Component Selector & Topology Status */}
        <aside className="w-full rounded-lg border border-slate-200 bg-white p-3 lg:w-60 xl:w-64">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Topology Nodes ({graphNodes.length})
            </h2>
            <Activity className="h-3.5 w-3.5 text-indigo-600" />
          </div>
          <div className="max-h-[455px] space-y-1.5 overflow-y-auto pr-0.5">
            {graphNodes.map((node) => {
              const counts = nodeTrafficCounts[node.id] ?? { incoming: 0, outgoing: 0 };
              const active = selectedNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setSelectedNodeId(node.id)}
                  className={cn(
                    'flex w-full flex-col rounded-md border px-2.5 py-2 text-left text-xs transition-colors',
                    active
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-950'
                      : 'border-slate-200 bg-white hover:bg-slate-50',
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-medium">{node.label}</span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                      {counts.incoming + counts.outgoing}
                    </span>
                  </div>
                  <span className="truncate text-[10.5px] text-slate-500">{node.sublabel}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* C. Central Interactive Canvas */}
        <TopologyCanvas
          technology={technology}
          snapshot={snapshot}
          activePackets={activePackets}
          selectedEvent={selectedEvent}
          selectedNodeId={selectedNodeId}
          nodeTrafficCounts={nodeTrafficCounts}
          zoom={zoom}
          pan={pan}
          onZoomChange={setZoom}
          onPanChange={setPan}
          onResetView={handleResetView}
          onSelectNode={(nodeId) => setSelectedNodeId(nodeId)}
          onSelectPacket={(ev) => {
            const idx = filteredEvents.findIndex((e) => e.eventId === ev.eventId);
            selectAndAnimateTimelineEvent(ev, idx >= 0 ? idx : 0);
          }}
        />

        {/* D. Right Inspection Panel */}
        <InspectionPanel
          technology={technology}
          snapshot={snapshot}
          selectedEvent={selectedEvent}
          selectedNodeId={selectedNodeId}
          allEvents={events}
          nodeTrafficCounts={nodeTrafficCounts}
          onSelectEvent={(ev) => {
            const idx = filteredEvents.findIndex((e) => e.eventId === ev.eventId);
            selectAndAnimateTimelineEvent(ev, idx >= 0 ? idx : 0);
          }}
          onFilterByTraceId={setActiveTraceFilter}
          activeTraceFilter={activeTraceFilter}
        />
      </div>

      {/* E. Bottom Synchronized Event Timeline */}
      <div className="rounded-lg border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Chronological Packet & Event Timeline ({filteredEvents.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Click any event row to pause, replay that hop on the canvas, and inspect its headers.
            </p>
          </div>
          {!isPlaying && (
            <Button size="sm" variant="outline" onClick={handleTogglePlay}>
              <Play className="mr-1 h-3.5 w-3.5" /> Resume Live Stream
            </Button>
          )}
        </div>
        <div className="max-h-72 overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-40">Time</TableHead>
                <TableHead className="w-24">Tech</TableHead>
                <TableHead>Event</TableHead>
                <TableHead>Source → Destination</TableHead>
                <TableHead className="w-28">Status</TableHead>
                <TableHead className="w-20 text-right">Latency</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recentTimelineRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-xs text-slate-500">
                    No events captured for this filter yet. Trigger a real Redis operation or run a 5s Ticket Flow burst above to watch packets animate live.
                  </TableCell>
                </TableRow>
              ) : (
                recentTimelineRows.map((ev) => {
                  const visual = getStatusVisualColor(ev.status);
                  const isSelected = selectedEvent?.eventId === ev.eventId;
                  return (
                    <TableRow
                      key={ev.eventId}
                      onClick={() => {
                        const idx = filteredEvents.findIndex((item) => item.eventId === ev.eventId);
                        selectAndAnimateTimelineEvent(ev, idx >= 0 ? idx : 0);
                      }}
                      className={cn(
                        'cursor-pointer text-xs transition-colors',
                        isSelected ? 'bg-indigo-50/90 hover:bg-indigo-100/70' : 'hover:bg-slate-50',
                      )}
                      data-testid={`timeline-row-${ev.eventType}`}
                    >
                      <TableCell className="font-mono text-[11px] text-slate-600">
                        {formatDateTime(ev.timestamp)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="default" className="uppercase text-[10px]">
                          {ev.technology}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="font-mono font-medium text-slate-900">{ev.eventType}</div>
                        {ev.label && (
                          <div className="truncate text-[11px] text-slate-500">{ev.label}</div>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-[11px] text-slate-700">
                        {ev.source} → {ev.destination}
                      </TableCell>
                      <TableCell>
                        <Badge className={cn('text-[10px]', visual.badgeClass)}>
                          {visual.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-[11px] text-slate-600">
                        {typeof ev.durationMs === 'number' ? `${ev.durationMs}ms` : '—'}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
