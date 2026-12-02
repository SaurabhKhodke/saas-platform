import { useCallback, useEffect, useState } from 'react';
import { Activity, Cpu, Database, RefreshCw, Server } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/state-views';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';

interface InfrastructureResponse {
  environment: string;
  apiProcess: {
    status: string;
    uptimeSeconds: number;
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    nodeVersion: string;
  };
  dependencies: Array<{
    name: string;
    role: string;
    status: 'up' | 'down' | 'not_configured';
    latencyMs?: number;
    usedMemoryBytes?: number | null;
    connectedClients?: number | null;
    lastSeenAt?: string | null;
    queues?: string[];
    url?: string;
    phase: string;
  }>;
  cacheStats: {
    hits: number;
    misses: number;
    errors: number;
    invalidations: number;
  };
}

function formatMb(bytes: number | null | undefined): string {
  if (!bytes) return '—';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PlatformInfrastructurePage() {
  const [data, setData] = useState<InfrastructureResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<InfrastructureResponse>('/platform/infrastructure')
      .then((res) => {
        if (active) {
          setData(res.data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load infrastructure health.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  if (loading) {
    return <LoadingState label="Probing PostgreSQL, Redis, RabbitMQ, Kafka, and workers..." />;
  }
  if (error || !data) {
    return <ErrorState message={error ?? 'No infrastructure data.'} onRetry={reload} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Infrastructure Health
          </h1>
          <p className="text-xs text-slate-500">
            Live process telemetry, database/broker probes, and worker heartbeats.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={reload}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh probes
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>API Process ({data.apiProcess.nodeVersion})</span>
              <Cpu className="h-4 w-4 text-indigo-600" />
            </div>
            <p className="mt-1.5 text-lg font-bold text-slate-900">
              Up {data.apiProcess.uptimeSeconds}s
            </p>
            <p className="text-[11px] text-slate-500">
              RSS {formatMb(data.apiProcess.rssBytes)} • Heap {formatMb(data.apiProcess.heapUsedBytes)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Redis Cache Hits</span>
              <Activity className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1.5 text-lg font-bold tabular-nums text-slate-900">
              {data.cacheStats.hits}
            </p>
            <p className="text-[11px] text-slate-500">
              Misses: {data.cacheStats.misses} • Invalidations: {data.cacheStats.invalidations}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Cache Errors / Fallbacks</span>
              <Database className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-1.5 text-lg font-bold tabular-nums text-slate-900">
              {data.cacheStats.errors}
            </p>
            <p className="text-[11px] text-slate-500">
              Safe PostgreSQL fallbacks on cache errors
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Environment</span>
              <Server className="h-4 w-4 text-slate-700" />
            </div>
            <p className="mt-1.5 text-lg font-bold uppercase text-slate-900">
              {data.environment}
            </p>
            <p className="text-[11px] text-slate-500">Phase 5 active runtime</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Dependency Status Grid</CardTitle>
          <CardDescription>
            Live probes for PostgreSQL, Redis, RabbitMQ, Kafka, and independent worker processes.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {data.dependencies.map((dep) => (
            <div key={dep.name} className="rounded-lg border border-slate-200 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">{dep.name}</span>
                <Badge
                  variant={
                    dep.status === 'up'
                      ? 'success'
                      : dep.status === 'down'
                        ? 'danger'
                        : 'default'
                  }
                >
                  {dep.status === 'not_configured' ? `Planned (${dep.phase})` : dep.status.toUpperCase()}
                </Badge>
              </div>
              <p className="text-xs text-slate-600">{dep.role}</p>
              <div className="space-y-0.5 text-[11px] text-slate-500">
                {dep.latencyMs !== undefined && <p>Latency: {dep.latencyMs} ms</p>}
                {dep.usedMemoryBytes ? <p>Redis Memory: {formatMb(dep.usedMemoryBytes)}</p> : null}
                {dep.connectedClients ? <p>Clients: {dep.connectedClients}</p> : null}
                {dep.lastSeenAt && <p>Last heartbeat: {formatDateTime(dep.lastSeenAt)}</p>}
                {dep.queues && dep.queues.length > 0 && (
                  <p>Queues: {dep.queues.join(', ')}</p>
                )}
                {dep.url && (
                  <p>
                    <a
                      href={dep.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-indigo-600 underline hover:text-indigo-800"
                    >
                      {dep.url}
                    </a>
                  </p>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
