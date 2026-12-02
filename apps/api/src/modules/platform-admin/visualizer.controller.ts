import { randomBytes, randomUUID } from 'node:crypto';
import amqplib from 'amqplib';
import type { Request, Response } from 'express';
import { RABBITMQ_TOPOLOGY } from '@opspulse/event-contracts';
import {
  REDIS_VISUALIZER_KEYS,
  type VisualizerEvent,
  type VisualizerProbeAction,
} from '@opspulse/shared-types';
import {
  faultRuntime,
  isVisualizerEnabled,
  publishVisualizerBatch,
  readRecentVisualizerEvents,
  subscribeLocalVisualizerEvents,
  type PublishVisualizerInput,
} from '@opspulse/telemetry';
import type { VisualizerProbeInput } from '@opspulse/validation';
import type { Redis } from 'ioredis';
import { AppError } from '../../common/errors.js';
import { sendSuccess } from '../../common/response.js';
import { getConfig } from '../../config/env.js';
import {
  cacheService,
  getCacheStats,
} from '../../infrastructure/cache/cache.service.js';
import {
  checkRedisHealth,
  ensureCacheRedisConnected,
} from '../../infrastructure/cache/redis.js';
import { prisma } from '../../infrastructure/database/prisma.js';
import { getKafkaVisualizerTopology } from '../../infrastructure/event-streaming/kafka-inspector.js';
import { getBullMqQueueStats } from '../../infrastructure/jobs/queue-client.js';
import { getRabbitMqQueueStats } from '../../infrastructure/messaging/rabbitmq-inspector.js';
import { getTelemetryCorrelationContext } from '../../infrastructure/telemetry/telemetry.js';

function evaluateVisualizerProbeSafety() {
  const config = getConfig();
  const deployEnv = config.DEPLOY_ENVIRONMENT.toLowerCase();
  if (deployEnv === 'production') {
    return {
      allowed: false,
      reason: 'Interactive visualizer probes are disabled in production.',
    };
  }
  if (!config.visualizerAllowedProbeEnvironments.includes(deployEnv)) {
    return {
      allowed: false,
      reason: `Environment "${config.DEPLOY_ENVIRONMENT}" is not in VISUALIZER_ALLOWED_PROBE_ENVIRONMENTS.`,
    };
  }
  return { allowed: true, reason: null as string | null };
}

async function readSafeRedisKeyspaceOverview(redis: Redis | null) {
  if (!redis || redis.status !== 'ready') {
    return {
      dbSize: 0,
      sampleKeys: [] as Array<{ key: string; ttlSeconds: number }>,
    };
  }
  try {
    const dbSize = await redis.dbsize();
    const [, rawKeys] = await redis.scan('0', 'MATCH', 'opspulse:cache:*', 'COUNT', 25);
    const limited = rawKeys.slice(0, 12);
    const ttls = await Promise.all(limited.map((k) => redis.ttl(k).catch(() => -1)));
    const sampleKeys = limited.map((k, idx) => ({
      key: k.replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
        (u) => `${u.slice(0, 8)}...`,
      ),
      ttlSeconds: ttls[idx] ?? -1,
    }));
    return { dbSize, sampleKeys };
  } catch {
    return { dbSize: 0, sampleKeys: [] };
  }
}

async function buildVisualizerTopologySnapshot(redis: Redis | null) {
  const config = getConfig();
  const [
    redisHealth,
    redisKeyspace,
    bullmq,
    rabbitmq,
    kafka,
    outboxGroups,
    simActive,
  ] = await Promise.all([
    checkRedisHealth(),
    readSafeRedisKeyspaceOverview(redis),
    getBullMqQueueStats(),
    getRabbitMqQueueStats(),
    getKafkaVisualizerTopology(),
    prisma.outboxEvent.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.simulationRun.count({ where: { status: { in: ['QUEUED', 'RUNNING', 'STOPPING'] } } }),
  ]);

  const outbox = { pending: 0, published: 0, failed: 0 };
  for (const row of outboxGroups) {
    if (row.status === 'PENDING') outbox.pending = row._count._all;
    if (row.status === 'PUBLISHED') outbox.published = row._count._all;
    if (row.status === 'FAILED') outbox.failed = row._count._all;
  }

  return {
    timestamp: new Date().toISOString(),
    environment: config.DEPLOY_ENVIRONMENT,
    visualizerEnabled: isVisualizerEnabled(),
    probeSafety: evaluateVisualizerProbeSafety(),
    activeSimulations: simActive,
    activeFaults: faultRuntime.getActiveFaults(),
    outbox,
    redis: {
      status: redisHealth.ok ? 'available' : 'unavailable',
      latencyMs: redisHealth.latencyMs,
      usedMemoryBytes: redisHealth.usedMemoryBytes ?? 0,
      connectedClients: redisHealth.connectedClients ?? 0,
      dbSize: redisKeyspace.dbSize,
      cacheStats: getCacheStats(),
      sampleKeys: redisKeyspace.sampleKeys,
    },
    bullmq: {
      workerConcurrency: config.BULLMQ_WORKER_CONCURRENCY,
      prefix: config.BULLMQ_PREFIX,
      queues: bullmq,
    },
    rabbitmq: {
      status: rabbitmq.status,
      prefetch: 10,
      exchanges: [
        {
          name: RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
          type: 'topic',
          bindings: [
            { pattern: 'ticket.created', queue: RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT },
            { pattern: 'ticket.#', queue: RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER },
            { pattern: '#', queue: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT },
          ],
        },
        {
          name: RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS,
          type: 'direct',
          bindings: [
            {
              pattern: RABBITMQ_TOPOLOGY.ROUTING_KEYS.NOTIFICATION_SEND,
              queue: RABBITMQ_TOPOLOGY.QUEUES.NOTIFICATION_DISPATCH,
            },
          ],
        },
        {
          name: RABBITMQ_TOPOLOGY.EXCHANGES.DLX,
          type: 'direct',
          bindings: [
            { pattern: '*.dlq', queue: 'operational DLQs' },
          ],
        },
      ],
      queues: rabbitmq.queues,
    },
    kafka,
    instrumentationLimitations: {
      redis:
        'Visualizes client-observed Redis operations (GET hit/miss, SET EX, DEL, INCR/HSET/LPUSH/RPOP/EXPIRE/TTL) with cached values redacted; internal single-threaded Redis C event loop steps are represented logically.',
      rabbitmq:
        'Exchange publish confirmation, binding evaluation, delivery tag, ACK/requeue/DLQ events are observed directly from Outbox publisher ConfirmChannel and operational consumers; internal Erlang broker memory routing is shown logically from confirmed bindings.',
      kafka:
        'Partition number and baseOffset are captured verbatim from KafkaJS RecordMetadata returned on acks=-1 produce; consumer fetch, group rebalance, projection upsert, and offset commits come directly from the consumer process.',
      bullmq:
        'Job creation, delayed scheduling, worker active pickup, retry exponential backoff calculation, completed, failed, and stalled transitions reflect live BullMQ Queue and Worker events.',
    },
  };
}

export const visualizerController = {
  async getState(req: Request, res: Response): Promise<void> {
    const technology =
      typeof req.query.technology === 'string' ? req.query.technology.trim().toLowerCase() : 'all';
    const limit = Math.min(400, Math.max(20, Number(req.query.limit ?? 200) || 200));

    const redis = await ensureCacheRedisConnected();
    const [snapshot, events] = await Promise.all([
      buildVisualizerTopologySnapshot(redis),
      readRecentVisualizerEvents(redis, limit, technology),
    ]);

    sendSuccess(res, 200, {
      snapshot,
      events,
    });
  },

  async stream(req: Request, res: Response): Promise<void> {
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
    const [initialEvents, initialSnapshot] = await Promise.all([
      readRecentVisualizerEvents(redis, 200),
      buildVisualizerTopologySnapshot(redis),
    ]);

    writeEvent('init', {
      events: initialEvents,
      snapshot: initialSnapshot,
      timestamp: new Date().toISOString(),
    });

    // Coalesce high-frequency event bursts every 50ms to protect browser rendering
    const pendingBatch: VisualizerEvent[] = [];
    let flushTimer: NodeJS.Timeout | null = null;
    const flushBatch = () => {
      flushTimer = null;
      if (pendingBatch.length === 0) return;
      const chunk = pendingBatch.splice(0, 100);
      writeEvent('visualizer_batch', { events: chunk });
    };

    const enqueueOutgoing = (ev: VisualizerEvent) => {
      pendingBatch.push(ev);
      if (pendingBatch.length >= 40) {
        if (flushTimer) clearTimeout(flushTimer);
        flushBatch();
      } else if (!flushTimer) {
        flushTimer = setTimeout(flushBatch, 50);
      }
    };

    let subClient: Redis | null = null;
    let unsubscribeLocal: (() => void) | null = null;

    if (redis) {
      try {
        subClient = redis.duplicate({ lazyConnect: true, enableOfflineQueue: false });
        subClient.on('error', () => undefined);
        await subClient.connect();
        await subClient.subscribe(REDIS_VISUALIZER_KEYS.LIVE_CHANNEL);
        subClient.on('message', (_channel, raw) => {
          try {
            enqueueOutgoing(JSON.parse(raw) as VisualizerEvent);
          } catch {
            // Skip malformed entry
          }
        });
      } catch {
        subClient?.disconnect();
        subClient = null;
      }
    }

    if (!subClient) {
      unsubscribeLocal = subscribeLocalVisualizerEvents((ev) => {
        enqueueOutgoing(ev);
      });
    }

    const snapshotTimer = setInterval(() => {
      void buildVisualizerTopologySnapshot(redis)
        .then((snapshot) => {
          writeEvent('topology_snapshot', snapshot);
        })
        .catch(() => undefined);
    }, 3000);

    const cleanup = () => {
      clearInterval(snapshotTimer);
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      unsubscribeLocal?.();
      if (subClient) {
        const s = subClient;
        subClient = null;
        void s
          .unsubscribe(REDIS_VISUALIZER_KEYS.LIVE_CHANNEL)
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

  async runProbe(req: Request, res: Response): Promise<void> {
    const safety = evaluateVisualizerProbeSafety();
    if (!safety.allowed) {
      throw new AppError(403, 'VISUALIZER_PROBE_BLOCKED', safety.reason ?? 'Probe disabled.');
    }

    const input = req.body as VisualizerProbeInput;
    const action: VisualizerProbeAction = input.action;
    const suffix = input.keySuffix ?? 'default';
    const probeKey = `opspulse:cache:visualizer:probe:${suffix}`;
    const { traceId, correlationId } = getTelemetryCorrelationContext();
    let resultData: Record<string, unknown> = {};

    if (action === 'redis_cache_lookup') {
      const lookup = await cacheService.getOrSet({
        key: probeKey,
        ttlSeconds: input.ttlSeconds,
        fetcher: async () => ({
          generatedAt: new Date().toISOString(),
          source: 'postgresql-fallback-simulator',
        }),
      });
      resultData = {
        action,
        key: probeKey,
        cacheHit: lookup.cacheHit,
        ttlSeconds: input.ttlSeconds,
      };
    } else if (action === 'redis_cache_invalidate') {
      await cacheService.invalidateKeys(probeKey);
      resultData = {
        action,
        key: probeKey,
        invalidated: true,
      };
    } else if (action === 'redis_ops_lab') {
      const redis = await ensureCacheRedisConnected();
      if (!redis) {
        throw new AppError(503, 'REDIS_UNAVAILABLE', 'Redis is currently unavailable.');
      }
      const counterKey = `opspulse:cache:visualizer:lab:${suffix}:counter`;
      const hashKey = `opspulse:cache:visualizer:lab:${suffix}:hash`;
      const listKey = `opspulse:cache:visualizer:lab:${suffix}:list`;
      const opBase = randomUUID();
      const events: PublishVisualizerInput[] = [];

      const t0 = performance.now();
      const newCounter = await redis.incr(counterKey);
      await redis.expire(counterKey, input.ttlSeconds);
      const incrMs = Math.max(0.1, Math.round((performance.now() - t0) * 10) / 10);
      events.push(
        {
          traceId,
          correlationId,
          technology: 'redis',
          eventType: 'redis.command_incr',
          source: 'app',
          destination: 'redis-server',
          operationId: `${opBase}:incr`,
          status: 'processing',
          label: `INCR ${counterKey}`,
          metadata: { command: 'INCR', key: counterKey },
        },
        {
          traceId,
          correlationId,
          technology: 'redis',
          eventType: 'redis.key_written',
          source: 'redis-server',
          destination: 'redis-keyspace',
          operationId: `${opBase}:incr`,
          status: 'success',
          durationMs: incrMs,
          label: `INCR -> ${newCounter} (EXPIRE ${input.ttlSeconds}s)`,
          metadata: { command: 'INCR + EXPIRE', key: counterKey, value: newCounter, ttlSeconds: input.ttlSeconds },
        },
      );

      const t1 = performance.now();
      await redis.hset(hashKey, { probeRun: String(newCounter), updatedAt: new Date().toISOString() });
      await redis.expire(hashKey, input.ttlSeconds);
      await redis.hget(hashKey, 'probeRun');
      const hMs = Math.max(0.1, Math.round((performance.now() - t1) * 10) / 10);
      events.push({
        traceId,
        correlationId,
        technology: 'redis',
        eventType: 'redis.hash_ops',
        source: 'redis-server',
        destination: 'redis-keyspace',
        operationId: `${opBase}:hash`,
        status: 'hit',
        durationMs: hMs,
        label: `HSET + HGET ${hashKey}`,
        metadata: { command: 'HSET / HGET', key: hashKey, fields: ['probeRun', 'updatedAt'], ttlSeconds: input.ttlSeconds },
      });

      const t2 = performance.now();
      await redis.lpush(listKey, `item:${newCounter}`);
      await redis.rpop(listKey);
      const remainingTtl = await redis.ttl(counterKey);
      const lMs = Math.max(0.1, Math.round((performance.now() - t2) * 10) / 10);
      events.push({
        traceId,
        correlationId,
        technology: 'redis',
        eventType: 'redis.list_ttl_ops',
        source: 'redis-server',
        destination: 'redis-keyspace',
        operationId: `${opBase}:list`,
        status: 'success',
        durationMs: lMs,
        label: `LPUSH -> RPOP -> TTL (${remainingTtl}s)`,
        metadata: { command: 'LPUSH / RPOP / TTL', key: listKey, remainingTtlSeconds: remainingTtl },
      });

      await publishVisualizerBatch(events, redis);
      resultData = {
        action,
        counterKey,
        counterValue: newCounter,
        ttlSeconds: remainingTtl,
      };
    } else if (action === 'rabbitmq_unmatched_direct') {
      const config = getConfig();
      const routingKey = input.routingKey ?? 'visualizer.unmatched.route';
      const msgId = randomUUID();
      const redis = await ensureCacheRedisConnected();
      const startedAt = performance.now();

      const conn = await amqplib.connect(config.RABBITMQ_URL, { timeout: 3000 });
      try {
        const ch = await conn.createConfirmChannel();
        await ch.assertExchange(RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS, 'direct', { durable: true });

        const returnedPromise = new Promise<{ replyCode: number; replyText: string }>((resolve) => {
          const timer = setTimeout(() => resolve({ replyCode: 0, replyText: 'routed' }), 600);
          ch.once('return', (msg) => {
            clearTimeout(timer);
            resolve({ replyCode: msg.fields.replyCode, replyText: msg.fields.replyText });
          });
        });

        ch.publish(
          RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS,
          routingKey,
          Buffer.from(JSON.stringify({ diagnosticProbe: true, messageId: msgId })),
          { mandatory: true, contentType: 'application/json', messageId: msgId },
        );
        await ch.waitForConfirms();
        const returnInfo = await returnedPromise;
        const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);

        await publishVisualizerBatch(
          [
            {
              traceId: traceId || randomBytes(16).toString('hex'),
              correlationId,
              technology: 'rabbitmq',
              eventType: 'message.published',
              source: 'rmq-producer',
              destination: `exchange:${RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS}`,
              operationId: msgId,
              status: 'processing',
              durationMs,
              label: `Publish direct key="${routingKey}" (mandatory)`,
              metadata: {
                messageId: msgId,
                exchange: RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS,
                exchangeType: 'direct',
                routingKey,
                mandatory: true,
              },
            },
            {
              traceId: traceId || randomBytes(16).toString('hex'),
              correlationId,
              technology: 'rabbitmq',
              eventType: 'message.returned',
              source: `exchange:${RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS}`,
              destination: 'rmq-producer',
              operationId: msgId,
              status: returnInfo.replyCode === 312 ? 'unrouted' : 'success',
              durationMs,
              label: `basic.return ${returnInfo.replyCode} (${returnInfo.replyText})`,
              metadata: {
                messageId: msgId,
                exchange: RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS,
                routingKey,
                replyCode: returnInfo.replyCode,
                replyText: returnInfo.replyText,
              },
            },
          ],
          redis,
        );

        await ch.close().catch(() => undefined);
        resultData = {
          action,
          exchange: RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS,
          routingKey,
          brokerReturn: returnInfo,
        };
      } finally {
        await conn.close().catch(() => undefined);
      }
    }

    await prisma.auditLog.create({
      data: {
        actorUserId: req.auth?.userId ?? null,
        actorType: 'PLATFORM_ADMIN',
        action: `platform.visualizer.probe.${action}`,
        resourceType: 'visualizer',
        resourceId: suffix,
        summary: `Executed live visualizer probe ${action}`,
        metadata: resultData as object,
        requestId: correlationId,
      },
    });

    sendSuccess(res, 200, resultData);
  },
};
