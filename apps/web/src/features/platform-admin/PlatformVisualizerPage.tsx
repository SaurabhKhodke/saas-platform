import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eraser,
  Flame,
  GraduationCap,
  Layers,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  FaultExperimentKey,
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
import { FailureLabPanel } from './visualizer/FailureLabPanel';
import { InspectionPanel } from './visualizer/InspectionPanel';
import {
  GUIDED_LESSONS,
  LEARNING_PATHS,
  type GuidedLesson,
  type LearningPathId,
} from './visualizer/learning-curriculum';
import { TopologyCanvas, type ActivePacketSpec } from './visualizer/TopologyCanvas';
import {
  getStatusVisualColor,
  resolveNodesForMode,
  TECHNOLOGY_TABS,
  TOPOLOGY_GRAPHS,
  type TopologyEdgeDef,
  type VisualizerTopologySnapshot,
} from './visualizer/visualizer-topology';

interface VisualizerStateResponse {
  snapshot: VisualizerTopologySnapshot;
  events: VisualizerEvent[];
}

export type ExperienceMode = 'learn' | 'labs' | 'failure_lab' | 'explorer';

const MAX_CAPTURED_EVENTS = 350;

const PRESET_ID_BY_EXPERIMENT_KEY: Partial<Record<FaultExperimentKey, string>> = {
  redis_cache_unavailable: 'redis_down',
  db_query_delay: 'postgres_slow',
  rabbitmq_consumer_paused: 'rabbitmq_consumer_paused',
  partial_message_failure: 'partial_delivery_failure',
  kafka_consumer_paused: 'kafka_consumer_paused',
  bullmq_worker_paused: 'bullmq_worker_paused',
};

function mapExperimentKeyToPresetId(key?: FaultExperimentKey): string | null {
  if (!key) return null;
  return PRESET_ID_BY_EXPERIMENT_KEY[key] ?? null;
}

export function PlatformVisualizerPage() {
  // Primary Learning Experience Mode (Guided Learn is default beginner entry point)
  const [experienceMode, setExperienceMode] = useState<ExperienceMode>('learn');
  const [selectedPathId, setSelectedPathId] = useState<LearningPathId>('redis');
  const [selectedLessonId, setSelectedLessonId] = useState<string>(GUIDED_LESSONS[0]!.id);
  const [selectedLabId, setSelectedLabId] = useState<string>(
    GUIDED_LESSONS.find((l) => l.isArchitectureLab)?.id ?? GUIDED_LESSONS[0]!.id,
  );
  const [showFullSystemInLesson, setShowFullSystemInLesson] = useState(false);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [preferredPresetId, setPreferredPresetId] = useState<string | null>(null);
  const [failureLabFocusNodes, setFailureLabFocusNodes] = useState<string[]>([]);

  // Topology & live events state
  const [technology, setTechnology] = useState<VisualizerTechnology>(GUIDED_LESSONS[0]!.targetTechnology);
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
  const [selectedEdge, setSelectedEdge] = useState<TopologyEdgeDef | null>(null);

  // Filters & view level
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTraceFilter, setActiveTraceFilter] = useState<string | null>(null);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState<boolean>(false);

  // Zoom & Pan
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Active animated tokens
  const [activePackets, setActivePackets] = useState<ActivePacketSpec[]>([]);
  const [probeBusy, setProbeBusy] = useState<VisualizerProbeAction | 'micro_sim' | null>(null);

  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const cleanupTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const isPlayingRef = useRef(isPlaying);
  const playbackSpeedRef = useRef(playbackSpeed);
  const technologyRef = useRef(technology);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    playbackSpeedRef.current = playbackSpeed;
    technologyRef.current = technology;
  }, [isPlaying, playbackSpeed, technology]);

  useEffect(() => {
    const timers = cleanupTimersRef.current;
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const currentLesson: GuidedLesson = useMemo(() => {
    if (experienceMode === 'labs') {
      return (
        GUIDED_LESSONS.find((l) => l.id === selectedLabId && l.isArchitectureLab) ??
        GUIDED_LESSONS.find((l) => l.isArchitectureLab) ??
        GUIDED_LESSONS[0]!
      );
    }
    return (
      GUIDED_LESSONS.find((l) => l.id === selectedLessonId) ??
      GUIDED_LESSONS.find((l) => l.pathId === selectedPathId) ??
      GUIDED_LESSONS[0]!
    );
  }, [experienceMode, selectedLabId, selectedLessonId, selectedPathId]);

  const pathLessons = useMemo(
    () => GUIDED_LESSONS.filter((l) => l.pathId === selectedPathId),
    [selectedPathId],
  );

  const architectureLabs = useMemo(
    () => GUIDED_LESSONS.filter((l) => Boolean(l.isArchitectureLab)),
    [],
  );

  // Enqueue packet animations cleanly on the consolidated canvas clock
  const enqueuePacketAnimations = useCallback(
    (evs: VisualizerEvent[], modeOverride?: VisualizerTechnology, frozen = false) => {
      const targetMode = modeOverride ?? technologyRef.current;
      const now = performance.now();
      const baseDurationMs = 1050 / Math.max(0.25, playbackSpeedRef.current);
      const specs: ActivePacketSpec[] = [];

      evs.slice(0, 8).forEach((ev, idx) => {
        const resolved = resolveNodesForMode(ev, targetMode);
        if (!resolved) return;
        const startOffset = idx * Math.round(baseDurationMs * 0.55);
        specs.push({
          id: `${ev.eventId}:${Math.round(now)}:${idx}`,
          event: ev,
          source: resolved.source,
          destination: resolved.destination,
          startedAtMs: now + startOffset,
          durationMs: baseDurationMs,
          ...(frozen ? { frozenProgress: 0.52 } : {}),
        });
      });

      if (specs.length === 0) return;

      setActivePackets((prev) => [...prev.slice(-14), ...specs]);

      if (!frozen) {
        const totalWait = specs[specs.length - 1]!.startedAtMs - now + baseDurationMs + 500;
        const specIds = new Set(specs.map((s) => s.id));
        const cleanupTimer = setTimeout(() => {
          setActivePackets((prev) => prev.filter((p) => !specIds.has(p.id)));
          cleanupTimersRef.current.delete(cleanupTimer);
        }, totalWait);
        cleanupTimersRef.current.add(cleanupTimer);
      }
    },
    [],
  );

  const refreshStateSnapshot = useCallback(async () => {
    try {
      const res = await apiFetch<VisualizerStateResponse>(
        `/platform/visualizer/state?technology=${encodeURIComponent(technologyRef.current)}&limit=150`,
      );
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
    } catch {
      // Ignore transient poll errors; SSE handles reconnection
    }
  }, []);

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

            setEvents((prev) => [...prev, ...freshEvents].slice(-MAX_CAPTURED_EVENTS));

            if (isPlayingRef.current) {
              enqueuePacketAnimations(freshEvents);
              const latest = freshEvents[freshEvents.length - 1]!;
              setSelectedEventId((curr) => curr ?? latest.eventId);
            }
          }
        } catch {
          // Ignore malformed SSE frame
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
  }, [reconnectNonce, enqueuePacketAnimations]);

  // Refresh per-technology history when technology tab changes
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

  // Auto-reconnect SSE if disconnected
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
        const hay =
          `${ev.eventType} ${ev.source} ${ev.destination} ${ev.label ?? ''} ${ev.traceId} ${JSON.stringify(ev.metadata)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeTraceFilter, events, searchQuery, statusFilter, technology]);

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

  // Derive causal node status badges from recent correlated events
  const { completedNodeIds, failedNodeIds, retryingNodeIds } = useMemo(() => {
    const completed = new Set<string>();
    const failed = new Set<string>();
    const retrying = new Set<string>();
    const scope = selectedEvent?.traceId
      ? filteredEvents.filter((e) => e.traceId === selectedEvent.traceId)
      : filteredEvents.slice(-12);

    for (const ev of scope) {
      const resolved = resolveNodesForMode(ev, technology);
      if (!resolved) continue;
      if (ev.status === 'error' || ev.status === 'dead_lettered') {
        failed.add(resolved.destination);
      } else if (ev.status === 'retrying' || ev.status === 'unrouted') {
        retrying.add(resolved.destination);
      } else if (ev.status === 'success' || ev.status === 'hit') {
        completed.add(resolved.source);
        completed.add(resolved.destination);
      }
    }
    return {
      completedNodeIds: completed,
      failedNodeIds: failed,
      retryingNodeIds: retrying,
    };
  }, [filteredEvents, selectedEvent, technology]);

  const activeFocusNodeIds = useMemo(() => {
    if (experienceMode === 'learn' || experienceMode === 'labs') {
      return currentLesson.focusNodeIds;
    }
    if (experienceMode === 'failure_lab' && failureLabFocusNodes.length > 0) {
      return failureLabFocusNodes;
    }
    return null;
  }, [currentLesson.focusNodeIds, experienceMode, failureLabFocusNodes]);

  const isolateFocusNodes =
    (experienceMode === 'learn' || experienceMode === 'labs') &&
    currentLesson.isolateFocusNodes &&
    !showFullSystemInLesson;

  const selectAndAnimateTimelineEvent = (ev: VisualizerEvent, idx: number) => {
    setIsPlaying(false);
    setCursorIndex(idx);
    setSelectedEventId(ev.eventId);
    setSelectedEdge(null);
    const resolved = resolveNodesForMode(ev, technology);
    if (resolved) {
      setSelectedNodeId(resolved.destination);
      enqueuePacketAnimations([ev], technology, false);
    }
  };

  const handleStep = (delta: number) => {
    if (filteredEvents.length === 0) return;
    setIsPlaying(false);
    const currentIdx = selectedEventId
      ? filteredEvents.findIndex((e) => e.eventId === selectedEventId)
      : cursorIndex;
    const baseIdx = currentIdx >= 0 ? currentIdx : filteredEvents.length - 1;
    const nextIdx = Math.min(filteredEvents.length - 1, Math.max(0, baseIdx + delta));
    const ev = filteredEvents[nextIdx];
    if (ev) {
      selectAndAnimateTimelineEvent(ev, nextIdx);
    }
  };

  const handleReplayTrace = () => {
    if (filteredEvents.length === 0) return;
    const targetTrace = selectedEvent?.traceId
      ? filteredEvents.filter((e) => e.traceId === selectedEvent.traceId)
      : filteredEvents.slice(-8);
    setIsPlaying(true);
    enqueuePacketAnimations(targetTrace, technology, false);
    toast.info(`Replaying ${targetTrace.length} causal hops sequentially.`);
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
    setEvents([]);
    setActivePackets([]);
    setSelectedEventId(null);
    setSelectedEdge(null);
    setCursorIndex(-1);
    setActiveTraceFilter(null);
    seenEventIdsRef.current.clear();
    toast.info('Cleared local visualization buffer (real infrastructure untouched).');
  };

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleFitActivePath = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleSwitchExperienceMode = (nextMode: ExperienceMode) => {
    setExperienceMode(nextMode);
    setSelectedEdge(null);
    if (nextMode === 'learn') {
      const lesson =
        GUIDED_LESSONS.find((l) => l.id === selectedLessonId) ?? GUIDED_LESSONS[0]!;
      setTechnology(lesson.targetTechnology);
      setShowTechnicalDetails(false);
    } else if (nextMode === 'labs') {
      const lab =
        GUIDED_LESSONS.find((l) => l.id === selectedLabId && l.isArchitectureLab) ??
        architectureLabs[0]!;
      setTechnology(lab.targetTechnology);
      setShowTechnicalDetails(false);
    } else if (nextMode === 'failure_lab') {
      setTechnology('unified');
      setShowTechnicalDetails(false);
    } else {
      setTechnology('unified');
      setShowTechnicalDetails(true);
    }
    setSelectedNodeId(null);
    setActivePackets([]);
  };

  const handleSelectLesson = (lesson: GuidedLesson) => {
    if (lesson.isArchitectureLab) {
      setSelectedLabId(lesson.id);
    } else {
      setSelectedLessonId(lesson.id);
    }
    setTechnology(lesson.targetTechnology);
    setSelectedNodeId(lesson.focusNodeIds[0] ?? null);
    setSelectedEdge(null);
    setActivePackets([]);
    setShowFullSystemInLesson(false);
  };

  const handleTriggerProbe = async (
    action: VisualizerProbeAction,
    options?: { delayMs?: number; count?: number },
  ) => {
    setProbeBusy(action);
    try {
      const res = await apiFetch<Record<string, unknown>>('/platform/visualizer/probe', {
        method: 'POST',
        body: JSON.stringify({
          action,
          ...(options?.delayMs !== undefined ? { delayMs: options.delayMs } : {}),
          ...(options?.count !== undefined ? { count: options.count } : {}),
        }),
      });
      if (action === 'redis_cache_lookup') {
        const hit = Boolean(res.data.cacheHit);
        toast.success(
          hit
            ? 'Redis GET -> Cache HIT (value served directly from RAM).'
            : 'Redis GET -> Cache MISS -> PostgreSQL fetch -> SET EX stored.',
        );
      } else if (action === 'rabbitmq_unmatched_direct') {
        toast.success('RabbitMQ direct publish returned (312 NO_ROUTE) via basic.return.');
      } else if (action === 'postgres_slow_query') {
        toast.success('Executed intentional slow PostgreSQL query probe — watch Latency & Pool impact.');
      } else if (action === 'ticket_full_flow') {
        toast.success('Triggered end-to-end Ticket + Outbox -> RabbitMQ & Kafka + BullMQ pipeline!');
      } else {
        toast.success(`Executed live probe: ${action}`);
      }
      await refreshStateSnapshot();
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
  const currentStepIdx = selectedEvent
    ? filteredEvents.findIndex((e) => e.eventId === selectedEvent.eventId)
    : -1;

  return (
    <div className="space-y-4">
      {/* Header & Top 4-Experience Switcher */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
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
              Interactive backend learning environment powered by real PostgreSQL, Redis, RabbitMQ, Kafka &amp; BullMQ instrumentation.
            </p>
          </div>

          {/* 4 Distinct Learning Experiences */}
          <div
            className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
            role="tablist"
            aria-label="Learning experience modes"
          >
            <button
              type="button"
              role="tab"
              aria-selected={experienceMode === 'learn'}
              data-testid="mode-tab-learn"
              onClick={() => handleSwitchExperienceMode('learn')}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                experienceMode === 'learn'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900',
              )}
            >
              <GraduationCap className="h-3.5 w-3.5" />
              Guided Learn
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={experienceMode === 'labs'}
              data-testid="mode-tab-labs"
              onClick={() => handleSwitchExperienceMode('labs')}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                experienceMode === 'labs'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900',
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              Architecture Labs
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={experienceMode === 'failure_lab'}
              data-testid="mode-tab-failure-lab"
              onClick={() => handleSwitchExperienceMode('failure_lab')}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                experienceMode === 'failure_lab'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900',
              )}
            >
              <Flame className="h-3.5 w-3.5" />
              Failure Lab
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={experienceMode === 'explorer'}
              data-testid="mode-tab-explorer"
              onClick={() => handleSwitchExperienceMode('explorer')}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                experienceMode === 'explorer'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900',
              )}
            >
              <Compass className="h-3.5 w-3.5" />
              Live Trace &amp; Explorer
            </button>
          </div>
        </div>

        {/* Technology Mode Switcher & Playback Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
            {TECHNOLOGY_TABS.map((tabItem) => (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => {
                  setTechnology(tabItem.id);
                  setSelectedNodeId(null);
                  setSelectedEdge(null);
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
              title="Previous Step"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleStep(1)}
              disabled={filteredEvents.length === 0}
              title="Next Step"
              data-testid="visualizer-step-forward"
            >
              Step <ChevronRight className="ml-1 h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={handleReplayTrace}
              disabled={filteredEvents.length === 0}
              title="Replay Correlated Trace"
            >
              <RotateCcw className="mr-1 h-3.5 w-3.5" /> Replay Trace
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
              Reset View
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
        </div>

        {/* Mode 1: Guided Learn Curriculum Bar */}
        {experienceMode === 'learn' && (
          <div className="space-y-3 border-t border-slate-100 pt-3" data-testid="guided-learn-section">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {LEARNING_PATHS.map((lp) => {
                const active = selectedPathId === lp.id;
                return (
                  <button
                    key={lp.id}
                    type="button"
                    data-testid={`learning-path-${lp.id}`}
                    onClick={() => {
                      setSelectedPathId(lp.id);
                      const firstLesson = GUIDED_LESSONS.find((l) => l.pathId === lp.id);
                      if (firstLesson) {
                        handleSelectLesson(firstLesson);
                      }
                    }}
                    className={cn(
                      'rounded-md border p-2 text-left transition-all',
                      active
                        ? 'border-indigo-500 bg-indigo-50/80 ring-1 ring-indigo-300'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100',
                    )}
                  >
                    <p className="text-xs font-bold text-slate-900">{lp.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-[10.5px] text-slate-600">{lp.tagline}</p>
                  </button>
                );
              })}
            </div>

            {pathLessons.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mr-1">
                  Lessons:
                </span>
                {pathLessons.map((lesson) => (
                  <button
                    key={lesson.id}
                    type="button"
                    data-testid={`lesson-pill-${lesson.id}`}
                    onClick={() => handleSelectLesson(lesson)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                      currentLesson.id === lesson.id
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                    )}
                  >
                    {lesson.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Mode 2: Real-World Architecture Labs Selector */}
        {experienceMode === 'labs' && (
          <div className="space-y-2 border-t border-slate-100 pt-3" data-testid="architecture-labs-section">
            <p className="text-xs font-semibold text-slate-700">
              Choose a Real-World Production Scenario to step through live:
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {architectureLabs.map((lab) => (
                <button
                  key={lab.id}
                  type="button"
                  data-testid={`arch-lab-${lab.id}`}
                  onClick={() => handleSelectLesson(lab)}
                  className={cn(
                    'rounded-md border p-2.5 text-left transition-all',
                    currentLesson.id === lab.id
                      ? 'border-indigo-500 bg-indigo-50/80 ring-1 ring-indigo-300'
                      : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100',
                  )}
                >
                  <p className="text-xs font-bold text-slate-900">{lab.title}</p>
                  <p className="mt-1 line-clamp-2 text-[10.5px] text-slate-600">
                    {lab.problemStatement}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Mode 4: Real Operation Probes + Filters (available cleanly in Explorer & compact below) */}
        {experienceMode === 'explorer' && (
          <div className="space-y-2 border-t border-slate-100 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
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
              <button
                type="button"
                onClick={() => setShowTechnicalDetails((v) => !v)}
                className="text-xs font-medium text-indigo-700 hover:underline"
              >
                {showTechnicalDetails ? 'Hide raw metadata by default' : 'Expand raw metadata by default'}
              </button>
            </div>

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
                onClick={() => void handleTriggerProbe('postgres_indexed_lookup')}
                className="h-7 bg-white text-[11px]"
              >
                PG Indexed Query
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
                onClick={() => void handleTriggerProbe('postgres_slow_query', { delayMs: 450 })}
                className="h-7 bg-white text-[11px]"
              >
                PG Slow Query (450ms)
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
                onClick={() => void handleTriggerProbe('rabbitmq_topic_routing')}
                className="h-7 bg-white text-[11px]"
              >
                RabbitMQ Topic Route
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
                variant="outline"
                disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
                onClick={() => void handleTriggerProbe('kafka_partition_produce', { count: 2 })}
                className="h-7 bg-white text-[11px]"
              >
                Kafka Keyed Produce (2)
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
                onClick={() => void handleTriggerProbe('bullmq_demo_job')}
                className="h-7 bg-white text-[11px]"
              >
                BullMQ Queue Job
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
        )}
      </div>

      {/* Mode 1 & 2 Guided Lesson Card (Understand Problem -> Architecture -> Run Experiment -> Challenge -> Quiz) */}
      {(experienceMode === 'learn' || experienceMode === 'labs') && (
        <div
          className="grid gap-3 rounded-lg border border-indigo-200 bg-gradient-to-br from-white via-white to-indigo-50/40 p-4 shadow-xs lg:grid-cols-3"
          data-testid="guided-lesson-card"
        >
          {/* 1. Problem & 2. Architecture */}
          <div className="space-y-2.5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <BookOpen className="h-4 w-4 text-indigo-600" />
                <h2 className="text-sm font-bold text-slate-900">{currentLesson.title}</h2>
                <Badge variant="info" className="text-[10px]">
                  {currentLesson.difficulty} · ~{currentLesson.estimatedMinutes} min
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                {currentLesson.isolateFocusNodes && (
                  <button
                    type="button"
                    onClick={() => setShowFullSystemInLesson((v) => !v)}
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {showFullSystemInLesson ? 'Focus Lesson Diagram' : 'Show Full System Context'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
              <div className="rounded-md border border-slate-200 bg-white p-2.5">
                <p className="text-[10.5px] font-bold uppercase tracking-wide text-indigo-700">
                  1. Understand the Problem
                </p>
                <p className="mt-1 leading-relaxed text-slate-700">{currentLesson.problemStatement}</p>
              </div>
              <div className="rounded-md border border-slate-200 bg-white p-2.5">
                <p className="text-[10.5px] font-bold uppercase tracking-wide text-indigo-700">
                  2. Architecture Involved
                </p>
                <p className="mt-1 leading-relaxed text-slate-700">{currentLesson.architectureSummary}</p>
              </div>
            </div>

            {/* 3. Start the Experiment & Parameters */}
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-indigo-100 bg-indigo-50/70 p-2.5">
              {currentLesson.primaryProbe && (
                <Button
                  size="sm"
                  variant="default"
                  disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
                  data-testid="lesson-run-experiment-btn"
                  onClick={() =>
                    void handleTriggerProbe(
                      currentLesson.primaryProbe!.action,
                      currentLesson.primaryProbe!.payload as { delayMs?: number; count?: number } | undefined,
                    )
                  }
                >
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                  {probeBusy === currentLesson.primaryProbe.action
                    ? 'Running Experiment...'
                    : currentLesson.primaryProbe.label}
                </Button>
              )}

              {currentLesson.experimentControls?.map((ctrl) => (
                <Button
                  key={ctrl.label}
                  size="sm"
                  variant="outline"
                  className="bg-white text-xs"
                  disabled={!snapshot?.probeSafety.allowed || probeBusy !== null}
                  title={ctrl.hint}
                  onClick={() =>
                    void handleTriggerProbe(
                      ctrl.action,
                      ctrl.payload as { delayMs?: number; count?: number } | undefined,
                    )
                  }
                >
                  {ctrl.label}
                </Button>
              ))}

              {currentLesson.suggestedFault && (
                <Button
                  size="sm"
                  variant="destructive"
                  className="ml-auto text-xs"
                  data-testid="lesson-try-fault-btn"
                  onClick={() => {
                    const mappedId = mapExperimentKeyToPresetId(
                      currentLesson.suggestedFault?.experimentKey,
                    );
                    if (mappedId) setPreferredPresetId(mappedId);
                    handleSwitchExperienceMode('failure_lab');
                  }}
                >
                  <Flame className="mr-1 h-3.5 w-3.5" />
                  Try Failure: {currentLesson.suggestedFault.label}
                </Button>
              )}
            </div>
          </div>

          {/* 7. Mini Challenge & 8. Knowledge Checkpoint Quiz */}
          <div className="space-y-2.5 rounded-md border border-slate-200 bg-white p-3 text-xs">
            <div>
              <p className="text-[10.5px] font-bold uppercase tracking-wide text-amber-700">
                Mini Experiment Challenge
              </p>
              <p className="mt-0.5 font-semibold text-slate-900">{currentLesson.challenge.title}</p>
              <p className="mt-0.5 text-[11px] text-slate-600">{currentLesson.challenge.goal}</p>
            </div>

            {currentLesson.quiz.length > 0 && (() => {
              const q = currentLesson.quiz[0]!;
              const quizKey = `${currentLesson.id}:0`;
              const chosenIdx = quizAnswers[quizKey];
              const isCorrect = chosenIdx === q.correctIndex;
              return (
                <div className="border-t border-slate-100 pt-2" data-testid="lesson-quiz-box">
                  <p className="text-[10.5px] font-bold uppercase tracking-wide text-emerald-700">
                    Knowledge Check
                  </p>
                  <p className="mt-1 font-medium text-slate-900">{q.question}</p>
                  <div className="mt-1.5 space-y-1">
                    {q.options.map((opt, oIdx) => {
                      const picked = chosenIdx === oIdx;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setQuizAnswers((prev) => ({ ...prev, [quizKey]: oIdx }))
                          }
                          className={cn(
                            'flex w-full items-center justify-between rounded border px-2 py-1 text-left text-[11px] transition-colors',
                            picked
                              ? oIdx === q.correctIndex
                                ? 'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold'
                                : 'border-rose-400 bg-rose-50 text-rose-950'
                              : 'border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100',
                          )}
                        >
                          <span>{opt}</span>
                          {picked &&
                            (oIdx === q.correctIndex ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                            ))}
                        </button>
                      );
                    })}
                  </div>
                  {chosenIdx !== undefined && (
                    <p
                      className={cn(
                        'mt-1.5 rounded p-1.5 text-[10.5px]',
                        isCorrect ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900',
                      )}
                    >
                      {q.explanation}
                    </p>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Mode 3: Beginner Failure Lab Panel */}
      {experienceMode === 'failure_lab' && (
        <FailureLabPanel
          snapshot={snapshot}
          onRunProbe={handleTriggerProbe}
          onFocusNodesChange={setFailureLabFocusNodes}
          onRefreshSnapshot={refreshStateSnapshot}
          probingAction={probeBusy === 'micro_sim' ? null : probeBusy}
          preferredPresetId={preferredPresetId}
        />
      )}

      {/* Stage Narrative Banner (Step N of M) */}
      {filteredEvents.length > 0 && selectedEvent && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <Badge variant="primary" className="text-[10px]">
              Stage {currentStepIdx >= 0 ? currentStepIdx + 1 : filteredEvents.length} of {filteredEvents.length}
            </Badge>
            <span className="font-mono font-semibold text-slate-900">{selectedEvent.eventType}</span>
            <span className="text-slate-600">
              ({selectedEvent.source} → {selectedEvent.destination})
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[11px]"
              onClick={() => handleStep(-1)}
            >
              Prev Stage
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[11px]"
              onClick={() => handleStep(1)}
            >
              Next Stage
            </Button>
          </div>
        </div>
      )}

      {/* Main 3-Column Interactive Workspace */}
      <div className="flex flex-col gap-3 lg:flex-row">
        {/* Left Sidebar — Component Selector & Traffic */}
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
                  onClick={() => {
                    setSelectedNodeId(node.id);
                    setSelectedEdge(null);
                  }}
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

        {/* Central Stabilized Canvas */}
        <TopologyCanvas
          technology={technology}
          snapshot={snapshot}
          activePackets={activePackets}
          selectedEvent={selectedEvent}
          selectedNodeId={selectedNodeId}
          selectedEdgeId={selectedEdge?.id ?? null}
          focusNodeIds={activeFocusNodeIds}
          isolateFocusNodes={isolateFocusNodes}
          completedNodeIds={completedNodeIds}
          failedNodeIds={failedNodeIds}
          retryingNodeIds={retryingNodeIds}
          showLaneHeaders={true}
          nodeTrafficCounts={nodeTrafficCounts}
          zoom={zoom}
          pan={pan}
          onZoomChange={setZoom}
          onPanChange={setPan}
          onResetView={handleResetView}
          onFitActivePath={handleFitActivePath}
          onSelectNode={(nodeId) => {
            setSelectedNodeId(nodeId);
            setSelectedEdge(null);
          }}
          onSelectEdge={(edge) => {
            setSelectedEdge(edge);
            setSelectedNodeId(edge.to);
          }}
          onSelectPacket={(ev) => {
            const idx = filteredEvents.findIndex((e) => e.eventId === ev.eventId);
            selectAndAnimateTimelineEvent(ev, idx >= 0 ? idx : 0);
          }}
        />

        {/* Right Inspection Panel (Plain-English Explanations + Edge/Node Metadata) */}
        <InspectionPanel
          technology={technology}
          snapshot={snapshot}
          selectedEvent={selectedEvent}
          selectedNodeId={selectedNodeId}
          selectedEdge={selectedEdge}
          allEvents={events}
          nodeTrafficCounts={nodeTrafficCounts}
          showTechnicalByDefault={showTechnicalDetails}
          onSelectEvent={(ev) => {
            const idx = filteredEvents.findIndex((e) => e.eventId === ev.eventId);
            selectAndAnimateTimelineEvent(ev, idx >= 0 ? idx : 0);
          }}
          onFilterByTraceId={setActiveTraceFilter}
          activeTraceFilter={activeTraceFilter}
        />
      </div>

      {/* Chronological Packet & Event Timeline */}
      <div className="rounded-lg border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Chronological Packet &amp; Event Timeline ({filteredEvents.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Click any event row to pause, replay that hop on the canvas, and read its plain-English stage explanation.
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
                    No events captured for this filter yet. Click Run Experiment above or switch to Live Trace &amp; Explorer to trigger operations.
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
