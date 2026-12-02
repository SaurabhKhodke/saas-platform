import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Pause,
  Play,
  Radio,
  RefreshCw,
} from 'lucide-react';
import type {
  TelemetrySpanStage,
  TelemetryTraceStageEvent,
} from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { formatDateTime } from '@/lib/utils';

export interface CorrelatedTraceFlow {
  traceId: string;
  requestId: string;
  correlationId: string;
  simulationRunId?: string;
  timestamp: string;
  method: string;
  routeTemplate: string;
  tenantRef?: string;
  statusCode: number;
  outcome: 'SUCCESS' | 'ERROR' | 'RETRIED' | 'DEAD_LETTERED';
  totalDurationMs: number;
  retryCount: number;
  brokerOrQueueSummary: string[];
  errorCategory?: string;
  safeErrorSummary?: string;
  stages: TelemetrySpanStage[];
}

interface CompactMetricsSnapshot {
  rps1m: number;
  rpm1m: number;
  windowRequestCount: number;
  errorRatePercent: number;
  activeRequests: number;
  latencyMs: { p50: number; p95: number; p99: number };
}

interface LiveTracesPayload {
  traces: CorrelatedTraceFlow[];
  apiMetrics: CompactMetricsSnapshot;
  activeSimulation: {
    id: string;
    name: string;
    status: string;
    attemptedCount: number;
    succeededCount: number;
    failedCount: number;
  } | null;
  queueSummary: {
    outbox: { pending: number; published: number; failed: number };
    activeWorkflows: number;
    recentFailed: number;
  };
  observabilityLinks: {
    grafanaUrl: string;
    prometheusUrl: string;
    tempoUrl: string;
    lokiUrl: string | null;
    otelEnabled: boolean;
  };
}

function mergeIncomingStageEvent(
  prevTraces: CorrelatedTraceFlow[],
  ev: TelemetryTraceStageEvent,
): CorrelatedTraceFlow[] {
  const idx = prevTraces.findIndex((t) => t.traceId === ev.traceId);
  const incomingStages: TelemetrySpanStage[] =
    Array.isArray(ev.spans) && ev.spans.length > 0
      ? ev.spans
      : [
          {
            stage: ev.stage,
            component: ev.component,
            operation: ev.routeTemplate
              ? `${ev.method ?? ''} ${ev.routeTemplate}`.trim()
              : ev.stage,
            durationMs: ev.durationMs,
            status: ev.outcome === 'ERROR' || ev.outcome === 'DEAD_LETTERED' ? 'error' : 'ok',
            retryCount: ev.retryCount,
            brokerOrQueue: ev.brokerOrQueue,
            startedAt: ev.timestamp,
          },
        ];

  if (idx === -1) {
    const newEntry: CorrelatedTraceFlow = {
      traceId: ev.traceId,
      requestId: ev.requestId,
      correlationId: ev.correlationId,
      simulationRunId: ev.simulationRunId,
      timestamp: ev.timestamp,
      method: ev.method ?? 'ASYNC',
      routeTemplate: ev.routeTemplate ?? ev.stage,
      tenantRef: ev.tenantRef,
      statusCode: ev.statusCode ?? (ev.outcome === 'ERROR' ? 500 : 200),
      outcome: ev.outcome,
      totalDurationMs: ev.durationMs,
      retryCount: ev.retryCount ?? 0,
      brokerOrQueueSummary: ev.brokerOrQueue ? [ev.brokerOrQueue] : [],
      errorCategory: ev.errorCategory,
      safeErrorSummary: ev.safeErrorSummary,
      stages: incomingStages,
    };
    return [newEntry, ...prevTraces].slice(0, 80);
  }

  const existing = prevTraces[idx]!;
  const updated: CorrelatedTraceFlow = {
    ...existing,
    simulationRunId: existing.simulationRunId ?? ev.simulationRunId,
    outcome:
      ev.outcome === 'ERROR' || ev.outcome === 'DEAD_LETTERED'
        ? ev.outcome
        : existing.outcome,
    retryCount: Math.max(existing.retryCount, ev.retryCount ?? 0),
    brokerOrQueueSummary:
      ev.brokerOrQueue && !existing.brokerOrQueueSummary.includes(ev.brokerOrQueue)
        ? [...existing.brokerOrQueueSummary, ev.brokerOrQueue]
        : existing.brokerOrQueueSummary,
    errorCategory: existing.errorCategory ?? ev.errorCategory,
    safeErrorSummary: existing.safeErrorSummary ?? ev.safeErrorSummary,
    stages: [...existing.stages, ...incomingStages].slice(0, 40),
  };
  const next = [...prevTraces];
  next[idx] = updated;
  return next;
}

export function PlatformLiveTrafficPage() {
  const [data, setData] = useState<LiveTracesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [simFilter, setSimFilter] = useState('');
  const [routeFilter, setRouteFilter] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState('ALL');
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);

  const refreshManual = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<LiveTracesPayload>('/platform/telemetry/traces')
      .then((res) => {
        if (!active) return;
        setData(res.data);
        setError(null);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load live traces.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  useEffect(() => {
    if (paused) {
      return;
    }

    const closeSse = openAuthorizedSseStream('/platform/telemetry/stream', {
      onOpen: () => setSseConnected(true),
      onError: () => setSseConnected(false),
      onEvent: (eventName, payload) => {
        if (eventName === 'init') {
          const initData = payload as LiveTracesPayload;
          setData(initData);
          setLoading(false);
        } else if (eventName === 'trace_event') {
          const ev = payload as TelemetryTraceStageEvent;
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  traces: mergeIncomingStageEvent(prev.traces, ev),
                }
              : prev,
          );
        } else if (eventName === 'system_snapshot') {
          const snap = payload as Pick<
            LiveTracesPayload,
            'apiMetrics' | 'activeSimulation' | 'queueSummary'
          >;
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  apiMetrics: snap.apiMetrics,
                  activeSimulation: snap.activeSimulation,
                  queueSummary: snap.queueSummary,
                }
              : prev,
          );
        }
      },
    });

    return () => {
      setSseConnected(false);
      closeSse();
    };
  }, [paused]);

  const filteredTraces = useMemo(() => {
    const list = data?.traces ?? [];
    return list.filter((trace) => {
      if (simFilter.trim() && !trace.simulationRunId?.toLowerCase().includes(simFilter.trim().toLowerCase())) {
        return false;
      }
      if (routeFilter.trim() && !trace.routeTemplate.toLowerCase().includes(routeFilter.trim().toLowerCase())) {
        return false;
      }
      if (outcomeFilter !== 'ALL' && trace.outcome !== outcomeFilter) {
        return false;
      }
      return true;
    });
  }, [data?.traces, simFilter, routeFilter, outcomeFilter]);

  const selectedTrace = useMemo(
    () =>
      filteredTraces.find((t) => t.traceId === selectedTraceId) ??
      data?.traces.find((t) => t.traceId === selectedTraceId) ??
      null,
    [filteredTraces, data?.traces, selectedTraceId],
  );

  if (loading && !data) return <LoadingState label="Connecting to live telemetry stream..." />;
  if (error && !data) {
    return <ErrorState message={error} onRetry={refreshManual} />;
  }
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Live Traffic & Distributed Traces
          </h1>
          <p className="text-xs text-slate-500">
            Real-time SSE feed of sampled requests, database spans, and broker/worker continuations correlated by W3C Trace ID.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={paused ? 'warning' : sseConnected ? 'success' : 'info'}>
            <Radio className="mr-1 h-3 w-3" />
            {paused ? 'Stream Paused' : sseConnected ? 'SSE Connected' : 'Connecting'}
          </Badge>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? 'Resume Stream' : 'Pause Stream'}
          </Button>
          <Button size="sm" variant="outline" onClick={refreshManual}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Measured KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Measured API Rate (1m)</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {data.apiMetrics.rps1m} req/s
            </p>
            <p className="text-[11px] text-slate-500">
              {data.apiMetrics.windowRequestCount} requests in last 60s
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Latency p50 / p95 / p99</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {data.apiMetrics.latencyMs.p50} / {data.apiMetrics.latencyMs.p95} /{' '}
              {data.apiMetrics.latencyMs.p99} ms
            </p>
            <p className="text-[11px] text-slate-500">
              Active HTTP requests: {data.apiMetrics.activeRequests}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Error Rate (1m)</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {data.apiMetrics.errorRatePercent}%
            </p>
            <p className="text-[11px] text-slate-500">5xx server errors over measured window</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Outbox Pipeline</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {data.queueSummary.outbox.published} published
            </p>
            <p className="text-[11px] text-slate-500">
              Pending: {data.queueSummary.outbox.pending} • Failed: {data.queueSummary.outbox.failed}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Active Simulation</p>
            <p className="mt-1 truncate text-sm font-bold text-slate-900">
              {data.activeSimulation ? data.activeSimulation.name : 'Idle'}
            </p>
            <p className="text-[11px] text-slate-500">
              {data.activeSimulation
                ? `${data.activeSimulation.status} (${data.activeSimulation.succeededCount}/${data.activeSimulation.attemptedCount})`
                : 'No simulation run active'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="filter-route">
              Filter by Route Template
            </label>
            <Input
              id="filter-route"
              placeholder="/api/v1/tickets"
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="filter-sim">
              Filter by Simulation Run ID
            </label>
            <Input
              id="filter-sim"
              placeholder="UUID or prefix"
              value={simFilter}
              onChange={(e) => setSimFilter(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="filter-outcome">
              Outcome Filter
            </label>
            <Select
              id="filter-outcome"
              value={outcomeFilter}
              onChange={(e) => setOutcomeFilter(e.target.value)}
            >
              <option value="ALL">All Outcomes</option>
              <option value="SUCCESS">SUCCESS</option>
              <option value="ERROR">ERROR</option>
              <option value="RETRIED">RETRIED</option>
              <option value="DEAD_LETTERED">DEAD_LETTERED</option>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Trace Stream Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-indigo-600" />
            Sampled Request & Async Trace Stream
          </CardTitle>
          <CardDescription>
            Sanitized telemetry summaries (no authorization headers, cookies, or PII exposed). Click a row to inspect spans.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {filteredTraces.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Waiting for real requests or simulation workloads — no synthetic telemetry fabricated.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Method & Route</TableHead>
                  <TableHead>Trace / Correlation ID</TableHead>
                  <TableHead>Tenant / Sim</TableHead>
                  <TableHead>Stages & Brokers</TableHead>
                  <TableHead className="text-right">Status</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredTraces.map((trace) => (
                  <TableRow
                    key={trace.traceId}
                    className={`cursor-pointer ${selectedTraceId === trace.traceId ? 'bg-indigo-50/50' : ''}`}
                    onClick={() => setSelectedTraceId(trace.traceId)}
                  >
                    <TableCell className="text-[11px] text-slate-500">
                      {formatDateTime(trace.timestamp)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      <span className="font-semibold text-slate-900">{trace.method}</span>{' '}
                      <span className="text-slate-700">{trace.routeTemplate}</span>
                    </TableCell>
                    <TableCell className="font-mono text-[11px] text-slate-600">
                      <div>trace: {trace.traceId.slice(0, 16)}...</div>
                      <div>corr: {trace.correlationId.slice(0, 18)}</div>
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">
                      <div>{trace.tenantRef ?? 'public'}</div>
                      {trace.simulationRunId && (
                        <Badge variant="info" className="mt-0.5">
                          sim:{trace.simulationRunId.slice(0, 8)}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">
                      <span className="font-medium text-slate-800">{trace.stages.length} span(s)</span>
                      {trace.brokerOrQueueSummary.length > 0 && (
                        <span className="block text-[11px] text-slate-500">
                          {trace.brokerOrQueueSummary.join(', ')}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Badge variant={trace.statusCode < 400 ? 'success' : 'danger'}>
                        {trace.statusCode}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {trace.totalDurationMs} ms
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Trace Detail Panel */}
      {selectedTrace && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>
                  Trace Detail: {selectedTrace.method} {selectedTrace.routeTemplate}
                </CardTitle>
                <CardDescription className="font-mono text-[11px]">
                  Trace ID: {selectedTrace.traceId} • Request ID: {selectedTrace.requestId} • Correlation ID:{' '}
                  {selectedTrace.correlationId}
                </CardDescription>
              </div>
              <Badge variant={selectedTrace.outcome === 'SUCCESS' ? 'success' : 'danger'}>
                {selectedTrace.outcome} ({selectedTrace.statusCode})
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 text-xs sm:grid-cols-4">
              <div className="rounded border border-slate-200 p-2.5">
                <span className="text-slate-500">Tenant Scope</span>
                <p className="mt-0.5 font-semibold text-slate-900">{selectedTrace.tenantRef ?? 'public'}</p>
              </div>
              <div className="rounded border border-slate-200 p-2.5">
                <span className="text-slate-500">Simulation Run</span>
                <p className="mt-0.5 font-mono text-[11px] text-slate-900">
                  {selectedTrace.simulationRunId ?? 'Interactive / Non-simulation'}
                </p>
              </div>
              <div className="rounded border border-slate-200 p-2.5">
                <span className="text-slate-500">Retries / State</span>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {selectedTrace.retryCount} retries • {selectedTrace.outcome}
                </p>
              </div>
              <div className="rounded border border-slate-200 p-2.5">
                <span className="text-slate-500">Error Summary</span>
                <p className="mt-0.5 text-slate-900">
                  {selectedTrace.safeErrorSummary ?? 'None'}
                </p>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold text-slate-800">
                Processing Stages & Component Spans
              </h3>
              <div className="space-y-2">
                {selectedTrace.stages.map((span, idx) => (
                  <div
                    key={`${span.stage}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="dark">{span.component}</Badge>
                      <span className="font-medium text-slate-900">{span.operation}</span>
                      {span.brokerOrQueue && (
                        <span className="font-mono text-[11px] text-slate-500">
                          [{span.brokerOrQueue}]
                        </span>
                      )}
                      {span.safeDetail && (
                        <span className="text-[11px] text-slate-500">{span.safeDetail}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-slate-700">
                        {span.durationMs} ms
                      </span>
                      <Badge variant={span.status === 'ok' ? 'success' : 'danger'}>
                        {span.status.toUpperCase()}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
