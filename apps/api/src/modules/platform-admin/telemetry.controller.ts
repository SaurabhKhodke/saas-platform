import type { Request, Response } from 'express';
import {
  REDIS_TELEMETRY_KEYS,
  SIMULATION_ACTIVE_STATUSES,
  type TelemetryTraceStageEvent,
} from '@opspulse/shared-types';
import {
  aggregateCorrelatedTraces,
  faultRuntime,
  readRecentLiveTelemetryEvents,
  subscribeLocalTelemetryEvents,
} from '@opspulse/telemetry';
import type { Redis } from 'ioredis';
import { sendSuccess } from '../../common/response.js';
import { getConfig } from '../../config/env.js';
import { getCacheStats } from '../../infrastructure/cache/cache.service.js';
import { checkRedisHealth, ensureCacheRedisConnected } from '../../infrastructure/cache/redis.js';
import { checkDatabaseHealth, prisma } from '../../infrastructure/database/prisma.js';
import { apiMetrics } from '../../infrastructure/telemetry/telemetry.js';
import { platformAdminService } from './platform-admin.service.js';

function getObservabilityLinks() {
  const config = getConfig();
  return {
    grafanaUrl: config.GRAFANA_URL,
    prometheusUrl: config.PROMETHEUS_URL,
    tempoUrl: config.TEMPO_URL,
    lokiUrl: config.LOKI_URL ?? null,
    otelEnabled: config.OTEL_ENABLED,
  };
}

async function getActiveSimulationSummary() {
  return prisma.simulationRun.findFirst({
    where: { status: { in: [...SIMULATION_ACTIVE_STATUSES] } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      scenario: true,
      status: true,
      trafficProfile: true,
      virtualUsers: true,
      targetRps: true,
      attemptedCount: true,
      succeededCount: true,
      failedCount: true,
      startedAt: true,
    },
  });
}

async function getCompactQueueSummary() {
  const [outboxGroups, activeWorkflows, recentFailed] = await Promise.all([
    prisma.outboxEvent.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.workflowExecution.count({ where: { status: 'RUNNING' } }),
    prisma.outboxEvent.count({ where: { status: 'FAILED' } }),
  ]);

  const outbox = { pending: 0, published: 0, failed: 0 };
  for (const row of outboxGroups) {
    if (row.status === 'PENDING') outbox.pending = row._count._all;
    if (row.status === 'PUBLISHED') outbox.published = row._count._all;
    if (row.status === 'FAILED') outbox.failed = row._count._all;
  }
  return { outbox, activeWorkflows, recentFailed };
}

export const telemetryController = {
  async getLiveTraces(req: Request, res: Response): Promise<void> {
    const simulationRunId =
      typeof req.query.simulationRunId === 'string' && req.query.simulationRunId.trim()
        ? req.query.simulationRunId.trim()
        : undefined;
    const outcomeFilter =
      typeof req.query.outcome === 'string' && req.query.outcome.trim()
        ? req.query.outcome.trim().toUpperCase()
        : undefined;
    const routeFilter =
      typeof req.query.route === 'string' && req.query.route.trim()
        ? req.query.route.trim().toLowerCase()
        : undefined;

    const redis = await ensureCacheRedisConnected();
    const events = await readRecentLiveTelemetryEvents(redis, 240);
    let traces = aggregateCorrelatedTraces(events);

    if (simulationRunId) {
      traces = traces.filter((t) => t.simulationRunId === simulationRunId);
    }
    if (outcomeFilter && outcomeFilter !== 'ALL') {
      traces = traces.filter((t) => t.outcome === outcomeFilter);
    }
    if (routeFilter) {
      traces = traces.filter((t) => t.routeTemplate.toLowerCase().includes(routeFilter));
    }

    const [activeSimulation, queueSummary] = await Promise.all([
      getActiveSimulationSummary(),
      getCompactQueueSummary(),
    ]);

    sendSuccess(res, 200, {
      traces: traces.slice(0, 80),
      apiMetrics: apiMetrics.getMeasuredApiSnapshot(60),
      activeSimulation,
      queueSummary,
      observabilityLinks: getObservabilityLinks(),
    });
  },

  async streamLiveTelemetry(req: Request, res: Response): Promise<void> {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (eventName: string, payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const redis = await ensureCacheRedisConnected();
    const [initialEvents, activeSimulation, queueSummary] = await Promise.all([
      readRecentLiveTelemetryEvents(redis, 240),
      getActiveSimulationSummary(),
      getCompactQueueSummary(),
    ]);

    writeEvent('init', {
      traces: aggregateCorrelatedTraces(initialEvents).slice(0, 60),
      apiMetrics: apiMetrics.getMeasuredApiSnapshot(60),
      activeSimulation,
      activeFaults: faultRuntime.getActiveFaults(),
      queueSummary,
      observabilityLinks: getObservabilityLinks(),
      timestamp: new Date().toISOString(),
    });

    let subClient: Redis | null = null;
    let unsubscribeLocal: (() => void) | null = null;

    if (redis) {
      try {
        subClient = redis.duplicate({ lazyConnect: true, enableOfflineQueue: false });
        subClient.on('error', () => undefined);
        await subClient.connect();
        await subClient.subscribe(REDIS_TELEMETRY_KEYS.LIVE_CHANNEL);
        subClient.on('message', (_channel, raw) => {
          try {
            const ev = JSON.parse(raw) as TelemetryTraceStageEvent;
            writeEvent('trace_event', ev);
          } catch {
            // Skip malformed pubsub entry
          }
        });
      } catch {
        subClient?.disconnect();
        subClient = null;
      }
    }

    if (!subClient) {
      unsubscribeLocal = subscribeLocalTelemetryEvents((ev) => {
        writeEvent('trace_event', ev);
      });
    }

    const snapshotTimer = setInterval(() => {
      void Promise.all([
        getActiveSimulationSummary(),
        getCompactQueueSummary(),
      ])
        .then(([sim, q]) => {
          writeEvent('system_snapshot', {
            apiMetrics: apiMetrics.getMeasuredApiSnapshot(60),
            activeSimulation: sim,
            activeFaults: faultRuntime.getActiveFaults(),
            queueSummary: q,
            timestamp: new Date().toISOString(),
          });
        })
        .catch(() => undefined);
    }, 3000);

    const cleanup = () => {
      clearInterval(snapshotTimer);
      unsubscribeLocal?.();
      if (subClient) {
        const s = subClient;
        subClient = null;
        void s
          .unsubscribe(REDIS_TELEMETRY_KEYS.LIVE_CHANNEL)
          .catch(() => undefined)
          .finally(() => {
            s.disconnect();
          });
      }
      if (!res.writableEnded) {
        res.end();
      }
    };

    req.on('close', cleanup);
  },

  async getSystemAnalytics(_req: Request, res: Response): Promise<void> {
    const config = getConfig();
    const memory = process.memoryUsage();
    const now = new Date();

    const [
      dbHealth,
      redisHealth,
      queueExplorer,
      totalTenants,
      activeUsers,
      totalCustomers,
      totalTickets,
      openBacklog,
      resolvedTickets,
      slaOverdueCount,
      notifSent,
      notifFailed,
      resolvedDurations,
      projectionsCount,
    ] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth(),
      platformAdminService.getQueueExplorer(),
      prisma.tenant.count(),
      prisma.user.count({ where: { status: 'ACTIVE' } }),
      prisma.customer.count({ where: { archivedAt: null } }),
      prisma.ticket.count(),
      prisma.ticket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING', 'ESCALATED'] } } }),
      prisma.ticket.count({ where: { status: { in: ['RESOLVED', 'CLOSED'] } } }),
      prisma.ticket.count({
        where: {
          status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING', 'ESCALATED'] },
          dueAt: { lt: now },
        },
      }),
      prisma.notification.count({ where: { status: 'SENT' } }),
      prisma.notification.count({ where: { status: 'FAILED' } }),
      prisma.ticket.findMany({
        where: { resolvedAt: { not: null } },
        select: { createdAt: true, resolvedAt: true },
        orderBy: { resolvedAt: 'desc' },
        take: 200,
      }),
      prisma.analyticsEventProjection.aggregate({
        _sum: { eventCount: true },
      }),
    ]);

    const avgResolutionMinutes =
      resolvedDurations.length > 0
        ? Math.round(
            (resolvedDurations.reduce((sum, t) => {
              const diffMs = (t.resolvedAt?.getTime() ?? t.createdAt.getTime()) - t.createdAt.getTime();
              return sum + Math.max(0, diffMs) / 60_000;
            }, 0) /
              resolvedDurations.length) *
              10,
          ) / 10
        : 0;

    const cache = getCacheStats();
    const cacheTotal = cache.hits + cache.misses;
    const cacheHitRatePercent =
      cacheTotal > 0 ? Math.round((cache.hits / cacheTotal) * 1000) / 10 : 0;

    sendSuccess(res, 200, {
      measuredWindowSeconds: 60,
      semantics:
        'API RPS, latency quantiles, error rate, event-loop lag, and cache counters are directly measured by @opspulse/telemetry inside the running API process (60s sliding window); business counts reflect canonical PostgreSQL state.',
      api: apiMetrics.getMeasuredApiSnapshot(60),
      nodeRuntime: {
        environment: config.DEPLOY_ENVIRONMENT,
        nodeVersion: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        heapTotalBytes: memory.heapTotal,
      },
      database: {
        status: dbHealth.ok ? 'up' : 'down',
        probeLatencyMs: dbHealth.latencyMs,
      },
      redis: {
        status: redisHealth.ok ? 'up' : 'down',
        probeLatencyMs: redisHealth.latencyMs,
        usedMemoryBytes: redisHealth.usedMemoryBytes ?? null,
        connectedClients: redisHealth.connectedClients ?? null,
        cacheStats: cache,
        cacheHitRatePercent,
      },
      queues: queueExplorer,
      business: {
        totalTenants,
        activeUsers,
        totalCustomers,
        totalTickets,
        openBacklog,
        resolvedTickets,
        slaOverdueCount,
        notificationsSent: notifSent,
        notificationsFailed: notifFailed,
        avgResolutionMinutes,
        kafkaProjectedEvents: projectionsCount._sum.eventCount ?? 0,
      },
      observabilityLinks: getObservabilityLinks(),
    });
  },
};
