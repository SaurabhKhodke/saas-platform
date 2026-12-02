import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  FlaskConical,
  OctagonAlert,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DEFAULT_PERSONA_MIX,
  SIMULATION_ACTIVE_STATUSES,
  SIMULATION_PERSONA_CATALOG,
  SIMULATION_PROFILE_CATALOG,
  SIMULATION_SCENARIO_CATALOG,
  type PersonaMix,
  type SimulationPersona,
  type SimulationScenario,
  type SimulationStatus,
  type SimulationTrafficProfile,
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
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';

interface SimulationRequestSample {
  id: string;
  requestId: string;
  correlationId: string | null;
  traceId: string | null;
  method: string;
  routeTemplate: string;
  scenarioStep: string;
  statusCode: number;
  durationMs: number;
  persona: string;
  outcome: string;
  errorCategory: string | null;
  occurredAt: string;
}

interface SimulationRunRecord {
  id: string;
  name: string;
  scenario: string;
  status: SimulationStatus;
  trafficProfile: SimulationTrafficProfile;
  virtualUsers: number;
  targetRps: number;
  rampUpSeconds: number;
  durationSeconds: number;
  environment: string;
  personaMix: Record<string, number>;
  attemptedCount: number;
  succeededCount: number;
  failedCount: number;
  cancelledCount: number;
  stopReason: string | null;
  isSeededDemo: boolean;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  tenant: { name: string; slug: string } | null;
  latencySummary: {
    minMs?: number;
    avgMs?: number;
    p50Ms?: number;
    p95Ms?: number;
    p99Ms?: number;
    maxMs?: number;
    achievedRps?: number;
    errorCategories?: Record<string, number>;
  };
  requests: SimulationRequestSample[];
}

interface SimulationEffectiveConfig {
  enabled: boolean;
  allowed: boolean;
  blockReason: string | null;
  environment: string;
  allowedEnvironments: string[];
  allowedHosts: string[];
  targetBaseUrl: string;
  limits: {
    maxConcurrency: number;
    maxRps: number;
    maxDurationSeconds: number;
    maxTenants: number;
    maxCustomers: number;
    maxActiveRuns: number;
  };
  killSwitch: {
    active: boolean;
    source: string;
    reason?: string;
    updatedAt?: string;
  };
  activeRunCount: number;
  simulatorWorker: {
    status: 'up' | 'down';
    lastSeenAt: string | null;
    queues: string[];
  };
}

interface SimulationResponse {
  runs: SimulationRunRecord[];
  faultExperiments: Array<{
    id: string;
    experimentKey: string;
    name: string;
    hypothesis: string;
    status: string;
    targetComponent: string;
    durationSeconds: number;
    isSeededDemo: boolean;
    startedAt: string | null;
  }>;
  config: SimulationEffectiveConfig;
}

function getStatusBadgeVariant(status: SimulationStatus) {
  switch (status) {
    case 'COMPLETED':
      return 'success';
    case 'RUNNING':
      return 'primary';
    case 'QUEUED':
    case 'CREATED':
    case 'VALIDATING':
      return 'info';
    case 'STOPPING':
      return 'warning';
    case 'FAILED':
    case 'CANCELLED':
      return 'danger';
    default:
      return 'default';
  }
}

export function PlatformSimulationsPage() {
  const [data, setData] = useState<SimulationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runDetail, setRunDetail] = useState<SimulationRunRecord | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [name, setName] = useState('Phase 4 Live Workload Run');
  const [scenario, setScenario] = useState<SimulationScenario>('mixed_production');
  const [trafficProfile, setTrafficProfile] = useState<SimulationTrafficProfile>('STEADY');
  const [virtualUsers, setVirtualUsers] = useState('10');
  const [targetRps, setTargetRps] = useState('20');
  const [rampUpSeconds, setRampUpSeconds] = useState('3');
  const [durationSeconds, setDurationSeconds] = useState('20');
  const [tenantCount, setTenantCount] = useState('2');
  const [customerCount, setCustomerCount] = useState('15');
  const [personaMix, setPersonaMix] = useState<PersonaMix>({ ...DEFAULT_PERSONA_MIX });

  const [submitting, setSubmitting] = useState(false);
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null);
  const [killConfirmOpen, setKillConfirmOpen] = useState(false);
  const [killSubmitting, setKillSubmitting] = useState(false);

  const fetchSimulations = useCallback(async () => {
    try {
      const res = await apiFetch<SimulationResponse>('/platform/simulations');
      setData(res.data);
      setError(null);
      if (selectedRunId) {
        const detailRes = await apiFetch<SimulationRunRecord>(`/platform/simulations/${selectedRunId}`);
        setRunDetail(detailRes.data);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load simulations.');
    } finally {
      setLoading(false);
    }
  }, [selectedRunId]);

  const triggerReload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<SimulationResponse>('/platform/simulations')
      .then(async (res) => {
        if (!active) return;
        setData(res.data);
        setError(null);
        if (selectedRunId) {
          const detailRes = await apiFetch<SimulationRunRecord>(`/platform/simulations/${selectedRunId}`);
          if (active) {
            setRunDetail(detailRes.data);
          }
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load simulations.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce, selectedRunId]);

  const hasActiveRun = useMemo(
    () =>
      data?.runs.some((run) =>
        (SIMULATION_ACTIVE_STATUSES as readonly string[]).includes(run.status),
      ) ?? false,
    [data?.runs],
  );

  useEffect(() => {
    if (!hasActiveRun) return;
    const interval = setInterval(() => {
      triggerReload();
    }, 2000);
    return () => clearInterval(interval);
  }, [hasActiveRun, triggerReload]);

  const personaSum = useMemo(
    () => Object.values(personaMix).reduce((acc, v) => acc + (Number.isFinite(v) ? v : 0), 0),
    [personaMix],
  );

  const handleSelectRun = async (runId: string) => {
    setSelectedRunId(runId);
    try {
      const res = await apiFetch<SimulationRunRecord>(`/platform/simulations/${runId}`);
      setRunDetail(res.data);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Unable to load run details.');
    }
  };

  const handleStartSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (personaSum !== 100) {
      toast.error('Persona distribution weights must sum to exactly 100%.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<SimulationRunRecord>('/platform/simulations', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          scenario,
          trafficProfile,
          virtualUsers: Number(virtualUsers),
          targetRps: Number(targetRps),
          rampUpSeconds: Number(rampUpSeconds),
          durationSeconds: Number(durationSeconds),
          tenantCount: Number(tenantCount),
          customerCount: Number(customerCount),
          personaMix,
        }),
      });
      toast.success(`Simulation "${res.data.name}" queued for execution.`);
      setSelectedRunId(res.data.id);
      setRunDetail(res.data);
      await fetchSimulations();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to start simulation.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStopRun = async (runId: string) => {
    setStoppingRunId(runId);
    try {
      await apiFetch(`/platform/simulations/${runId}/stop`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Stopped from Simulation Lab UI' }),
      });
      toast.success('Stop signal dispatched to simulation run.');
      await fetchSimulations();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to stop simulation.');
    } finally {
      setStoppingRunId(null);
    }
  };

  const handleToggleKillSwitch = async (active: boolean) => {
    setKillSubmitting(true);
    try {
      const res = await apiFetch<{ stoppedActiveRuns: number }>('/platform/simulations/kill-switch', {
        method: 'POST',
        body: JSON.stringify({
          active,
          reason: active
            ? 'Emergency kill switch activated from Simulation Lab UI'
            : 'Emergency kill switch cleared from Simulation Lab UI',
        }),
      });
      toast.success(
        active
          ? `Kill switch activated (${res.data.stoppedActiveRuns} run(s) stopped).`
          : 'Emergency kill switch cleared.',
      );
      setKillConfirmOpen(false);
      await fetchSimulations();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to update kill switch.');
    } finally {
      setKillSubmitting(false);
    }
  };

  if (loading && !data) return <LoadingState label="Loading Simulation Lab controls..." />;
  if (error || !data) {
    return <ErrorState message={error ?? 'Unable to load simulations.'} onRetry={() => void fetchSimulations()} />;
  }

  const { config } = data;
  const activeRun = data.runs.find((r) =>
    (SIMULATION_ACTIVE_STATUSES as readonly string[]).includes(r.status),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Customer Simulation Lab
          </h1>
          <p className="text-xs text-slate-500">
            Configure synthetic customer workloads with server-enforced safety caps and live telemetry correlation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="info">Env: {config.environment.toUpperCase()}</Badge>
          <Badge variant={config.simulatorWorker.status === 'up' ? 'success' : 'warning'}>
            Simulator Worker: {config.simulatorWorker.status.toUpperCase()}
          </Badge>
          {config.killSwitch.active ? (
            <Button
              size="sm"
              variant="outline"
              disabled={killSubmitting || config.killSwitch.source === 'env'}
              onClick={() => void handleToggleKillSwitch(false)}
            >
              <ShieldAlert className="h-3.5 w-3.5 text-rose-600" />
              Clear Kill Switch
            </Button>
          ) : (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setKillConfirmOpen(true)}
            >
              <OctagonAlert className="h-3.5 w-3.5" />
              Emergency Kill Switch
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => void fetchSimulations()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Environment & Effective Limits Strip */}
      <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <p className="font-semibold text-slate-700">Locked API Target</p>
          <p className="font-mono text-[11px] text-slate-600">{config.targetBaseUrl}</p>
        </div>
        <div>
          <p className="font-semibold text-slate-700">Concurrency Cap</p>
          <p className="tabular-nums text-slate-600">Max {config.limits.maxConcurrency} VUs</p>
        </div>
        <div>
          <p className="font-semibold text-slate-700">Throughput Cap</p>
          <p className="tabular-nums text-slate-600">Max {config.limits.maxRps} req/s</p>
        </div>
        <div>
          <p className="font-semibold text-slate-700">Duration Cap</p>
          <p className="tabular-nums text-slate-600">Max {config.limits.maxDurationSeconds}s</p>
        </div>
        <div>
          <p className="font-semibold text-slate-700">Tenant / Customer Cap</p>
          <p className="tabular-nums text-slate-600">
            Up to {config.limits.maxTenants} tenants / {config.limits.maxCustomers} customers
          </p>
        </div>
      </div>

      {config.blockReason && (
        <div className="flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          <OctagonAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
          <div>
            <p className="font-semibold">Simulation Execution Blocked</p>
            <p className="mt-0.5 text-rose-800">{config.blockReason}</p>
          </div>
        </div>
      )}

      {!config.blockReason && config.simulatorWorker.status === 'down' && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <Activity className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Simulator Worker Process Not Reporting Heartbeat</p>
            <p className="mt-0.5 text-amber-800">
              Start <code className="font-mono">pnpm dev:simulator</code> to execute queued simulation runs in the dedicated worker process.
            </p>
          </div>
        </div>
      )}

      {activeRun && (
        <Card className="border-indigo-200 bg-indigo-50/40">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 animate-pulse text-indigo-600" />
                <CardTitle className="text-base">
                  Active Simulation: {activeRun.name}
                </CardTitle>
                <Badge variant={getStatusBadgeVariant(activeRun.status)}>{activeRun.status}</Badge>
              </div>
              <Button
                size="sm"
                variant="destructive"
                disabled={stoppingRunId === activeRun.id}
                onClick={() => void handleStopRun(activeRun.id)}
              >
                <Square className="h-3.5 w-3.5" />
                {stoppingRunId === activeRun.id ? 'Stopping...' : 'Stop Run'}
              </Button>
            </div>
            <CardDescription>
              Attempted: {activeRun.attemptedCount} • Succeeded: {activeRun.succeededCount} • Failed:{' '}
              {activeRun.failedCount} • Cancelled: {activeRun.cancelledCount}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {/* Interactive Configuration Form */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-indigo-600" />
            Configure & Start Synthetic Workload
          </CardTitle>
          <CardDescription>
            Generates authentic tenant API traffic inside allowed local/staging environments without external targets.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleStartSimulation(e)} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-name">
                  Run Name
                </label>
                <Input
                  id="sim-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  minLength={3}
                  maxLength={150}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-scenario">
                  Workload Scenario
                </label>
                <Select
                  id="sim-scenario"
                  value={scenario}
                  onChange={(e) => setScenario(e.target.value as SimulationScenario)}
                >
                  {SIMULATION_SCENARIO_CATALOG.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-profile">
                  Traffic Profile
                </label>
                <Select
                  id="sim-profile"
                  value={trafficProfile}
                  onChange={(e) => setTrafficProfile(e.target.value as SimulationTrafficProfile)}
                >
                  {SIMULATION_PROFILE_CATALOG.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.label} — {item.description}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-vus">
                  Concurrent Virtual Users (max {config.limits.maxConcurrency})
                </label>
                <Input
                  id="sim-vus"
                  type="number"
                  min={1}
                  max={config.limits.maxConcurrency}
                  value={virtualUsers}
                  onChange={(e) => setVirtualUsers(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-rps">
                  Target Requests / Sec (max {config.limits.maxRps})
                </label>
                <Input
                  id="sim-rps"
                  type="number"
                  min={1}
                  max={config.limits.maxRps}
                  value={targetRps}
                  onChange={(e) => setTargetRps(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-duration">
                  Duration Seconds (5–{config.limits.maxDurationSeconds})
                </label>
                <Input
                  id="sim-duration"
                  type="number"
                  min={5}
                  max={config.limits.maxDurationSeconds}
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-ramp">
                  Ramp-Up Seconds
                </label>
                <Input
                  id="sim-ramp"
                  type="number"
                  min={0}
                  max={Number(durationSeconds) || config.limits.maxDurationSeconds}
                  value={rampUpSeconds}
                  onChange={(e) => setRampUpSeconds(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-tenants">
                  Synthetic Tenants (max {config.limits.maxTenants})
                </label>
                <Input
                  id="sim-tenants"
                  type="number"
                  min={1}
                  max={config.limits.maxTenants}
                  value={tenantCount}
                  onChange={(e) => setTenantCount(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="sim-customers">
                  Synthetic Customers (max {config.limits.maxCustomers})
                </label>
                <Input
                  id="sim-customers"
                  type="number"
                  min={1}
                  max={config.limits.maxCustomers}
                  value={customerCount}
                  onChange={(e) => setCustomerCount(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-800">
                    Customer Persona Mix (must total 100%)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Controls weighted behavior of virtual actors across scenarios.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={personaSum === 100 ? 'success' : 'danger'}>
                    Total: {personaSum}%
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setPersonaMix({ ...DEFAULT_PERSONA_MIX })}
                  >
                    Reset Mix
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-3">
                {SIMULATION_PERSONA_CATALOG.map((persona) => (
                  <div key={persona.key} className="rounded-md bg-slate-50 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`persona-${persona.key}`}
                        className="text-xs font-medium text-slate-800"
                      >
                        {persona.label}
                      </label>
                      <Input
                        id={`persona-${persona.key}`}
                        type="number"
                        min={0}
                        max={100}
                        className="h-7 w-16 text-right tabular-nums"
                        value={personaMix[persona.key]}
                        onChange={(e) =>
                          setPersonaMix((prev) => ({
                            ...prev,
                            [persona.key as SimulationPersona]: Math.max(
                              0,
                              Math.min(100, Number(e.target.value || 0)),
                            ),
                          }))
                        }
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">{persona.description}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-slate-500">
                Runs auto-stop at their configured duration or immediately on Stop / Kill Switch.
              </p>
              <Button
                type="submit"
                disabled={!config.allowed || hasActiveRun || personaSum !== 100 || submitting}
              >
                <Play className="h-3.5 w-3.5" />
                {submitting ? 'Queueing Run...' : 'Start Simulation'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Runs Table */}
      <Card>
        <CardHeader>
          <CardTitle>Simulation Runs</CardTitle>
          <CardDescription>
            Live executions and historical demonstration summaries stored in simulation_runs
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Run</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Profile</TableHead>
                <TableHead className="text-right">VUs / RPS</TableHead>
                <TableHead className="text-right">Attempted / OK / Err</TableHead>
                <TableHead className="text-right">p95 Latency</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.runs.map((run) => {
                const isActive = (SIMULATION_ACTIVE_STATUSES as readonly string[]).includes(run.status);
                return (
                  <TableRow
                    key={run.id}
                    className={selectedRunId === run.id ? 'bg-indigo-50/40' : undefined}
                  >
                    <TableCell>
                      <p className="font-semibold text-slate-900">{run.name}</p>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <span className="text-[11px] text-slate-500">{run.scenario}</span>
                        {run.isSeededDemo && <Badge variant="info">Seeded Demo</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {run.tenant?.name ?? `Synthetic (${run.environment})`}
                    </TableCell>
                    <TableCell>
                      <Badge>{run.trafficProfile}</Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {run.virtualUsers} VUs • {run.targetRps} req/s ({run.durationSeconds}s)
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      <span className="font-medium text-slate-700">{run.attemptedCount}</span> /{' '}
                      <span className="font-semibold text-emerald-700">{run.succeededCount}</span> /{' '}
                      <span className="text-rose-700">{run.failedCount}</span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {run.latencySummary?.p95Ms ? `${run.latencySummary.p95Ms} ms` : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={getStatusBadgeVariant(run.status)}>{run.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1.5">
                        {isActive && (
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={stoppingRunId === run.id}
                            onClick={() => void handleStopRun(run.id)}
                          >
                            Stop
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleSelectRun(run.id)}
                        >
                          Inspect
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Run Detail Inspector */}
      {runDetail && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Run Detail: {runDetail.name}</CardTitle>
                <CardDescription>
                  Run ID: <span className="font-mono">{runDetail.id}</span> • Started{' '}
                  {runDetail.startedAt ? formatDateTime(runDetail.startedAt) : 'Pending'}
                  {runDetail.stopReason ? ` • ${runDetail.stopReason}` : ''}
                </CardDescription>
              </div>
              <Badge variant={getStatusBadgeVariant(runDetail.status)}>{runDetail.status}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4 text-xs">
              <div className="rounded border border-slate-200 p-3">
                <p className="text-slate-500">Throughput Achieved</p>
                <p className="mt-1 text-base font-bold tabular-nums text-slate-900">
                  {runDetail.latencySummary?.achievedRps ?? 0} req/s
                </p>
              </div>
              <div className="rounded border border-slate-200 p-3">
                <p className="text-slate-500">p50 / p95 / p99</p>
                <p className="mt-1 text-base font-bold tabular-nums text-slate-900">
                  {runDetail.latencySummary?.p50Ms ?? 0} / {runDetail.latencySummary?.p95Ms ?? 0} /{' '}
                  {runDetail.latencySummary?.p99Ms ?? 0} ms
                </p>
              </div>
              <div className="rounded border border-slate-200 p-3">
                <p className="text-slate-500">Min / Avg / Max</p>
                <p className="mt-1 text-base font-bold tabular-nums text-slate-900">
                  {runDetail.latencySummary?.minMs ?? 0} / {runDetail.latencySummary?.avgMs ?? 0} /{' '}
                  {runDetail.latencySummary?.maxMs ?? 0} ms
                </p>
              </div>
              <div className="rounded border border-slate-200 p-3">
                <p className="text-slate-500">Cancelled / Errors</p>
                <p className="mt-1 text-base font-bold tabular-nums text-slate-900">
                  {runDetail.cancelledCount} / {runDetail.failedCount}
                </p>
              </div>
            </div>

            {runDetail.requests.length > 0 && (
              <div className="overflow-x-auto rounded border border-slate-200">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Method & Route</TableHead>
                      <TableHead>Persona / Step</TableHead>
                      <TableHead>Correlation & Trace ID</TableHead>
                      <TableHead className="text-right">Status</TableHead>
                      <TableHead className="text-right">Latency</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {runDetail.requests.slice(0, 20).map((req) => (
                      <TableRow key={req.id}>
                        <TableCell className="font-mono text-xs">
                          <span className="font-semibold">{req.method}</span> {req.routeTemplate}
                        </TableCell>
                        <TableCell className="text-xs">
                          <span className="font-medium text-slate-800">{req.persona}</span>
                          <span className="block text-[11px] text-slate-500">{req.scenarioStep}</span>
                        </TableCell>
                        <TableCell className="font-mono text-[11px] text-slate-600">
                          <div>corr: {req.correlationId ?? '—'}</div>
                          <div>trace: {req.traceId ? `${req.traceId.slice(0, 16)}...` : '—'}</div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant={req.statusCode > 0 && req.statusCode < 400 ? 'success' : 'danger'}>
                            {req.statusCode || req.outcome}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {req.durationMs} ms
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Historical Fault Experiment Reference */}
      <Card>
        <CardHeader>
          <CardTitle>Recent Fault Experiment Reference</CardTitle>
          <CardDescription>
            Audited non-production resilience experiments from Fault Injection Lab
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.faultExperiments.map((exp) => (
            <div key={exp.id} className="rounded-md border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{exp.name}</span>
                  {exp.isSeededDemo && <Badge variant="info">Seeded Demo</Badge>}
                </div>
                <Badge variant="success">{exp.status}</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-600">{exp.hypothesis}</p>
              <p className="mt-2 text-[11px] text-slate-400">
                Target: {exp.targetComponent} • Duration: {exp.durationSeconds}s • Recorded{' '}
                {formatDateTime(exp.startedAt)}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={killConfirmOpen}
        onOpenChange={setKillConfirmOpen}
        title="Activate Emergency Simulation Kill Switch?"
        description="This will immediately cancel all queued and active simulation runs and block new simulation workloads until cleared."
        confirmLabel="Activate Kill Switch"
        variant="destructive"
        isSubmitting={killSubmitting}
        onConfirm={() => handleToggleKillSwitch(true)}
      />
    </div>
  );
}
