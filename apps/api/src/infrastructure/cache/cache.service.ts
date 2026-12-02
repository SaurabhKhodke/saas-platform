import { randomUUID } from 'node:crypto';
import {
  faultRuntime,
  publishVisualizerBatch,
  type PublishVisualizerInput,
} from '@opspulse/telemetry';
import { logger } from '../../common/logger.js';
import { getConfig } from '../../config/env.js';
import {
  apiMetrics,
  getTelemetryCorrelationContext,
  recordActiveRequestStage,
} from '../telemetry/telemetry.js';
import { ensureCacheRedisConnected } from './redis.js';

function sanitizeCacheKey(key: string): string {
  // Preserve structural prefix/suffix while compacting full UUID segments
  return key.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    (uuid) => `${uuid.slice(0, 8)}...`,
  );
}

export interface CacheStats {
  hits: number;
  misses: number;
  errors: number;
  invalidations: number;
}

const stats: CacheStats = {
  hits: 0,
  misses: 0,
  errors: 0,
  invalidations: 0,
};

const CACHE_KEY_PREFIX = 'opspulse:cache';

export function buildTenantCacheKey(tenantId: string, suffix: string): string {
  return `${CACHE_KEY_PREFIX}:tenant:${tenantId}:${suffix}`;
}

export function getCacheStats(): CacheStats {
  return { ...stats };
}

export function resetCacheStatsForTests(): void {
  stats.hits = 0;
  stats.misses = 0;
  stats.errors = 0;
  stats.invalidations = 0;
}

export const cacheService = {
  /**
   * Cache-aside helper: tries Redis first, falls back cleanly to the canonical
   * PostgreSQL fetcher on cache miss or Redis outage, and populates Redis
   * best-effort with an explicit TTL.
   */
  async getOrSet<T>(params: {
    key: string;
    ttlSeconds?: number;
    fetcher: () => Promise<T>;
  }): Promise<{ value: T; cacheHit: boolean }> {
    const config = getConfig();
    const ttl = params.ttlSeconds ?? config.REDIS_CACHE_TTL_SECONDS;
    const cacheFault = faultRuntime.getActiveFault('redis_cache_unavailable');
    const safeKey = sanitizeCacheKey(params.key);
    const { traceId, correlationId } = getTelemetryCorrelationContext();
    const opId = randomUUID();

    if (cacheFault) {
      const mode =
        cacheFault.parameters.mode === 'timeout_error' ? 'timeout_error' : 'short_circuit';
      stats.errors += 1;
      apiMetrics.recordCacheOperation(mode === 'timeout_error' ? 'error' : 'fallback');
      recordActiveRequestStage({
        stage: 'api.redis.fault',
        component: 'redis',
        operation:
          mode === 'timeout_error'
            ? 'Redis simulated error -> PostgreSQL fallback'
            : 'Redis cache unavailable (fault bypassed)',
        durationMs: 0.2,
        status: 'error',
        safeDetail: `mode=${mode}`,
        startedAt: new Date().toISOString(),
      });
      const faultRedis = await ensureCacheRedisConnected();
      void publishVisualizerBatch(
        [
          {
            traceId,
            correlationId,
            technology: 'redis',
            eventType: 'redis.command_get',
            source: 'app',
            destination: 'redis-client',
            operationId: opId,
            status: 'processing',
            label: `GET ${safeKey}`,
            metadata: { command: 'GET', key: safeKey, faultMode: mode },
          },
          {
            traceId,
            correlationId,
            technology: 'redis',
            eventType: 'redis.cache_fault',
            source: 'redis-client',
            destination: 'redis-server',
            operationId: opId,
            status: 'error',
            durationMs: 0.2,
            label: `Fault bypassed (${mode}) -> PostgreSQL`,
            metadata: { command: 'GET', key: safeKey, faultMode: mode, fallback: 'postgresql' },
          },
        ],
        faultRedis,
      );
      const fallbackValue = await params.fetcher();
      return {
        value: fallbackValue,
        cacheHit: false,
      };
    }

    const redis = await ensureCacheRedisConnected();
    if (redis) {
      try {
        const redisStart = performance.now();
        const cached = await redis.get(params.key);
        const redisMs = Math.max(0.1, Math.round((performance.now() - redisStart) * 10) / 10);
        if (cached !== null) {
          stats.hits += 1;
          apiMetrics.recordCacheOperation('hit');
          recordActiveRequestStage({
            stage: 'api.redis',
            component: 'redis',
            operation: 'Redis GET (hit)',
            durationMs: redisMs,
            status: 'ok',
            startedAt: new Date().toISOString(),
          });
          void publishVisualizerBatch(
            [
              {
                traceId,
                correlationId,
                technology: 'redis',
                eventType: 'redis.command_initiated',
                source: 'app',
                destination: 'redis-client',
                operationId: opId,
                status: 'processing',
                label: `GET ${safeKey}`,
                metadata: { command: 'GET', key: safeKey },
              },
              {
                traceId,
                correlationId,
                technology: 'redis',
                eventType: 'redis.command_get',
                source: 'redis-client',
                destination: 'redis-server',
                operationId: opId,
                status: 'processing',
                label: `GET ${safeKey}`,
                metadata: { command: 'GET', key: safeKey },
              },
              {
                traceId,
                correlationId,
                technology: 'redis',
                eventType: 'redis.key_lookup',
                source: 'redis-server',
                destination: 'redis-keyspace',
                operationId: opId,
                status: 'hit',
                durationMs: redisMs,
                label: `Key found: ${safeKey}`,
                metadata: { command: 'GET', key: safeKey, outcome: 'HIT', valueRedacted: true },
              },
              {
                traceId,
                correlationId,
                technology: 'redis',
                eventType: 'redis.cache_hit',
                source: 'redis-keyspace',
                destination: 'app',
                operationId: opId,
                status: 'hit',
                durationMs: redisMs,
                label: `HIT (${redisMs}ms) -> App`,
                metadata: { command: 'GET', key: safeKey, outcome: 'HIT' },
              },
            ],
            redis,
          );
          return {
            value: JSON.parse(cached) as T,
            cacheHit: true,
          };
        }
        stats.misses += 1;
        apiMetrics.recordCacheOperation('miss');
        recordActiveRequestStage({
          stage: 'api.redis',
          component: 'redis',
          operation: 'Redis GET (miss)',
          durationMs: redisMs,
          status: 'ok',
          startedAt: new Date().toISOString(),
        });
        void publishVisualizerBatch(
          [
            {
              traceId,
              correlationId,
              technology: 'redis',
              eventType: 'redis.command_initiated',
              source: 'app',
              destination: 'redis-client',
              operationId: opId,
              status: 'processing',
              label: `GET ${safeKey}`,
              metadata: { command: 'GET', key: safeKey },
            },
            {
              traceId,
              correlationId,
              technology: 'redis',
              eventType: 'redis.command_get',
              source: 'redis-client',
              destination: 'redis-server',
              operationId: opId,
              status: 'processing',
              label: `GET ${safeKey}`,
              metadata: { command: 'GET', key: safeKey },
            },
            {
              traceId,
              correlationId,
              technology: 'redis',
              eventType: 'redis.key_lookup',
              source: 'redis-server',
              destination: 'redis-keyspace',
              operationId: opId,
              status: 'miss',
              durationMs: redisMs,
              label: `Key miss: ${safeKey}`,
              metadata: { command: 'GET', key: safeKey, outcome: 'MISS' },
            },
            {
              traceId,
              correlationId,
              technology: 'redis',
              eventType: 'redis.cache_miss',
              source: 'redis-keyspace',
              destination: 'app',
              operationId: opId,
              status: 'miss',
              durationMs: redisMs,
              label: `MISS (nil) -> Fetch DB`,
              metadata: { command: 'GET', key: safeKey, outcome: 'MISS' },
            },
          ],
          redis,
        );
      } catch (err) {
        stats.errors += 1;
        apiMetrics.recordCacheOperation('error');
        logger.warn({ err, key: params.key }, 'Redis cache read failed; falling back to PostgreSQL');
      }
    } else {
      stats.errors += 1;
      apiMetrics.recordCacheOperation('fallback');
    }

    const freshValue = await params.fetcher();

    if (redis && freshValue !== null && freshValue !== undefined) {
      try {
        const setStart = performance.now();
        await redis.set(params.key, JSON.stringify(freshValue), 'EX', ttl);
        const setMs = Math.max(0.1, Math.round((performance.now() - setStart) * 10) / 10);
        const setOpId = `${opId}:set`;
        const setEvents: PublishVisualizerInput[] = [
          {
            traceId,
            correlationId,
            technology: 'redis',
            eventType: 'redis.command_set',
            source: 'app',
            destination: 'redis-client',
            operationId: setOpId,
            status: 'processing',
            label: `SET ${safeKey} EX ${ttl}s`,
            metadata: { command: 'SET', key: safeKey, ttlSeconds: ttl, valueRedacted: true },
          },
          {
            traceId,
            correlationId,
            technology: 'redis',
            eventType: 'redis.key_written',
            source: 'redis-server',
            destination: 'redis-keyspace',
            operationId: setOpId,
            status: 'success',
            durationMs: setMs,
            label: `Stored ${safeKey} (TTL ${ttl}s)`,
            metadata: { command: 'SET', key: safeKey, ttlSeconds: ttl },
          },
          {
            traceId,
            correlationId,
            technology: 'redis',
            eventType: 'redis.set_confirmed',
            source: 'redis-keyspace',
            destination: 'app',
            operationId: setOpId,
            status: 'success',
            durationMs: setMs,
            label: `SET OK (${setMs}ms)`,
            metadata: { command: 'SET', key: safeKey, result: 'OK', ttlSeconds: ttl },
          },
        ];
        void publishVisualizerBatch(setEvents, redis);
      } catch (err) {
        stats.errors += 1;
        logger.warn({ err, key: params.key }, 'Redis cache write failed; continuing safely');
      }
    }

    return {
      value: freshValue,
      cacheHit: false,
    };
  },

  async invalidateKeys(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const redis = await ensureCacheRedisConnected();
    if (!redis) return;
    const { traceId, correlationId } = getTelemetryCorrelationContext();
    const opId = randomUUID();
    const safeKeys = keys.map(sanitizeCacheKey);
    try {
      const startedAt = performance.now();
      const deletedCount = await redis.del(...keys);
      const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
      stats.invalidations += keys.length;
      void publishVisualizerBatch(
        [
          {
            traceId,
            correlationId,
            technology: 'redis',
            eventType: 'redis.command_del',
            source: 'app',
            destination: 'redis-server',
            operationId: opId,
            status: 'processing',
            label: `DEL ${safeKeys[0]}${keys.length > 1 ? ` (+${keys.length - 1})` : ''}`,
            metadata: { command: 'DEL', keys: safeKeys, requestedCount: keys.length },
          },
          {
            traceId,
            correlationId,
            technology: 'redis',
            eventType: 'redis.key_deleted',
            source: 'redis-server',
            destination: 'redis-keyspace',
            operationId: opId,
            status: 'success',
            durationMs,
            label: `Deleted ${deletedCount} key(s)`,
            metadata: { command: 'DEL', keys: safeKeys, deletedCount },
          },
        ],
        redis,
      );
    } catch (err) {
      stats.errors += 1;
      logger.warn({ err, keys }, 'Redis cache invalidation failed');
    }
  },

  async invalidatePrefix(prefixKey: string): Promise<void> {
    const redis = await ensureCacheRedisConnected();
    if (!redis) return;
    const { traceId, correlationId } = getTelemetryCorrelationContext();
    const opId = randomUUID();
    const safePrefix = sanitizeCacheKey(prefixKey);
    try {
      const startedAt = performance.now();
      let deletedTotal = 0;
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redis.scan(
          cursor,
          'MATCH',
          `${prefixKey}*`,
          'COUNT',
          50,
        );
        cursor = nextCursor;
        if (keys.length > 0) {
          deletedTotal += await redis.del(...keys);
          stats.invalidations += keys.length;
        }
      } while (cursor !== '0');
      if (deletedTotal > 0) {
        const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
        void publishVisualizerBatch(
          [
            {
              traceId,
              correlationId,
              technology: 'redis',
              eventType: 'redis.command_scan_del',
              source: 'app',
              destination: 'redis-server',
              operationId: opId,
              status: 'processing',
              label: `SCAN+DEL ${safePrefix}*`,
              metadata: { command: 'SCAN+DEL', prefix: safePrefix },
            },
            {
              traceId,
              correlationId,
              technology: 'redis',
              eventType: 'redis.key_deleted',
              source: 'redis-server',
              destination: 'redis-keyspace',
              operationId: opId,
              status: 'success',
              durationMs,
              label: `Invalidated ${deletedTotal} key(s)`,
              metadata: { command: 'SCAN+DEL', prefix: safePrefix, deletedCount: deletedTotal },
            },
          ],
          redis,
        );
      }
    } catch (err) {
      stats.errors += 1;
      logger.warn({ err, prefixKey }, 'Redis prefix invalidation failed');
    }
  },

  async invalidateTenantDashboard(tenantId: string): Promise<void> {
    await this.invalidatePrefix(buildTenantCacheKey(tenantId, 'dashboard:'));
  },
};
