import {
  REDIS_FAULT_KEYS,
  type ActiveFaultStateEntry,
} from '@opspulse/shared-types';
import { faultRuntime } from '@opspulse/telemetry';
import { logger } from '../../common/logger.js';
import { getConfig } from '../../config/env.js';
import { getCacheStats } from '../../infrastructure/cache/cache.service.js';
import { ensureCacheRedisConnected } from '../../infrastructure/cache/redis.js';
import { prisma } from '../../infrastructure/database/prisma.js';
import { getBullMqQueueStats } from '../../infrastructure/jobs/queue-client.js';
import { apiMetrics } from '../../infrastructure/telemetry/telemetry.js';

export interface FaultKillSwitchState {
  active: boolean;
  source: 'env' | 'redis' | 'none';
  reason?: string;
  updatedAt?: string;
}

export interface FaultMetricSnapshot {
  capturedAt: string;
  apiRps1m: number;
  apiP95Ms: number;
  apiErrorRatePercent: number;
  apiTotalRequests: number;
  dbQueriesTotal: number;
  dbErrorsTotal: number;
  cacheHits: number;
  cacheMisses: number;
  cacheErrors: number;
  outboxPending: number;
  outboxPublished: number;
  outboxFailed: number;
  bullmqWaiting: number;
  bullmqDelayed: number;
  bullmqFailed: number;
  notificationsSent: number;
  notificationsFailed: number;
  kafkaProjectedEvents: number;
}

export const faultExperimentsControl = {
  async getKillSwitchState(): Promise<FaultKillSwitchState> {
    const config = getConfig();
    if (config.FAULT_INJECTION_GLOBAL_KILL_SWITCH) {
      return {
        active: true,
        source: 'env',
        reason: 'FAULT_INJECTION_GLOBAL_KILL_SWITCH=true in server configuration',
      };
    }

    try {
      const client = await ensureCacheRedisConnected();
      if (!client) {
        if (faultRuntime.isKillSwitchActive()) {
          return {
            active: true,
            source: 'redis',
            reason: 'Emergency fault kill switch active in runtime memory',
          };
        }
        return { active: false, source: 'none' };
      }

      const raw = await client.get(REDIS_FAULT_KEYS.KILL_SWITCH);
      if (!raw) {
        return { active: false, source: 'none' };
      }
      const parsed = JSON.parse(raw) as {
        active?: boolean;
        reason?: string;
        updatedAt?: string;
      };
      if (parsed.active) {
        return {
          active: true,
          source: 'redis',
          reason: parsed.reason,
          updatedAt: parsed.updatedAt,
        };
      }
      return { active: false, source: 'none', updatedAt: parsed.updatedAt };
    } catch (err) {
      logger.warn({ err }, 'Unable to read Redis fault kill switch state');
      return faultRuntime.isKillSwitchActive()
        ? { active: true, source: 'redis', reason: 'Runtime kill switch active' }
        : { active: false, source: 'none' };
    }
  },

  async setKillSwitchState(active: boolean, reason: string): Promise<void> {
    const client = await ensureCacheRedisConnected().catch(() => null);
    await faultRuntime.setKillSwitch(active, reason, client);
  },

  async activateFault(entry: ActiveFaultStateEntry): Promise<void> {
    const client = await ensureCacheRedisConnected().catch(() => null);
    await faultRuntime.activateFault(entry, client);
  },

  async deactivateFault(runId: string): Promise<void> {
    const client = await ensureCacheRedisConnected().catch(() => null);
    await faultRuntime.deactivateFaultByRunId(runId, client);
  },

  async syncActiveFaultsFromDb(
    activeRuns: Array<{
      id: string;
      experimentKey: string;
      environment: string;
      targetComponent: string;
      parameters: unknown;
      startedAt: Date | null;
      expiresAt: Date | null;
    }>,
  ): Promise<void> {
    const client = await ensureCacheRedisConnected().catch(() => null);
    const ks = await this.getKillSwitchState();
    const now = Date.now();
    const entries: ActiveFaultStateEntry[] = [];

    for (const run of activeRuns) {
      if (!run.expiresAt || run.expiresAt.getTime() <= now) continue;
      entries.push({
        runId: run.id,
        experimentKey: run.experimentKey as ActiveFaultStateEntry['experimentKey'],
        environment: run.environment,
        targetComponent: run.targetComponent,
        parameters:
          typeof run.parameters === 'object' && run.parameters !== null
            ? (run.parameters as Record<string, unknown>)
            : {},
        startedAt: (run.startedAt ?? new Date()).toISOString(),
        expiresAt: run.expiresAt.toISOString(),
      });
    }

    faultRuntime.replaceLocalSnapshot(entries, ks.active);
    await faultRuntime.syncToRedis(client);
  },

  async captureMetricSnapshot(): Promise<FaultMetricSnapshot> {
    const apiSnapshot = apiMetrics.getMeasuredApiSnapshot(60);
    const cacheStats = getCacheStats();

    const [bullmqStats, outboxGroups, notifGroups, kafkaAgg] = await Promise.all([
      getBullMqQueueStats().catch(() => []),
      prisma.outboxEvent
        .groupBy({ by: ['status'], _count: { _all: true } })
        .catch(() => []),
      prisma.notification
        .groupBy({ by: ['status'], _count: { _all: true } })
        .catch(() => []),
      prisma.analyticsEventProjection
        .aggregate({ _sum: { eventCount: true } })
        .catch(() => ({ _sum: { eventCount: 0 } })),
    ]);

    let bullmqWaiting = 0;
    let bullmqDelayed = 0;
    let bullmqFailed = 0;
    for (const q of bullmqStats) {
      bullmqWaiting += q.counts.waiting + q.counts.active;
      bullmqDelayed += q.counts.delayed;
      bullmqFailed += q.counts.failed;
    }

    let outboxPending = 0;
    let outboxPublished = 0;
    let outboxFailed = 0;
    for (const g of outboxGroups) {
      if (g.status === 'PENDING') outboxPending = g._count._all;
      if (g.status === 'PUBLISHED') outboxPublished = g._count._all;
      if (g.status === 'FAILED') outboxFailed = g._count._all;
    }

    let notificationsSent = 0;
    let notificationsFailed = 0;
    for (const g of notifGroups) {
      if (g.status === 'SENT') notificationsSent = g._count._all;
      if (g.status === 'FAILED') notificationsFailed = g._count._all;
    }

    return {
      capturedAt: new Date().toISOString(),
      apiRps1m: apiSnapshot.rps1m,
      apiP95Ms: apiSnapshot.latencyMs.p95,
      apiErrorRatePercent: apiSnapshot.errorRatePercent,
      apiTotalRequests: apiSnapshot.totalRequestsRecorded,
      dbQueriesTotal: apiSnapshot.dbOperations.total,
      dbErrorsTotal: apiSnapshot.dbOperations.errors,
      cacheHits: cacheStats.hits,
      cacheMisses: cacheStats.misses,
      cacheErrors: cacheStats.errors,
      outboxPending,
      outboxPublished,
      outboxFailed,
      bullmqWaiting,
      bullmqDelayed,
      bullmqFailed,
      notificationsSent,
      notificationsFailed,
      kafkaProjectedEvents: kafkaAgg._sum.eventCount ?? 0,
    };
  },
};
