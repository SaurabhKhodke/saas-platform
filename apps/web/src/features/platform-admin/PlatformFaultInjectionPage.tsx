import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Layers,
  OctagonAlert,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import type {
  ActiveFaultStateEntry,
  FaultExperimentCatalogItem,
  FaultExperimentKey,
  FaultExperimentStatus,
} from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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
import { Textarea } from '@/components/ui/textarea';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';

interface FaultEffectiveConfig {
  enabled: boolean;
  allowed: boolean;
  blockReason: string | null;
  environment: string;
  allowedEnvironments: string[];
  limits: {
    maxDurationSeconds: number;
    maxActiveRuns: number;
  };
  killSwitch: {
    active: boolean;
    source: string;
    reason?: string;
    updatedAt?: string;
  };
  activeRunCount: number;
}

interface MetricSnapshot {
  capturedAt?: string;
  apiRps1m?: number;
  apiP95Ms?: number;
  apiErrorRatePercent?: number;
  apiTotalRequests?: number;
  dbQueriesTotal?: number;
  cacheErrors?: number;
  cacheHits?: number;
  outboxPending?: number;
  outboxPublished?: number;
  bullmqWaiting?: number;
  bullmqDelayed?: number;
  notificationsSent?: number;
  notificationsFailed?: number;
}

interface FaultRunRecord {
  id: string;
  experimentKey: FaultExperimentKey;
  name: string;
  hypothesis: string;
  environment: string;
  status: FaultExperimentStatus;
  targetComponent: string;
  durationSeconds: number;
  maxDurationSeconds: number;
  parameters: Record<string, unknown>;
  isSeededDemo: boolean;
  abortReason: string | null;
  startedAt: string | null;
  expiresAt: string | null;
  endedAt: string | null;
  createdAt: string;
  simulationRun: {
    id: string;
    name: string;
    scenario: string;
    status: string;
  } | null;
  initiatedByUser?: {
    email: string;
    firstName: string;
    lastName: string;
  };
  resultSummary: {
    terminationMode?: string;
    baseline?: MetricSnapshot;
    postExperiment?: MetricSnapshot;
    recoveryCheck?: {
      passed?: boolean;
      faultCleared?: boolean;
      verifiedAt?: string;
      summary?: string;
      deltas?: Record<string, number>;
    };
    note?: string;
  };
}

interface FaultCatalogResponse {
  config: FaultEffectiveConfig;
  catalog: FaultExperimentCatalogItem[];
  activeFaults: ActiveFaultStateEntry[];
  runs: FaultRunRecord[];
}

interface FaultRunDetailResponse {
  run: FaultRunRecord;
  audits: Array<{
    id: string;
    action: string;
    summary: string;
    createdAt: string;
    actorUser: { email: string } | null;
  }>;
}

interface SimulationOption {
  id: string;
  name: string;
  scenario: string;
  status: string;
}

function getStatusBadgeVariant(status: FaultExperimentStatus) {
  switch (status) {
    case 'RUNNING':
      return 'danger';
    case 'COMPLETED':
      return 'success';
    case 'EXPIRED':
      return 'info';
    case 'STOPPING':
    case 'SCHEDULED':
      return 'warning';
    case 'FAILED':
    case 'REJECTED':
      return 'danger';
    default:
      return 'default';
  }
}

function buildDefaultParamState(item: FaultExperimentCatalogItem): Record<string, string | number> {
  const obj: Record<string, string | number> = {};
  for (const p of item.parameters) {
    obj[p.key] = p.defaultValue;
  }
  return obj;
}

export function PlatformFaultInjectionPage() {
  const [data, setData] = useState<FaultCatalogResponse | null>(null);
  const [simulations, setSimulations] = useState<SimulationOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<FaultExperimentKey>('redis_cache_unavailable');
  const [durationSeconds, setDurationSeconds] = useState<number>(45);
  const [hypothesis, setHypothesis] = useState<string>('');
  const [simulationRunId, setSimulationRunId] = useState<string>('');
  const [paramValues, setParamValues] = useState<Record<string, string | number>>({});

  const [startConfirmOpen, setStartConfirmOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [killConfirmOpen, setKillConfirmOpen] = useState(false);
  const [killSubmitting, setKillSubmitting] = useState(false);
  const [verifyingRunId, setVerifyingRunId] = useState<string | null>(null);

  const [selectedRunDetail, setSelectedRunDetail] = useState<FaultRunDetailResponse | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const formInitializedRef = useRef(false);

  const loadCatalog = useCallback(async () => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<FaultCatalogResponse>('/platform/fault-experiments/catalog')
      .then(async (res) => {
        if (!active) return;
        setData(res.data);
        setError(null);

        if (!formInitializedRef.current && res.data.catalog.length > 0) {
          formInitializedRef.current = true;
          const defaultItem =
            res.data.catalog.find((c) => c.key === 'redis_cache_unavailable') ?? res.data.catalog[0]!;
          setSelectedKey(defaultItem.key);
          setHypothesis(defaultItem.hypothesisTemplate);
          setParamValues(buildDefaultParamState(defaultItem));
          setDurationSeconds(
            Math.min(
              defaultItem.defaultDurationSeconds,
              defaultItem.maxDurationSeconds,
              res.data.config.limits.maxDurationSeconds,
            ),
          );
        }

        const targetRunId = selectedRunId ?? res.data.runs[0]?.id ?? null;
        if (targetRunId) {
          const detailRes = await apiFetch<FaultRunDetailResponse>(
            `/platform/fault-experiments/runs/${targetRunId}`,
          ).catch(() => null);
          if (active && detailRes) {
            setSelectedRunDetail(detailRes.data);
          }
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiClientError ? err.message : 'Unable to load Fault Injection Lab.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    apiFetch<{ runs: SimulationOption[] }>('/platform/simulations')
      .then((res) => {
        if (active) {
          setSimulations(res.data.runs.slice(0, 12));
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [reloadNonce, selectedRunId]);

  const hasActiveRun = useMemo(
    () => Boolean(data && (data.activeFaults.length > 0 || data.config.activeRunCount > 0)),
    [data],
  );

  // Poll every 2s while an experiment is active, and update countdown clock every 1s
  useEffect(() => {
    if (!hasActiveRun) return;
    const pollId = setInterval(() => setReloadNonce((n) => n + 1), 2000);
    const clockId = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      clearInterval(pollId);
      clearInterval(clockId);
    };
  }, [hasActiveRun]);

  const selectedCatalogItem = useMemo(() => {
    if (!data || data.catalog.length === 0) return null;
    return data.catalog.find((c) => c.key === selectedKey) ?? data.catalog[0]!;
  }, [data, selectedKey]);

  const handleSelectCatalog = (item: FaultExperimentCatalogItem) => {
    setSelectedKey(item.key);
    const maxCap = data
      ? Math.min(item.maxDurationSeconds, data.config.limits.maxDurationSeconds)
      : item.maxDurationSeconds;
    setDurationSeconds(Math.min(item.defaultDurationSeconds, maxCap));
    setHypothesis(item.hypothesisTemplate);
    setParamValues(buildDefaultParamState(item));
  };

  const handleSelectRun = async (runId: string) => {
    setSelectedRunId(runId);
    try {
      const res = await apiFetch<FaultRunDetailResponse>(
        `/platform/fault-experiments/runs/${runId}`,
      );
      setSelectedRunDetail(res.data);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Unable to load experiment detail.');
    }
  };

  const handleStartExperiment = async () => {
    if (!selectedCatalogItem) return;
    setStarting(true);
    try {
      const parsedParams: Record<string, unknown> = {};
      for (const def of selectedCatalogItem.parameters) {
        const val = paramValues[def.key] ?? def.defaultValue;
        parsedParams[def.key] =
          def.type === 'number' || def.key === 'failAttemptsBeforeSuccess'
            ? Number(val)
            : String(val);
      }

      const res = await apiFetch<FaultRunRecord>(
        `/platform/fault-experiments/${selectedCatalogItem.key}/start`,
        {
          method: 'POST',
          body: JSON.stringify({
            durationSeconds,
            hypothesis: hypothesis.trim(),
            simulationRunId: simulationRunId || null,
            parameters: parsedParams,
          }),
        },
      );
      toast.success(`Started "${selectedCatalogItem.name}" (${durationSeconds}s auto-expiry).`);
      setStartConfirmOpen(false);
      await loadCatalog();
      await handleSelectRun(res.data.id);
    } catch (err) {
      toast.error(
        err instanceof ApiClientError ? err.message : 'Failed to start fault experiment.',
      );
    } finally {
      setStarting(false);
    }
  };

  const handleStopRun = async (runId: string) => {
    try {
      const res = await apiFetch<FaultRunRecord>(`/platform/fault-experiments/${runId}/stop`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Stopped manually from Fault Injection Lab UI' }),
      });
      toast.success(`Stopped "${res.data.name}" and captured recovery metrics.`);
      await loadCatalog();
      await handleSelectRun(runId);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Unable to stop fault experiment.');
    }
  };

  const handleVerifyRecovery = async (runId: string) => {
    setVerifyingRunId(runId);
    try {
      await apiFetch<FaultRunRecord>(`/platform/fault-experiments/runs/${runId}/verify`, {
        method: 'POST',
      });
      toast.success('Post-experiment recovery snapshot verified and audited.');
      await loadCatalog();
      await handleSelectRun(runId);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Recovery verification failed.');
    } finally {
      setVerifyingRunId(null);
    }
  };

  const handleToggleKillSwitch = async (active: boolean) => {
    setKillSubmitting(true);
    try {
      await apiFetch('/platform/fault-experiments/kill-switch', {
        method: 'POST',
        body: JSON.stringify({
          active,
          reason: active
            ? 'Emergency fault lock triggered via Control Center UI'
            : 'Emergency fault lock cleared via Control Center UI',
        }),
      });
      toast.success(
        active
          ? 'Emergency fault kill switch activated; all experiments stopped.'
          : 'Emergency fault kill switch cleared.',
      );
      setKillConfirmOpen(false);
      await loadCatalog();
      if (selectedRunDetail) {
        await handleSelectRun(selectedRunDetail.run.id);
      }
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Unable to update kill switch.');
    } finally {
      setKillSubmitting(false);
    }
  };

  if (loading) {
    return <LoadingState label="Loading Fault Injection Lab..." />;
  }

  if (error || !data) {
    return <ErrorState message={error ?? 'No fault injection data available.'} onRetry={loadCatalog} />;
  }

  const effectiveMaxDuration = selectedCatalogItem
    ? Math.min(selectedCatalogItem.maxDurationSeconds, data.config.limits.maxDurationSeconds)
    : data.config.limits.maxDurationSeconds;

  return (
    <div className="space-y-6">
      {/* Header & Target Environment Guardrail */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Zap className="h-5 w-5 text-amber-600" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Fault Injection & Resilience Lab
            </h1>
            <Badge
              variant={
                data.config.environment.toLowerCase() === 'production' ? 'danger' : 'warning'
              }
            >
              Target Env: {data.config.environment.toUpperCase()}
            </Badge>
            <Badge variant={data.config.allowed ? 'success' : 'danger'}>
              {data.config.allowed ? 'Non-Prod Controls Ready' : 'Locked / Blocked'}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Allowlisted, time-bounded failure experiments with automatic expiry, emergency kill switch,
            baseline/post comparisons, and audited recovery verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadCatalog()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Refresh
          </Button>
          {data.config.killSwitch.active ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={data.config.killSwitch.source === 'env' || killSubmitting}
              onClick={() => void handleToggleKillSwitch(false)}
            >
              <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
              Clear Fault Kill Switch
            </Button>
          ) : (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => setKillConfirmOpen(true)}
            >
              <OctagonAlert className="mr-1.5 h-3.5 w-3.5" />
              Emergency Fault Kill Switch
            </Button>
          )}
        </div>
      </div>

      {/* Block / Safety Banner */}
      {(!data.config.allowed || data.config.killSwitch.active) && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>
            <p className="font-semibold">
              {data.config.killSwitch.active
                ? 'Emergency Fault Kill Switch Active'
                : 'Fault Injection Lab Guardrails Engaged'}
            </p>
            <p className="mt-0.5 text-xs text-red-700">
              {data.config.blockReason ??
                'New experiments cannot start until FAULT_INJECTION_ENABLED=true in a non-production environment and the kill switch is cleared.'}
            </p>
          </div>
        </div>
      )}

      {/* KPI Guardrail Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Target Environment</CardDescription>
            <CardTitle className="text-xl uppercase">{data.config.environment}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Allowed: {data.config.allowedEnvironments.join(', ')} (production permanently blocked)
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Active Faults</CardDescription>
            <CardTitle className="text-xl tabular-nums">
              {data.activeFaults.length} / {data.config.limits.maxActiveRuns}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Concurrent active experiment cap enforced server-side
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Max Experiment Duration</CardDescription>
            <CardTitle className="text-xl tabular-nums">
              {data.config.limits.maxDurationSeconds}s
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Auto-expiry sweeper + per-process TTL self-neutralization
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Emergency Kill Switch</CardDescription>
            <CardTitle className="text-xl">
              {data.config.killSwitch.active ? 'ENGAGED' : 'READY'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Source: {data.config.killSwitch.source}
          </CardContent>
        </Card>
      </div>

      {/* Currently Running Faults */}
      {data.activeFaults.length > 0 && (
        <Card className="border-red-300 bg-red-50/40">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-red-600" aria-hidden />
                <CardTitle className="text-base text-red-900">
                  Active Fault Experiments ({data.activeFaults.length})
                </CardTitle>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  to="/platform/live-traffic"
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Activity className="h-3.5 w-3.5 text-indigo-600" />
                  Observe Live Traffic
                </Link>
                <Link
                  to="/platform/queues"
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Layers className="h-3.5 w-3.5 text-indigo-600" />
                  Inspect Queue Depth
                </Link>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.activeFaults.map((fault) => {
              const remainingSec = Math.max(
                0,
                Math.ceil((Date.parse(fault.expiresAt) - nowMs) / 1000),
              );
              return (
                <div
                  key={fault.runId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-white p-3.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900">{fault.experimentKey}</span>
                      <Badge variant="danger">RUNNING</Badge>
                      <Badge variant="warning">Target: {fault.targetComponent}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      Parameters: {JSON.stringify(fault.parameters)} • Auto-expires in{' '}
                      <span className="font-semibold tabular-nums text-red-700">
                        {remainingSec}s
                      </span>
                    </p>
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => void handleStopRun(fault.runId)}
                  >
                    <Square className="mr-1.5 h-3.5 w-3.5" />
                    Stop Immediately
                  </Button>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Allowlisted Experiment Catalog & Config Form */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Allowlisted Experiment Catalog</CardTitle>
            <CardDescription>
              Fixed server-side resilience experiments (arbitrary commands prohibited)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.catalog.map((item) => {
              const isSelected = selectedCatalogItem?.key === item.key;
              const isCurrentlyRunning = data.activeFaults.some(
                (f) => f.experimentKey === item.key,
              );
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelectCatalog(item)}
                  className={`w-full rounded-md border p-3 text-left transition-colors ${
                    isSelected
                      ? 'border-indigo-500 bg-indigo-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{item.name}</span>
                    <div className="flex items-center gap-1.5">
                      {isCurrentlyRunning && <Badge variant="danger">ACTIVE</Badge>}
                      <Badge variant="default" className="uppercase">
                        {item.category}
                      </Badge>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{item.safeMechanism}</p>
                  <p className="mt-1.5 text-[11px] text-slate-400">
                    Target: {item.targetComponent} • Default {item.defaultDurationSeconds}s (max{' '}
                    {Math.min(item.maxDurationSeconds, data.config.limits.maxDurationSeconds)}s)
                  </p>
                </button>
              );
            })}
          </CardContent>
        </Card>

        {selectedCatalogItem && (
          <Card className="lg:col-span-7">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>{selectedCatalogItem.name}</CardTitle>
                  <CardDescription>
                    Target component: <span className="font-mono">{selectedCatalogItem.targetComponent}</span>
                  </CardDescription>
                </div>
                <Badge variant="warning">Env: {data.config.environment}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <div>
                  <p className="font-semibold text-slate-800">Expected Impact & Blast Radius</p>
                  <p className="mt-0.5 text-slate-600">{selectedCatalogItem.expectedImpact}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-800">Abort Condition</p>
                  <p className="mt-0.5 text-slate-600">{selectedCatalogItem.abortCondition}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-800">Recovery Procedure</p>
                  <p className="mt-0.5 text-slate-600">{selectedCatalogItem.recoveryProcedure}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-800">Expected Telemetry Signals</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 font-mono text-[11px] text-slate-600">
                    {selectedCatalogItem.expectedSignals.map((sig) => (
                      <li key={sig}>{sig}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="fault-hypothesis"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Experiment Hypothesis
                  </label>
                  <Textarea
                    id="fault-hypothesis"
                    rows={2}
                    value={hypothesis}
                    onChange={(e) => setHypothesis(e.target.value)}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="fault-duration"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      Duration (seconds, max {effectiveMaxDuration}s)
                    </label>
                    <Input
                      id="fault-duration"
                      type="number"
                      min={5}
                      max={effectiveMaxDuration}
                      value={durationSeconds}
                      onChange={(e) => setDurationSeconds(Number(e.target.value))}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="fault-sim-link"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      Correlate with Simulation Run (Optional)
                    </label>
                    <Select
                      id="fault-sim-link"
                      value={simulationRunId}
                      onChange={(e) => setSimulationRunId(e.target.value)}
                    >
                      <option value="">None (standalone fault drill)</option>
                      {simulations.map((sim) => (
                        <option key={sim.id} value={sim.id}>
                          {sim.name} ({sim.status})
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                {selectedCatalogItem.parameters.length > 0 && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {selectedCatalogItem.parameters.map((param) => (
                      <div key={param.key}>
                        <label
                          htmlFor={`fault-param-${param.key}`}
                          className="mb-1 block text-xs font-semibold text-slate-700"
                        >
                          {param.label}
                        </label>
                        {param.type === 'select' ? (
                          <Select
                            id={`fault-param-${param.key}`}
                            value={String(paramValues[param.key] ?? param.defaultValue)}
                            onChange={(e) =>
                              setParamValues((prev) => ({
                                ...prev,
                                [param.key]: e.target.value,
                              }))
                            }
                          >
                            {(param.options ?? []).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <Input
                            id={`fault-param-${param.key}`}
                            type="number"
                            min={param.min}
                            max={param.max}
                            value={Number(paramValues[param.key] ?? param.defaultValue)}
                            onChange={(e) =>
                              setParamValues((prev) => ({
                                ...prev,
                                [param.key]: Number(e.target.value),
                              }))
                            }
                          />
                        )}
                        <p className="mt-1 text-[11px] text-slate-500">{param.description}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Clock className="h-3.5 w-3.5" />
                    Auto-expires after {durationSeconds}s in {data.config.environment.toUpperCase()}
                  </div>
                  <Button
                    disabled={!data.config.allowed || starting}
                    onClick={() => setStartConfirmOpen(true)}
                  >
                    <Play className="mr-1.5 h-4 w-4" />
                    Review & Start Experiment
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Run History & Selected Verification Detail */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Experiment Timeline & History</CardTitle>
            <CardDescription>
              Audited non-production resilience drills & recovery outcomes
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Experiment</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.runs.map((run) => (
                  <TableRow
                    key={run.id}
                    className={
                      selectedRunDetail?.run.id === run.id ? 'bg-indigo-50/50' : undefined
                    }
                  >
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => void handleSelectRun(run.id)}
                        className="text-left font-medium text-slate-900 hover:text-indigo-700"
                      >
                        {run.name}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <Badge variant="default" className="text-[10px]">
                          {run.environment}
                        </Badge>
                        {run.isSeededDemo && (
                          <Badge variant="info" className="text-[10px]">
                            Seeded Demo
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-slate-600">
                      {run.targetComponent}
                    </TableCell>
                    <TableCell>
                      <Badge variant={getStatusBadgeVariant(run.status)}>{run.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {run.durationSeconds}s
                    </TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {run.startedAt ? formatDateTime(run.startedAt) : formatDateTime(run.createdAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      {run.status === 'RUNNING' ? (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => void handleStopRun(run.id)}
                        >
                          Stop
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleSelectRun(run.id)}
                        >
                          Inspect
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Recovery & Impact Summary</CardTitle>
                <CardDescription>
                  {selectedRunDetail
                    ? selectedRunDetail.run.name
                    : 'Select an experiment run to inspect baseline vs post metrics'}
                </CardDescription>
              </div>
              {selectedRunDetail &&
                selectedRunDetail.run.status !== 'RUNNING' &&
                !selectedRunDetail.run.isSeededDemo && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={verifyingRunId === selectedRunDetail.run.id}
                    onClick={() => void handleVerifyRecovery(selectedRunDetail.run.id)}
                  >
                    <CheckCircle2 className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
                    Verify Recovery
                  </Button>
                )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {!selectedRunDetail ? (
              <p className="text-xs text-slate-500">
                Select any experiment row to inspect baseline metrics, post-experiment recovery,
                and audit events.
              </p>
            ) : (
              <>
                <div className="rounded-md border border-slate-200 p-3 text-xs">
                  <p className="font-semibold text-slate-800">Hypothesis</p>
                  <p className="mt-1 text-slate-600">{selectedRunDetail.run.hypothesis}</p>
                  {selectedRunDetail.run.abortReason && (
                    <p className="mt-2 text-[11px] text-slate-500">
                      Termination: {selectedRunDetail.run.abortReason}
                    </p>
                  )}
                </div>

                {selectedRunDetail.run.resultSummary.recoveryCheck && (
                  <div
                    className={`rounded-md border p-3 text-xs ${
                      selectedRunDetail.run.resultSummary.recoveryCheck.passed
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-amber-200 bg-amber-50 text-amber-900'
                    }`}
                  >
                    <p className="font-semibold">
                      Recovery Check:{' '}
                      {selectedRunDetail.run.resultSummary.recoveryCheck.passed
                        ? 'PASSED'
                        : 'PENDING / REVIEW'}
                    </p>
                    <p className="mt-1">
                      {selectedRunDetail.run.resultSummary.recoveryCheck.summary}
                    </p>
                  </div>
                )}

                {(selectedRunDetail.run.resultSummary.baseline ||
                  selectedRunDetail.run.resultSummary.postExperiment) && (
                  <div className="rounded-md border border-slate-200">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Metric</TableHead>
                          <TableHead className="text-right">Baseline</TableHead>
                          <TableHead className="text-right">Post</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[
                          {
                            label: 'API p95 Latency (ms)',
                            b: selectedRunDetail.run.resultSummary.baseline?.apiP95Ms,
                            p: selectedRunDetail.run.resultSummary.postExperiment?.apiP95Ms,
                          },
                          {
                            label: 'API Error Rate (%)',
                            b: selectedRunDetail.run.resultSummary.baseline?.apiErrorRatePercent,
                            p: selectedRunDetail.run.resultSummary.postExperiment?.apiErrorRatePercent,
                          },
                          {
                            label: 'Cache Errors / Fallbacks',
                            b: selectedRunDetail.run.resultSummary.baseline?.cacheErrors,
                            p: selectedRunDetail.run.resultSummary.postExperiment?.cacheErrors,
                          },
                          {
                            label: 'BullMQ Waiting',
                            b: selectedRunDetail.run.resultSummary.baseline?.bullmqWaiting,
                            p: selectedRunDetail.run.resultSummary.postExperiment?.bullmqWaiting,
                          },
                          {
                            label: 'Outbox Pending',
                            b: selectedRunDetail.run.resultSummary.baseline?.outboxPending,
                            p: selectedRunDetail.run.resultSummary.postExperiment?.outboxPending,
                          },
                          {
                            label: 'Notifications Sent',
                            b: selectedRunDetail.run.resultSummary.baseline?.notificationsSent,
                            p: selectedRunDetail.run.resultSummary.postExperiment?.notificationsSent,
                          },
                        ].map((row) => (
                          <TableRow key={row.label}>
                            <TableCell className="text-xs font-medium">{row.label}</TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {row.b ?? '—'}
                            </TableCell>
                            <TableCell className="text-right text-xs tabular-nums">
                              {row.p ?? '—'}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}

                {selectedRunDetail.audits.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-xs font-semibold text-slate-700">Audit Events</p>
                    <div className="space-y-1.5">
                      {selectedRunDetail.audits.map((a) => (
                        <div
                          key={a.id}
                          className="rounded border border-slate-200 px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-slate-800">
                              {a.action}
                            </span>
                            <span className="text-slate-400">{formatDateTime(a.createdAt)}</span>
                          </div>
                          <p className="mt-0.5 text-slate-600">{a.summary}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        open={startConfirmOpen}
        onOpenChange={setStartConfirmOpen}
        title={`Start Fault Experiment in ${data.config.environment.toUpperCase()}?`}
        description={
          selectedCatalogItem
            ? `Target: ${selectedCatalogItem.name} (${selectedCatalogItem.targetComponent}) for ${durationSeconds}s. Expected impact: ${selectedCatalogItem.expectedImpact}`
            : ''
        }
        confirmLabel="Confirm & Start Experiment"
        variant="destructive"
        isSubmitting={starting}
        onConfirm={handleStartExperiment}
      />

      <ConfirmDialog
        open={killConfirmOpen}
        onOpenChange={setKillConfirmOpen}
        title="Activate Emergency Fault Kill Switch?"
        description="This immediately clears all injected faults across API, cache, and workers, transitions active experiments to stopped, and blocks new fault experiments until cleared."
        confirmLabel="Activate Fault Kill Switch"
        variant="destructive"
        isSubmitting={killSubmitting}
        onConfirm={() => handleToggleKillSwitch(true)}
      />
    </div>
  );
}
