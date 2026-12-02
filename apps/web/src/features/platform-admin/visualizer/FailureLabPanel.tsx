import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Flame,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import type {
  ActiveFaultStateEntry,
  FaultExperimentCatalogItem,
  FaultExperimentKey,
  VisualizerProbeAction,
} from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type { VisualizerTopologySnapshot } from './visualizer-topology';

export interface FaultMetricSnapshotLike {
  capturedAt?: string;
  apiRps1m?: number;
  apiP95Ms?: number;
  apiErrorRatePercent?: number;
  apiTotalRequests?: number;
  dbQueriesTotal?: number;
  dbErrorsTotal?: number;
  cacheHits?: number;
  cacheMisses?: number;
  cacheErrors?: number;
  outboxPending?: number;
  outboxPublished?: number;
  outboxFailed?: number;
  bullmqWaiting?: number;
  bullmqDelayed?: number;
  bullmqFailed?: number;
  notificationsSent?: number;
  notificationsFailed?: number;
  kafkaProjectedEvents?: number;
}

interface FaultRunLike {
  id: string;
  experimentKey: FaultExperimentKey;
  name: string;
  status: string;
  startedAt: string | null;
  expiresAt: string | null;
  endedAt: string | null;
  resultSummary?: {
    baseline?: FaultMetricSnapshotLike;
    postExperiment?: FaultMetricSnapshotLike;
    recoveryCheck?: {
      passed?: boolean;
      faultCleared?: boolean;
      summary?: string;
    };
  };
}

interface FaultCatalogApiResponse {
  config: {
    enabled: boolean;
    allowed: boolean;
    blockReason: string | null;
    limits: { maxDurationSeconds: number; maxActiveRuns: number };
    killSwitch: { active: boolean };
    activeRunCount: number;
  };
  catalog: FaultExperimentCatalogItem[];
  activeFaults: ActiveFaultStateEntry[];
  runs: FaultRunLike[];
}

export interface FailurePreset {
  id: string;
  question: string;
  experimentKey: FaultExperimentKey;
  severityLabel: string;
  mechanismBadge: string;
  focusNodeIds: string[];
  defaultParameters: Record<string, unknown>;
  latencyOptions?: number[];
  recommendedProbe: VisualizerProbeAction;
  recommendedProbeLabel: string;
  whatYouWillSee: string[];
  whyItHappens: string;
  howSystemRecovers: string;
}

const BEGINNER_FAILURE_PRESETS: FailurePreset[] = [
  {
    id: 'redis_down',
    question: 'What happens if Redis caching becomes unavailable?',
    experimentKey: 'redis_cache_unavailable',
    severityLabel: 'Cache Layer Fail-Open',
    mechanismBadge: 'Application Cache Bypass',
    focusNodeIds: ['u:api', 'u:redis', 'u:postgres'],
    defaultParameters: { scope: 'all', latencyMs: 0 },
    recommendedProbe: 'redis_cache_lookup',
    recommendedProbeLabel: 'Run Customer Lookup Twice',
    whatYouWillSee: [
      'Redis cache checks throw/bypass instead of serving hits.',
      'API service gracefully falls back to PostgreSQL ("fail-open").',
      'Database load rises, API response latency increases, while requests keep succeeding.',
    ],
    whyItHappens:
      'Well-designed cache-aside code treats Redis as an accelerator, never as the sole source of truth.',
    howSystemRecovers:
      'Once stopped, Redis resumes accepting SET/GET calls and subsequent reads repopulate keys with TTL.',
  },
  {
    id: 'postgres_slow',
    question: 'What happens when PostgreSQL becomes slow?',
    experimentKey: 'db_query_delay',
    severityLabel: 'Database Saturation',
    mechanismBadge: 'Application ORM Query Delay',
    focusNodeIds: ['u:api', 'u:postgres', 'u:outbox', 'u:bullmq'],
    defaultParameters: { delayMs: 800 },
    latencyOptions: [300, 800, 1500, 2500],
    recommendedProbe: 'postgres_indexed_lookup',
    recommendedProbeLabel: 'Run Slow DB Lookup Probe',
    whatYouWillSee: [
      'Every Prisma query waits for the injected application-level query delay.',
      'API request p95 latency spikes proportionally and DB queries hold connections longer.',
      'Async queues (RabbitMQ / Kafka / BullMQ) decouple background work from caller timeouts.',
    ],
    whyItHappens:
      'Synchronous HTTP endpoints cannot return until their SQL query finishes; slow DB queries consume pool connections.',
    howSystemRecovers:
      'Clearing the delay restores sub-20ms query execution immediately and frees active DB connections.',
  },
  {
    id: 'rabbitmq_consumer_paused',
    question: 'What happens when a RabbitMQ consumer stops or pauses?',
    experimentKey: 'rabbitmq_consumer_paused',
    severityLabel: 'Backlog Buildup (Queue Durability)',
    mechanismBadge: 'Consumer Pause',
    focusNodeIds: ['u:outbox', 'u:rabbitmq', 'u:api'],
    defaultParameters: {},
    recommendedProbe: 'rabbitmq_topic_routing',
    recommendedProbeLabel: 'Publish 2 Events to RabbitMQ',
    whatYouWillSee: [
      'Outbox Relay continues publishing events safely to RabbitMQ exchanges.',
      'Ready messages accumulate in queues instead of being processed.',
      'Zero messages are lost — RabbitMQ buffers the backlog until the consumer returns.',
    ],
    whyItHappens:
      'Message brokers decouple producer speed from consumer availability using durable queues and manual ACK.',
    howSystemRecovers:
      'Resuming the consumer immediately drains the waiting Ready backlog and persists inbox/audit state.',
  },
  {
    id: 'partial_delivery_failure',
    question: 'What happens if a RabbitMQ / Email worker throws repeated errors?',
    experimentKey: 'partial_message_failure',
    severityLabel: 'Retry -> Dead Letter Queue',
    mechanismBadge: 'Consumer Error & DLQ Routing',
    focusNodeIds: ['u:rabbitmq', 'u:bullmq'],
    defaultParameters: { failAttemptsBeforeSuccess: 3 },
    recommendedProbe: 'rabbitmq_topic_routing',
    recommendedProbeLabel: 'Trigger Worker Message',
    whatYouWillSee: [
      'The first delivery fails -> consumer NACKs and broker routes via retry/backoff.',
      'After repeated failures exceed retry threshold, message moves to Dead Letter Queue (DLQ).',
      'DLQ prevents poison-pill messages from infinitely blocking other healthy deliveries.',
    ],
    whyItHappens:
      'Automatic retries handle transient glitches, while DLQs isolate persistent failures for human inspection.',
    howSystemRecovers:
      'Stopping the failure allows healthy processing; DLQ messages remain safe for inspection or replay.',
  },
  {
    id: 'kafka_consumer_paused',
    question: 'What happens when a Kafka consumer falls behind (Consumer Lag)?',
    experimentKey: 'kafka_consumer_paused',
    severityLabel: 'Lag Spikes Without Data Loss',
    mechanismBadge: 'Kafka Consumer Pause',
    focusNodeIds: ['u:outbox', 'u:kafka', 'u:postgres'],
    defaultParameters: {},
    recommendedProbe: 'kafka_partition_produce',
    recommendedProbeLabel: 'Produce Keyed Kafka Events',
    whatYouWillSee: [
      'New records keep appending cleanly to Kafka Partitions and High Watermark rises.',
      'Committed offset freezes while consumer is paused, so Consumer Lag increases.',
      'CRM Ticket API stays 100% healthy because Kafka completely isolates analytics reads.',
    ],
    whyItHappens:
      'Kafka stores an immutable partition log on disk. Slow consumers simply lag behind without blocking producers.',
    howSystemRecovers:
      'When resumed, the consumer catches up from its exact last committed offset and lag drops to 0.',
  },
  {
    id: 'bullmq_worker_paused',
    question: 'What happens when a BullMQ worker stops while SLA / email jobs pile up?',
    experimentKey: 'bullmq_worker_paused',
    severityLabel: 'Job Queue Backlog in Redis',
    mechanismBadge: 'Worker Pause',
    focusNodeIds: ['u:api', 'u:bullmq', 'u:redis'],
    defaultParameters: {},
    recommendedProbe: 'bullmq_demo_job',
    recommendedProbeLabel: 'Queue Immediate + Delayed Job',
    whatYouWillSee: [
      'API keeps accepting user actions and saving BullMQ jobs cleanly in Redis.',
      'BullMQ Waiting and Delayed counts accumulate while Active stays 0.',
      'Scheduled timers remain intact in Redis sorted sets until workers return.',
    ],
    whyItHappens:
      'Separating enqueueing (API) from execution (Worker) means user requests stay fast even during worker deploys or outages.',
    howSystemRecovers:
      'Resuming the worker processes Waiting and expired Delayed jobs smoothly in order.',
  },
];

const BASELINE_WORKLOADS: Array<{
  id: string;
  label: string;
  probe: VisualizerProbeAction;
  description: string;
}> = [
  {
    id: 'cache_read',
    label: 'Catalog / Customer Read Caching',
    probe: 'redis_cache_lookup',
    description: 'Warm Redis cache & capture baseline DB/Cache latency.',
  },
  {
    id: 'ticket_pipeline',
    label: 'Order / Ticket Event Pipeline',
    probe: 'ticket_full_flow',
    description: 'Run full end-to-end PG -> Outbox -> RabbitMQ & Kafka + BullMQ baseline.',
  },
  {
    id: 'background_jobs',
    label: 'Background Jobs & SLA Queue',
    probe: 'bullmq_demo_job',
    description: 'Capture healthy BullMQ Waiting/Delayed baseline before injecting worker faults.',
  },
];

interface FailureLabPanelProps {
  snapshot: VisualizerTopologySnapshot | null;
  onRunProbe: (action: VisualizerProbeAction, options?: { delayMs?: number; count?: number }) => Promise<void>;
  onFocusNodesChange?: (nodeIds: string[]) => void;
  onRefreshSnapshot: () => Promise<void>;
  probingAction: VisualizerProbeAction | null;
  preferredPresetId?: string | null;
}

function fmtNum(val: number | undefined | null, suffix = ''): string {
  if (typeof val !== 'number' || Number.isNaN(val)) return 'Unavailable';
  return `${Math.round(val * 100) / 100}${suffix}`;
}

export function FailureLabPanel({
  snapshot,
  onRunProbe,
  onFocusNodesChange,
  onRefreshSnapshot,
  probingAction,
  preferredPresetId,
}: FailureLabPanelProps) {
  const [catalogData, setCatalogData] = useState<FaultCatalogApiResponse | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    preferredPresetId && BEGINNER_FAILURE_PRESETS.some((p) => p.id === preferredPresetId)
      ? preferredPresetId
      : BEGINNER_FAILURE_PRESETS[0]!.id,
  );
  const [selectedWorkloadId, setSelectedWorkloadId] = useState<string>(BASELINE_WORKLOADS[0]!.id);
  const [latencyOverride, setLatencyOverride] = useState<number>(800);
  const [durationSeconds, setDurationSeconds] = useState<number>(45);
  const [baselineSnapshot, setBaselineSnapshot] = useState<FaultMetricSnapshotLike | null>(null);
  const [baselineTopology, setBaselineTopology] = useState<VisualizerTopologySnapshot | null>(null);
  const [activeRun, setActiveRun] = useState<FaultRunLike | null>(null);
  const [busyAction, setBusyAction] = useState<'baseline' | 'inject' | 'recover' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedPreset =
    BEGINNER_FAILURE_PRESETS.find((p) => p.id === selectedPresetId) ?? BEGINNER_FAILURE_PRESETS[0]!;
  const selectedWorkload =
    BASELINE_WORKLOADS.find((w) => w.id === selectedWorkloadId) ?? BASELINE_WORKLOADS[0]!;

  const applyCatalogResponse = useCallback((payload: FaultCatalogApiResponse) => {
    setCatalogData(payload);
    const running = payload.runs.find((r) => r.status === 'RUNNING') ?? null;
    if (running) {
      setActiveRun(running);
      if (running.resultSummary?.baseline) {
        setBaselineSnapshot((prev) => prev ?? running.resultSummary?.baseline ?? null);
      }
    }
    setErrorMsg(null);
  }, []);

  const fetchCatalog = useCallback(async () => {
    try {
      const res = await apiFetch<FaultCatalogApiResponse>('/platform/fault-experiments/catalog');
      applyCatalogResponse(res.data);
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to reach Fault Experiments API.');
    } finally {
      setLoadingCatalog(false);
    }
  }, [applyCatalogResponse]);

  useEffect(() => {
    let active = true;
    void apiFetch<FaultCatalogApiResponse>('/platform/fault-experiments/catalog')
      .then((res) => {
        if (active) applyCatalogResponse(res.data);
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(
            err instanceof ApiClientError ? err.message : 'Unable to reach Fault Experiments API.',
          );
        }
      })
      .finally(() => {
        if (active) setLoadingCatalog(false);
      });
    return () => {
      active = false;
    };
  }, [applyCatalogResponse]);

  useEffect(() => {
    onFocusNodesChange?.(selectedPreset.focusNodeIds);
  }, [onFocusNodesChange, selectedPreset]);

  const handleCaptureBaseline = async () => {
    setBusyAction('baseline');
    setErrorMsg(null);
    try {
      await onRunProbe(selectedWorkload.probe);
      await onRefreshSnapshot();
      await fetchCatalog();
      setBaselineTopology(snapshot);
      if (snapshot) {
        setBaselineSnapshot({
          capturedAt: new Date().toISOString(),
          apiRps1m: snapshot.apiMetrics?.rps1m,
          apiP95Ms: snapshot.apiMetrics?.p95Ms,
          apiErrorRatePercent: snapshot.apiMetrics?.errorRatePercent,
          dbQueriesTotal: snapshot.apiMetrics?.dbOperationsTotal,
          cacheHits: snapshot.redis.cacheStats.hits,
          cacheMisses: snapshot.redis.cacheStats.misses,
          bullmqWaiting: snapshot.bullmq.queues.reduce((acc, q) => acc + q.counts.waiting, 0),
          bullmqDelayed: snapshot.bullmq.queues.reduce((acc, q) => acc + q.counts.delayed, 0),
          bullmqFailed: snapshot.bullmq.queues.reduce((acc, q) => acc + q.counts.failed, 0),
        });
      }
      setStatusMessage(
        `Captured clean baseline using "${selectedWorkload.label}". Now inject a failure below to observe what changes.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Baseline capture failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInjectFault = async () => {
    setBusyAction('inject');
    setErrorMsg(null);
    try {
      const params = {
        ...selectedPreset.defaultParameters,
        ...(selectedPreset.latencyOptions ? { delayMs: latencyOverride } : {}),
      };
      const maxDur = catalogData?.config.limits.maxDurationSeconds ?? 120;
      const clampedDuration = Math.min(Math.max(10, durationSeconds), maxDur);
      const res = await apiFetch<FaultRunLike>(
        `/platform/fault-experiments/${selectedPreset.experimentKey}/start`,
        {
          method: 'POST',
          body: JSON.stringify({
            durationSeconds: clampedDuration,
            hypothesis: selectedPreset.question,
            parameters: params,
          }),
        },
      );
      setActiveRun(res.data);
      if (!baselineSnapshot && res.data.resultSummary?.baseline) {
        setBaselineSnapshot(res.data.resultSummary.baseline);
      }
      if (!baselineTopology && snapshot) {
        setBaselineTopology(snapshot);
      }
      // Run the matching workload probe immediately so the learner watches real fault behavior live
      await onRunProbe(selectedPreset.recommendedProbe);
      await onRefreshSnapshot();
      await fetchCatalog();
      setStatusMessage(
        `Fault active (${selectedPreset.mechanismBadge}). Running "${selectedPreset.recommendedProbeLabel}" — watch canvas & comparison table below.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Could not start fault injection.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreAndVerify = async () => {
    setBusyAction('recover');
    setErrorMsg(null);
    try {
      if (activeRun && activeRun.status === 'RUNNING') {
        const stopped = await apiFetch<FaultRunLike>(
          `/platform/fault-experiments/${activeRun.id}/stop`,
          {
            method: 'POST',
            body: JSON.stringify({ reason: 'Restored cleanly from Beginner Failure Lab' }),
          },
        );
        const verified = await apiFetch<FaultRunLike>(
          `/platform/fault-experiments/runs/${stopped.data.id}/verify`,
          { method: 'POST' },
        );
        setActiveRun(verified.data);
      } else {
        await apiFetch('/platform/fault-experiments/kill-switch', {
          method: 'POST',
          body: JSON.stringify({ active: true, reason: 'Emergency restore from Failure Lab' }),
        });
        await apiFetch('/platform/fault-experiments/kill-switch', {
          method: 'POST',
          body: JSON.stringify({ active: false, reason: 'Ready for next learning experiment' }),
        });
      }
      await onRunProbe(selectedPreset.recommendedProbe);
      await onRefreshSnapshot();
      await fetchCatalog();
      setStatusMessage('System fault cleared and post-recovery traffic verified cleanly.');
    } catch (err) {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Recovery step encountered an error.');
    } finally {
      setBusyAction(null);
    }
  };

  const activeFaultKeys = new Set((catalogData?.activeFaults ?? []).map((f) => f.experimentKey));
  const isFaultLive = activeFaultKeys.size > 0 || activeRun?.status === 'RUNNING';

  const currentBullWaiting = snapshot
    ? snapshot.bullmq.queues.reduce((acc, q) => acc + q.counts.waiting, 0)
    : undefined;
  const currentBullFailed = snapshot
    ? snapshot.bullmq.queues.reduce((acc, q) => acc + q.counts.failed, 0)
    : undefined;
  const currentKafkaLag = snapshot
    ? snapshot.kafka.topics.reduce(
        (acc, t) => acc + t.partitions.reduce((pAcc, p) => pAcc + p.lag, 0),
        0,
      )
    : undefined;
  const baseKafkaLag = baselineTopology
    ? baselineTopology.kafka.topics.reduce(
        (acc, t) => acc + t.partitions.reduce((pAcc, p) => pAcc + p.lag, 0),
        0,
      )
    : undefined;

  return (
    <div className="space-y-4" data-testid="failure-lab-panel">
      {/* Step 1: Choose Normal Baseline */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
              Step 1 — Capture Healthy Normal Baseline
            </h3>
            <p className="text-[11px] text-slate-500">
              Before breaking a component, run a quick baseline so you can compare Normal vs Failed metrics side by side.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busyAction !== null || probingAction !== null}
            onClick={handleCaptureBaseline}
            data-testid="failure-lab-baseline-btn"
          >
            <Activity className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
            {busyAction === 'baseline' ? 'Capturing Baseline...' : 'Run & Capture Normal Baseline'}
          </Button>
        </div>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
          {BASELINE_WORKLOADS.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => setSelectedWorkloadId(w.id)}
              className={cn(
                'rounded-md border p-2 text-left text-[11px] transition-colors',
                selectedWorkloadId === w.id
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-950'
                  : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100',
              )}
            >
              <p className="font-semibold">{w.label}</p>
              <p className="mt-0.5 text-[10.5px] text-slate-500">{w.description}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Step 2: What would you like to break? */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
              Step 2 — &ldquo;What would you like to break?&rdquo;
            </h3>
            <p className="text-[11px] text-slate-500">
              Pick any plain-English failure scenario. All injections are safely bounded and non-destructive.
            </p>
          </div>
          {isFaultLive && (
            <Badge variant="danger" className="animate-pulse">
              FAULT ACTIVE
            </Badge>
          )}
        </div>

        <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {BEGINNER_FAILURE_PRESETS.map((preset) => {
            const activeHere = activeFaultKeys.has(preset.experimentKey);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setSelectedPresetId(preset.id);
                  if (preset.latencyOptions?.length) {
                    setLatencyOverride(Number(preset.defaultParameters.delayMs ?? preset.latencyOptions[0]));
                  }
                }}
                data-testid={`failure-preset-${preset.id}`}
                className={cn(
                  'rounded-md border p-2.5 text-left transition-all',
                  selectedPresetId === preset.id
                    ? 'border-rose-500 bg-rose-50/70 ring-1 ring-rose-300'
                    : 'border-slate-200 bg-white hover:bg-slate-50',
                )}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <span className="text-xs font-semibold text-slate-900">{preset.question}</span>
                  {activeHere && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-rose-600" />
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <Badge variant="warning" className="text-[9.5px]">
                    {preset.mechanismBadge}
                  </Badge>
                  <Badge variant="default" className="text-[9.5px]">
                    {preset.severityLabel}
                  </Badge>
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Preset Controls */}
        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">{selectedPreset.question}</p>
              <p className="text-[11px] text-slate-600">{selectedPreset.whyItHappens}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedPreset.latencyOptions && (
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                  Delay:
                  <select
                    value={latencyOverride}
                    onChange={(e) => setLatencyOverride(Number(e.target.value))}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    {selectedPreset.latencyOptions.map((ms) => (
                      <option key={ms} value={ms}>
                        {ms} ms
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                Auto-Expire:
                <select
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(Number(e.target.value))}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value={25}>25s</option>
                  <option value={45}>45s</option>
                  <option value={90}>90s</option>
                </select>
              </label>
              {!isFaultLive ? (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busyAction !== null || Boolean(catalogData && !catalogData.config.allowed)}
                  onClick={handleInjectFault}
                  data-testid="failure-lab-inject-btn"
                >
                  <Flame className="mr-1.5 h-3.5 w-3.5" />
                  {busyAction === 'inject' ? 'Injecting Fault...' : 'Inject Failure & Run Traffic'}
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={probingAction !== null}
                    onClick={() => void onRunProbe(selectedPreset.recommendedProbe)}
                  >
                    <Play className="mr-1 h-3 w-3" />
                    {selectedPreset.recommendedProbeLabel}
                  </Button>
                  <Button
                    size="sm"
                    variant="default"
                    className="bg-emerald-600 hover:bg-emerald-700"
                    disabled={busyAction !== null}
                    onClick={handleRestoreAndVerify}
                    data-testid="failure-lab-recover-btn"
                  >
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                    {busyAction === 'recover' ? 'Restoring...' : 'Restore Normal & Verify Recovery'}
                  </Button>
                </>
              )}
            </div>
          </div>

          {catalogData && !catalogData.config.allowed && (
            <div className="mt-2 flex items-center gap-1.5 rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{catalogData.config.blockReason ?? 'Fault injection is currently disabled in this environment.'}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mt-2 flex items-center gap-1.5 rounded border border-rose-300 bg-rose-50 p-2 text-[11px] text-rose-900">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {statusMessage && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded border border-indigo-200 bg-indigo-50 p-2 text-[11px] text-indigo-950">
              <span>{statusMessage}</span>
              <button
                type="button"
                onClick={() => void fetchCatalog()}
                className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline"
              >
                <RefreshCw className="h-3 w-3" /> Refresh
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Step 3: Measured Normal vs With Failure Comparison + Causal Outcome */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div
          className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-xs"
          data-testid="failure-impact-table"
        >
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
            Measured Impact Comparison (Normal vs Live State)
          </h4>
          <p className="mb-2 text-[10.5px] text-slate-500">
            Only real measured Prometheus/Prisma/Redis/BullMQ/Kafka metrics are shown below; unmeasured fields display Unavailable.
          </p>
          <div className="overflow-x-auto rounded border border-slate-200">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-1.5 text-left">Measured Signal</th>
                  <th className="px-2.5 py-1.5 text-right">Normal Baseline</th>
                  <th className="px-2.5 py-1.5 text-right">Live / Under Fault</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="px-2.5 py-1.5 font-medium text-slate-800">API p95 Latency</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">{fmtNum(baselineSnapshot?.apiP95Ms, ' ms')}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-indigo-700">
                    {fmtNum(snapshot?.apiMetrics?.p95Ms, ' ms')}
                  </td>
                </tr>
                <tr>
                  <td className="px-2.5 py-1.5 font-medium text-slate-800">API Error Rate</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">{fmtNum(baselineSnapshot?.apiErrorRatePercent, '%')}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">{fmtNum(snapshot?.apiMetrics?.errorRatePercent, '%')}</td>
                </tr>
                <tr>
                  <td className="px-2.5 py-1.5 font-medium text-slate-800">PostgreSQL Active Conns</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">
                    {fmtNum(baselineTopology?.postgres?.activeConnections)}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono">
                    {fmtNum(snapshot?.postgres?.activeConnections)}
                  </td>
                </tr>
                <tr>
                  <td className="px-2.5 py-1.5 font-medium text-slate-800">Redis Cache Hits / Misses</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">
                    {baselineSnapshot?.cacheHits !== undefined
                      ? `${baselineSnapshot.cacheHits} / ${baselineSnapshot.cacheMisses ?? 0}`
                      : 'Unavailable'}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono">
                    {snapshot ? `${snapshot.redis.cacheStats.hits} / ${snapshot.redis.cacheStats.misses}` : 'Unavailable'}
                  </td>
                </tr>
                <tr>
                  <td className="px-2.5 py-1.5 font-medium text-slate-800">BullMQ Waiting / Failed</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">
                    {baselineSnapshot?.bullmqWaiting !== undefined
                      ? `${baselineSnapshot.bullmqWaiting} / ${baselineSnapshot.bullmqFailed ?? 0}`
                      : 'Unavailable'}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono">
                    {currentBullWaiting !== undefined
                      ? `${currentBullWaiting} / ${currentBullFailed ?? 0}`
                      : 'Unavailable'}
                  </td>
                </tr>
                <tr>
                  <td className="px-2.5 py-1.5 font-medium text-slate-800">Kafka Consumer Lag (Total)</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">{fmtNum(baseKafkaLag)}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">{fmtNum(currentKafkaLag)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {loadingCatalog && <p className="mt-2 text-[10.5px] text-slate-400">Syncing fault catalog...</p>}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-xs text-[11.5px]">
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
            Expected Causal Chain &amp; Recovery Verification
          </h4>
          <ul className="mt-2 space-y-1.5 text-slate-700">
            {selectedPreset.whatYouWillSee.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-rose-100 text-[10px] font-bold text-rose-700">
                  {idx + 1}
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 rounded border border-emerald-200 bg-emerald-50/70 p-2.5 text-emerald-950">
            <div className="flex items-center gap-1.5 font-semibold">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>How Recovery Works</span>
            </div>
            <p className="mt-1 text-[11px]">{selectedPreset.howSystemRecovers}</p>
          </div>
          {activeRun?.resultSummary?.recoveryCheck && (
            <div className="mt-2 flex items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2 text-[11px]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                <strong>Verified:</strong>{' '}
                {activeRun.resultSummary.recoveryCheck.summary ??
                  (activeRun.resultSummary.recoveryCheck.faultCleared ? 'Fault cleared cleanly.' : 'Recovery recorded.')}
              </span>
            </div>
          )}
          {activeRun?.status === 'RUNNING' && (
            <div className="mt-2 flex items-center justify-end">
              <Button
                size="sm"
                variant="outline"
                disabled={busyAction !== null}
                onClick={handleRestoreAndVerify}
              >
                <Square className="mr-1 h-3 w-3 fill-rose-600 text-rose-600" />
                Stop Active Fault Now
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
