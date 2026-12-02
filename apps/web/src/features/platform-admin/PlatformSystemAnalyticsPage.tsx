import { useCallback, useEffect, useState } from 'react';
import { BarChart3, ExternalLink, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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

interface SystemAnalyticsPayload {
  measuredWindowSeconds: number;
  semantics: string;
  api: {
    rps1m: number;
    rpm1m: number;
    totalRequestsRecorded: number;
    windowRequestCount: number;
    errorCountWindow: number;
    errorRatePercent: number;
    activeRequests: number;
    rateLimitedTotal: number;
    timeoutsTotal: number;
    latencyMs: {
      p50: number;
      p90: number;
      p95: number;
      p99: number;
      avg: number;
    };
    eventLoopLagMs: {
      mean: number;
      p95: number;
      max: number;
    };
    routeBreakdown: Array<{
      method: string;
      route: string;
      count: number;
      errorCount: number;
      avgMs: number;
      p95Ms: number;
    }>;
    dbOperations: {
      total: number;
      errors: number;
    };
  };
  nodeRuntime: {
    environment: string;
    nodeVersion: string;
    uptimeSeconds: number;
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
  };
  database: {
    status: string;
    probeLatencyMs: number;
  };
  redis: {
    status: string;
    probeLatencyMs: number;
    usedMemoryBytes: number | null;
    connectedClients: number | null;
    cacheStats: { hits: number; misses: number; errors: number; invalidations: number };
    cacheHitRatePercent: number;
  };
  business: {
    totalTenants: number;
    activeUsers: number;
    totalCustomers: number;
    totalTickets: number;
    openBacklog: number;
    resolvedTickets: number;
    slaOverdueCount: number;
    notificationsSent: number;
    notificationsFailed: number;
    avgResolutionMinutes: number;
    kafkaProjectedEvents: number;
  };
  observabilityLinks: {
    grafanaUrl: string;
    prometheusUrl: string;
    tempoUrl: string;
    lokiUrl: string | null;
    otelEnabled: boolean;
  };
}

function formatMb(bytes: number | null | undefined): string {
  if (!bytes) return '—';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PlatformSystemAnalyticsPage() {
  const [data, setData] = useState<SystemAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const reload = useCallback(() => {
    setLoading(true);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<SystemAnalyticsPayload>('/platform/analytics')
      .then((res) => {
        if (active) {
          setData(res.data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load analytics.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  if (loading && !data) return <LoadingState label="Gathering Prometheus & PostgreSQL analytics..." />;
  if (error || !data) {
    return <ErrorState message={error ?? 'No analytics available.'} onRetry={reload} />;
  }

  const businessChartData = [
    { metric: 'Customers', value: data.business.totalCustomers },
    { metric: 'Open Backlog', value: data.business.openBacklog },
    { metric: 'Resolved', value: data.business.resolvedTickets },
    { metric: 'SLA Overdue', value: data.business.slaOverdueCount },
    { metric: 'Notif Sent', value: data.business.notificationsSent },
  ];

  const routeChartData = data.api.routeBreakdown.slice(0, 6).map((r) => ({
    label: `${r.method} ${r.route.replace('/api/v1', '')}`,
    p95Ms: r.p95Ms,
    avgMs: r.avgMs,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Platform & System Analytics
          </h1>
          <p className="text-xs text-slate-500">{data.semantics}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={data.observabilityLinks.grafanaUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Grafana
            <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={data.observabilityLinks.prometheusUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Prometheus
            <ExternalLink className="h-3 w-3" />
          </a>
          <Button size="sm" variant="outline" onClick={reload}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Measured API & Runtime KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">API Throughput (60s window)</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {data.api.rps1m} req/s • {data.api.rpm1m} req/min
            </p>
            <p className="text-[11px] text-slate-500">
              Total measured: {data.api.totalRequestsRecorded} • 429s: {data.api.rateLimitedTotal}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">HTTP Latency Percentiles (ms)</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              p50 {data.api.latencyMs.p50} • p95 {data.api.latencyMs.p95} • p99{' '}
              {data.api.latencyMs.p99}
            </p>
            <p className="text-[11px] text-slate-500">
              Derived quantiles over {data.api.windowRequestCount} window samples
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Node.js Runtime & Event Loop</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {formatMb(data.nodeRuntime.heapUsedBytes)} heap • {formatMb(data.nodeRuntime.rssBytes)} RSS
            </p>
            <p className="text-[11px] text-slate-500">
              Loop lag mean {data.api.eventLoopLagMs.mean} ms • Uptime {data.nodeRuntime.uptimeSeconds}s
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Redis Cache & DB Ops</p>
            <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">
              {data.redis.cacheHitRatePercent}% cache hit rate
            </p>
            <p className="text-[11px] text-slate-500">
              Hits {data.redis.cacheStats.hits} / Misses {data.redis.cacheStats.misses} • DB queries:{' '}
              {data.api.dbOperations.total}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-indigo-600" />
              Route Template Latency (p95 & Avg ms, 60s window)
            </CardTitle>
            <CardDescription>Normalized bounded route templates (zero IDs in labels)</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={routeChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 11 }} unit="ms" />
                <Tooltip />
                <Bar dataKey="avgMs" name="Avg ms" fill="#6366f1" radius={[4, 4, 0, 0]} />
                <Bar dataKey="p95Ms" name="p95 ms" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Business, SLA & Async Delivery KPIs</CardTitle>
            <CardDescription>
              Measured PostgreSQL & Kafka projection counts • Avg resolution: {data.business.avgResolutionMinutes} min
            </CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={businessChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="metric" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="value" name="Count" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {/* Route Table */}
      <Card>
        <CardHeader>
          <CardTitle>Top Routes (60s Sliding Window)</CardTitle>
          <CardDescription>
            PostgreSQL ({data.database.probeLatencyMs} ms) • Redis ({data.redis.probeLatencyMs} ms) • Kafka Projected Events: {data.business.kafkaProjectedEvents}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {data.api.routeBreakdown.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No HTTP requests recorded in the current 60s window yet.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Method & Route Template</TableHead>
                  <TableHead className="text-right">Requests</TableHead>
                  <TableHead className="text-right">Errors (4xx/5xx)</TableHead>
                  <TableHead className="text-right">Avg (ms)</TableHead>
                  <TableHead className="text-right">p95 (ms)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.api.routeBreakdown.map((row) => (
                  <TableRow key={`${row.method}-${row.route}`}>
                    <TableCell className="font-mono text-xs">
                      <Badge variant="default" className="mr-2">
                        {row.method}
                      </Badge>
                      {row.route}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{row.count}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      <span className={row.errorCount > 0 ? 'font-semibold text-rose-700' : 'text-slate-600'}>
                        {row.errorCount}
                      </span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{row.avgMs} ms</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{row.p95Ms} ms</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
