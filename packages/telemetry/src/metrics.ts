import http from 'node:http';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const NUMERIC_SEGMENT_PATTERN = /\/\d+(?=\/|$)/g;

export function normalizeRouteTemplate(rawPath: string): string {
  const withoutQuery = (rawPath.split('?')[0] ?? '/').trim() || '/';
  let normalized = withoutQuery
    .replace(UUID_PATTERN, ':id')
    .replace(NUMERIC_SEGMENT_PATTERN, '/:id')
    .replace(/\/+/g, '/');
  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, '') || '/';
  }
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

export function getStatusClass(statusCode: number): '2xx' | '3xx' | '4xx' | '5xx' | 'other' {
  if (statusCode >= 200 && statusCode < 300) return '2xx';
  if (statusCode >= 300 && statusCode < 400) return '3xx';
  if (statusCode >= 400 && statusCode < 500) return '4xx';
  if (statusCode >= 500 && statusCode < 600) return '5xx';
  return 'other';
}

interface HttpTimingSample {
  ts: number;
  method: string;
  route: string;
  statusCode: number;
  durationMs: number;
}

export interface MeasuredApiSnapshot {
  windowSeconds: number;
  measuredAt: string;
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
  workerOperations: Array<{
    component: string;
    queue: string;
    outcome: string;
    count: number;
  }>;
  cacheOperations: Record<string, number>;
  dbOperations: {
    total: number;
    errors: number;
  };
}

export class OpsPulseMetrics {
  public readonly registry: Registry;
  public readonly serviceName: string;
  public readonly httpRequestsTotal: Counter<'method' | 'route' | 'status_class'>;
  public readonly httpRequestDurationMs: Histogram<'method' | 'route' | 'status_class'>;
  public readonly httpActiveRequests: Gauge<string>;
  public readonly httpRateLimitedTotal: Counter<'route'>;
  public readonly httpTimeoutsTotal: Counter<'route'>;
  public readonly dbQueriesTotal: Counter<'operation' | 'outcome'>;
  public readonly dbQueryDurationMs: Histogram<'operation'>;
  public readonly cacheOperationsTotal: Counter<'outcome'>;
  public readonly workerOperationsTotal: Counter<'component' | 'queue' | 'outcome'>;
  public readonly workerDurationMs: Histogram<'component' | 'queue'>;
  public readonly faultInjectionsTotal: Counter<'experiment'>;
  public readonly eventLoopLagGauge: Gauge<string>;

  private readonly elMonitor: IntervalHistogram;
  private readonly recentSamples: HttpTimingSample[] = [];
  private activeRequestsCount = 0;
  private totalRequestsCount = 0;
  private totalRateLimited = 0;
  private totalTimeouts = 0;
  private totalDbQueries = 0;
  private totalDbErrors = 0;
  private readonly cacheCounts: Record<string, number> = {
    hit: 0,
    miss: 0,
    error: 0,
    invalidation: 0,
    fallback: 0,
  };
  private readonly workerCounts = new Map<string, number>();

  constructor(serviceName: string) {
    this.serviceName = serviceName;
    this.registry = new Registry();
    this.registry.setDefaultLabels({ service: serviceName });
    collectDefaultMetrics({ register: this.registry });

    this.elMonitor = monitorEventLoopDelay({ resolution: 20 });
    this.elMonitor.enable();

    this.eventLoopLagGauge = new Gauge({
      name: 'opspulse_nodejs_event_loop_lag_ms',
      help: 'Measured Node.js event loop delay mean in milliseconds',
      registers: [this.registry],
    });

    this.httpRequestsTotal = new Counter({
      name: 'opspulse_http_requests_total',
      help: 'Total HTTP requests partitioned by bounded route template and status class',
      labelNames: ['method', 'route', 'status_class'] as const,
      registers: [this.registry],
    });

    this.httpRequestDurationMs = new Histogram({
      name: 'opspulse_http_request_duration_ms',
      help: 'HTTP request latency in milliseconds',
      labelNames: ['method', 'route', 'status_class'] as const,
      buckets: [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000],
      registers: [this.registry],
    });

    this.httpActiveRequests = new Gauge({
      name: 'opspulse_http_active_requests',
      help: 'Currently in-flight HTTP requests',
      registers: [this.registry],
    });

    this.httpRateLimitedTotal = new Counter({
      name: 'opspulse_http_rate_limited_total',
      help: 'Total HTTP 429 rate-limited requests',
      labelNames: ['route'] as const,
      registers: [this.registry],
    });

    this.httpTimeoutsTotal = new Counter({
      name: 'opspulse_http_timeouts_total',
      help: 'Total HTTP timeout errors (408/504)',
      labelNames: ['route'] as const,
      registers: [this.registry],
    });

    this.dbQueriesTotal = new Counter({
      name: 'opspulse_db_queries_total',
      help: 'Total measured database operations',
      labelNames: ['operation', 'outcome'] as const,
      registers: [this.registry],
    });

    this.dbQueryDurationMs = new Histogram({
      name: 'opspulse_db_query_duration_ms',
      help: 'Measured database operation duration in milliseconds',
      labelNames: ['operation'] as const,
      buckets: [1, 2, 5, 10, 25, 50, 100, 250, 500],
      registers: [this.registry],
    });

    this.cacheOperationsTotal = new Counter({
      name: 'opspulse_cache_operations_total',
      help: 'Total Redis cache-aside operations',
      labelNames: ['outcome'] as const,
      registers: [this.registry],
    });

    this.workerOperationsTotal = new Counter({
      name: 'opspulse_worker_operations_total',
      help: 'Total background worker and broker operations',
      labelNames: ['component', 'queue', 'outcome'] as const,
      registers: [this.registry],
    });

    this.workerDurationMs = new Histogram({
      name: 'opspulse_worker_duration_ms',
      help: 'Measured background worker execution duration in milliseconds',
      labelNames: ['component', 'queue'] as const,
      buckets: [2, 5, 10, 25, 50, 100, 250, 500, 1000, 5000],
      registers: [this.registry],
    });

    this.faultInjectionsTotal = new Counter({
      name: 'opspulse_fault_injections_total',
      help: 'Total controlled non-production fault injection triggers by experiment key',
      labelNames: ['experiment'] as const,
      registers: [this.registry],
    });
  }

  incrementActiveRequest(): void {
    this.activeRequestsCount += 1;
    this.httpActiveRequests.inc();
  }

  decrementActiveRequest(): void {
    this.activeRequestsCount = Math.max(0, this.activeRequestsCount - 1);
    this.httpActiveRequests.dec();
  }

  recordHttpRequest(params: {
    method: string;
    routeTemplate: string;
    statusCode: number;
    durationMs: number;
  }): void {
    const route = normalizeRouteTemplate(params.routeTemplate);
    const method = params.method.toUpperCase();
    const statusClass = getStatusClass(params.statusCode);
    const safeDuration = Math.max(0, params.durationMs);

    this.totalRequestsCount += 1;
    this.httpRequestsTotal.inc({ method, route, status_class: statusClass });
    this.httpRequestDurationMs.observe({ method, route, status_class: statusClass }, safeDuration);

    if (params.statusCode === 429) {
      this.totalRateLimited += 1;
      this.httpRateLimitedTotal.inc({ route });
    }
    if (params.statusCode === 408 || params.statusCode === 504) {
      this.totalTimeouts += 1;
      this.httpTimeoutsTotal.inc({ route });
    }

    const now = Date.now();
    this.recentSamples.push({
      ts: now,
      method,
      route,
      statusCode: params.statusCode,
      durationMs: safeDuration,
    });
    if (this.recentSamples.length > 5000) {
      this.recentSamples.splice(0, this.recentSamples.length - 4000);
    }
  }

  recordDbOperation(operation: string, durationMs: number, ok: boolean): void {
    const op = operation.slice(0, 48);
    this.totalDbQueries += 1;
    if (!ok) this.totalDbErrors += 1;
    this.dbQueriesTotal.inc({ operation: op, outcome: ok ? 'ok' : 'error' });
    this.dbQueryDurationMs.observe({ operation: op }, Math.max(0, durationMs));
  }

  recordCacheOperation(outcome: 'hit' | 'miss' | 'error' | 'invalidation' | 'fallback'): void {
    this.cacheCounts[outcome] = (this.cacheCounts[outcome] ?? 0) + 1;
    this.cacheOperationsTotal.inc({ outcome });
  }

  recordWorkerOperation(params: {
    component: string;
    queue: string;
    outcome: 'success' | 'duplicate' | 'retried' | 'dead_lettered' | 'failed';
    durationMs: number;
  }): void {
    this.workerOperationsTotal.inc({
      component: params.component,
      queue: params.queue,
      outcome: params.outcome,
    });
    this.workerDurationMs.observe(
      { component: params.component, queue: params.queue },
      Math.max(0, params.durationMs),
    );
    const mapKey = `${params.component}|${params.queue}|${params.outcome}`;
    this.workerCounts.set(mapKey, (this.workerCounts.get(mapKey) ?? 0) + 1);
  }

  recordFaultInjection(experimentKey: string): void {
    this.faultInjectionsTotal.inc({ experiment: experimentKey.slice(0, 64) });
  }

  async renderPrometheusMetrics(): Promise<string> {
    this.eventLoopLagGauge.set(Math.round((this.elMonitor.mean / 1_000_000) * 100) / 100);
    return this.registry.metrics();
  }

  getMeasuredApiSnapshot(windowSeconds = 60): MeasuredApiSnapshot {
    const cutoff = Date.now() - windowSeconds * 1000;
    while (this.recentSamples.length > 0 && this.recentSamples[0]!.ts < cutoff) {
      this.recentSamples.shift();
    }

    const durations = this.recentSamples.map((s) => s.durationMs).sort((a, b) => a - b);
    const percentile = (p: number) => {
      if (durations.length === 0) return 0;
      const idx = Math.min(
        durations.length - 1,
        Math.max(0, Math.ceil((p / 100) * durations.length) - 1),
      );
      return Math.round((durations[idx] ?? 0) * 10) / 10;
    };

    const windowCount = this.recentSamples.length;
    const errorCount = this.recentSamples.filter((s) => s.statusCode >= 500 || s.statusCode === 0).length;
    const avgDuration =
      durations.length > 0
        ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10
        : 0;

    const routeMap = new Map<string, { method: string; route: string; durations: number[]; errorCount: number }>();
    for (const s of this.recentSamples) {
      const k = `${s.method} ${s.route}`;
      let entry = routeMap.get(k);
      if (!entry) {
        entry = { method: s.method, route: s.route, durations: [], errorCount: 0 };
        routeMap.set(k, entry);
      }
      entry.durations.push(s.durationMs);
      if (s.statusCode >= 400) {
        entry.errorCount += 1;
      }
    }

    const routeBreakdown = [...routeMap.values()]
      .map((entry) => {
        const sorted = [...entry.durations].sort((a, b) => a - b);
        const p95Idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
        return {
          method: entry.method,
          route: entry.route,
          count: sorted.length,
          errorCount: entry.errorCount,
          avgMs: Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 10) / 10,
          p95Ms: Math.round((sorted[p95Idx] ?? 0) * 10) / 10,
        };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    const workerOperations = [...this.workerCounts.entries()].map(([key, count]) => {
      const [component, queue, outcome] = key.split('|');
      return {
        component: component ?? 'unknown',
        queue: queue ?? 'default',
        outcome: outcome ?? 'unknown',
        count,
      };
    });

    const meanNs = Number.isFinite(this.elMonitor.mean) ? this.elMonitor.mean : 0;
    const p95Ns = Number.isFinite(this.elMonitor.percentile(95)) ? this.elMonitor.percentile(95) : 0;
    const maxNs = Number.isFinite(this.elMonitor.max) ? this.elMonitor.max : 0;

    return {
      windowSeconds,
      measuredAt: new Date().toISOString(),
      rps1m: Math.round((windowCount / Math.max(1, windowSeconds)) * 100) / 100,
      rpm1m: Math.round((windowCount / Math.max(1, windowSeconds)) * 60 * 10) / 10,
      totalRequestsRecorded: this.totalRequestsCount,
      windowRequestCount: windowCount,
      errorCountWindow: errorCount,
      errorRatePercent:
        windowCount > 0 ? Math.round((errorCount / windowCount) * 10000) / 100 : 0,
      activeRequests: this.activeRequestsCount,
      rateLimitedTotal: this.totalRateLimited,
      timeoutsTotal: this.totalTimeouts,
      latencyMs: {
        p50: percentile(50),
        p90: percentile(90),
        p95: percentile(95),
        p99: percentile(99),
        avg: avgDuration,
      },
      eventLoopLagMs: {
        mean: Math.round((meanNs / 1_000_000) * 100) / 100,
        p95: Math.round((p95Ns / 1_000_000) * 100) / 100,
        max: Math.round((maxNs / 1_000_000) * 100) / 100,
      },
      routeBreakdown,
      workerOperations,
      cacheOperations: { ...this.cacheCounts },
      dbOperations: {
        total: this.totalDbQueries,
        errors: this.totalDbErrors,
      },
    };
  }

  close(): void {
    this.elMonitor.disable();
  }
}

let sharedMetricsInstance: OpsPulseMetrics | null = null;

export function getServiceMetrics(serviceName = 'opspulse-service'): OpsPulseMetrics {
  if (!sharedMetricsInstance) {
    sharedMetricsInstance = new OpsPulseMetrics(serviceName);
  }
  return sharedMetricsInstance;
}

export function startWorkerMetricsServer(params: {
  port?: number;
  serviceName: string;
}): http.Server | null {
  if (!params.port) {
    return null;
  }
  const metrics = getServiceMetrics(params.serviceName);
  const server = http.createServer((req, res) => {
    if (req.url === '/metrics') {
      void metrics
        .renderPrometheusMetrics()
        .then((body) => {
          res.writeHead(200, { 'Content-Type': metrics.registry.contentType });
          res.end(body);
        })
        .catch(() => {
          res.writeHead(500);
          res.end('metrics_error');
        });
      return;
    }
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', service: params.serviceName }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('error', () => {
    // Do not crash worker if metrics port is unavailable in multi-run dev environments
  });
  server.listen(params.port, '0.0.0.0');
  server.unref();
  return server;
}
