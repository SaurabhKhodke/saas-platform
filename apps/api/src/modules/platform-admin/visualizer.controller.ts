import { randomBytes, randomUUID } from 'node:crypto';
import amqplib from 'amqplib';
import type { Request, Response } from 'express';
import { Kafka } from 'kafkajs';
import {
  ALL_KAFKA_TOPICS,
  createDomainEventEnvelope,
  KAFKA_TOPICS,
  RABBITMQ_TOPOLOGY,
  type DomainEventType,
} from '@opspulse/event-contracts';
import {
  REDIS_VISUALIZER_KEYS,
  type VisualizerEvent,
  type VisualizerProbeAction,
} from '@opspulse/shared-types';
import {
  faultRuntime,
  getActiveTraceparent,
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
import {
  checkDatabaseHealth,
  getPostgresVisualizerStats,
  prisma,
} from '../../infrastructure/database/prisma.js';
import { getKafkaVisualizerTopology } from '../../infrastructure/event-streaming/kafka-inspector.js';
import {
  enqueueNotificationJob,
  enqueueSlaTimerJob,
  getBullMqQueueStats,
} from '../../infrastructure/jobs/queue-client.js';
import { getRabbitMqQueueStats } from '../../infrastructure/messaging/rabbitmq-inspector.js';
import {
  apiMetrics,
  getTelemetryCorrelationContext,
} from '../../infrastructure/telemetry/telemetry.js';
import { ticketsService } from '../tickets/tickets.service.js';

function matchAmqpTopic(pattern: string, routingKey: string): boolean {
  const pat = pattern.split('.');
  const key = routingKey.split('.');
  const walk = (pi: number, ki: number): boolean => {
    if (pi === pat.length && ki === key.length) return true;
    if (pat[pi] === '#') {
      if (pi === pat.length - 1) return true;
      for (let k = ki; k <= key.length; k++) {
        if (walk(pi + 1, k)) return true;
      }
      return false;
    }
    if (pi === pat.length || ki === key.length) return false;
    if (pat[pi] === '*' || pat[pi] === key[ki]) return walk(pi + 1, ki + 1);
    return false;
  };
  return walk(0, 0);
}

const DOMAIN_EVENT_BINDINGS: ReadonlyArray<{ queue: string; bindingKey: string }> = [
  { queue: RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT, bindingKey: 'ticket.created' },
  { queue: RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER, bindingKey: 'ticket.#' },
  { queue: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT, bindingKey: '#' },
];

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
    dbHealth,
    pgStats,
    bullmq,
    rabbitmq,
    kafka,
    outboxGroups,
    simActive,
  ] = await Promise.all([
    checkRedisHealth(),
    readSafeRedisKeyspaceOverview(redis),
    checkDatabaseHealth(),
    getPostgresVisualizerStats(),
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

  const measuredApi = apiMetrics.getMeasuredApiSnapshot(60);

  return {
    timestamp: new Date().toISOString(),
    environment: config.DEPLOY_ENVIRONMENT,
    visualizerEnabled: isVisualizerEnabled(),
    probeSafety: evaluateVisualizerProbeSafety(),
    activeSimulations: simActive,
    activeFaults: faultRuntime.getActiveFaults(),
    apiMetrics: {
      rps1m: measuredApi.rps1m,
      p95Ms: measuredApi.latencyMs.p95,
      p50Ms: measuredApi.latencyMs.p50,
      errorRatePercent: measuredApi.errorRatePercent,
      dbOperationsTotal: measuredApi.dbOperations.total,
      dbOperationsErrors: measuredApi.dbOperations.errors,
    },
    outbox,
    postgres: {
      status: dbHealth.ok ? 'available' : 'unavailable',
      latencyMs: dbHealth.latencyMs,
      activeConnections: pgStats.activeConnections,
      idleConnections: pgStats.idleConnections,
      totalConnections: pgStats.totalConnections,
      maxConnections: pgStats.maxConnections,
    },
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
      postgres:
        'Captures ORM-level query boundaries, durations, ACID Outbox mutations, pg_stat_activity connection counts, and safe EXPLAIN summaries; internal PostgreSQL lock manager and MVCC vacuum internals are not traced per-tuple.',
      rabbitmq:
        'Exchange publish confirmation, binding evaluation, delivery tag, ACK/requeue/DLQ events are observed directly from publisher ConfirmChannel and operational consumers; internal Erlang broker memory routing is shown logically from confirmed bindings.',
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
    const traceparent = getActiveTraceparent();
    const redis = await ensureCacheRedisConnected();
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
          metadata: {
            command: 'INCR + EXPIRE',
            key: counterKey,
            value: newCounter,
            ttlSeconds: input.ttlSeconds,
          },
        },
      );

      const t1 = performance.now();
      await redis.hset(hashKey, {
        probeRun: String(newCounter),
        updatedAt: new Date().toISOString(),
      });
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
        metadata: {
          command: 'HSET / HGET',
          key: hashKey,
          fields: ['probeRun', 'updatedAt'],
          ttlSeconds: input.ttlSeconds,
        },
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
    } else if (action === 'postgres_indexed_lookup') {
      const sampleTenant = await prisma.tenant.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { id: true, slug: true },
      });
      if (!sampleTenant) {
        throw new AppError(404, 'TENANT_NOT_FOUND', 'No seeded tenant available for Postgres probe.');
      }

      const opId = randomUUID();
      const startedAt = performance.now();
      const [rows, explainRows, pgStats] = await Promise.all([
        prisma.ticket.findMany({
          where: { tenantId: sampleTenant.id },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, ticketNumber: true, status: true, priority: true },
        }),
        prisma.$queryRaw<Array<{ 'QUERY PLAN': unknown }>>`
          EXPLAIN (FORMAT JSON)
          SELECT id, ticket_number, status, priority
          FROM tickets
          WHERE tenant_id = ${sampleTenant.id}::uuid
          ORDER BY created_at DESC
          LIMIT 5
        `,
        getPostgresVisualizerStats(),
      ]);
      const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
      const planJson = explainRows[0]?.['QUERY PLAN'] as Array<{ Plan?: { 'Node Type'?: string } }> | undefined;
      const planNodeType = planJson?.[0]?.Plan?.['Node Type'] ?? 'Index / Scan';

      await publishVisualizerBatch(
        [
          {
            traceId,
            correlationId,
            technology: 'postgres',
            eventType: 'postgres.query_initiated',
            source: 'app',
            destination: 'pg-pool',
            operationId: opId,
            status: 'processing',
            label: `SELECT top 5 tickets (${sampleTenant.slug})`,
            metadata: { table: 'tickets', tenantSlug: sampleTenant.slug, limit: 5 },
          },
          {
            traceId,
            correlationId,
            technology: 'postgres',
            eventType: 'postgres.plan_executed',
            source: 'pg-pool',
            destination: 'postgres-storage',
            operationId: opId,
            status: 'success',
            durationMs,
            label: `${planNodeType} (${rows.length} rows, ${durationMs}ms)`,
            metadata: {
              planNodeType,
              rowCount: rows.length,
              durationMs,
              activeConnections: pgStats.activeConnections,
              idleConnections: pgStats.idleConnections,
            },
          },
          {
            traceId,
            correlationId,
            technology: 'postgres',
            eventType: 'postgres.result_returned',
            source: 'postgres-storage',
            destination: 'app',
            operationId: opId,
            status: 'success',
            durationMs,
            label: `Returned ${rows.length} ticket rows`,
            metadata: { rowCount: rows.length, planNodeType },
          },
        ],
        redis,
      );

      resultData = {
        action,
        tenantSlug: sampleTenant.slug,
        rowCount: rows.length,
        planNodeType,
        durationMs,
        pgStats,
      };
    } else if (action === 'postgres_slow_query') {
      const delayMs = Math.min(1000, Math.max(50, input.delayMs ?? 300));
      const sleepSeconds = delayMs / 1000;
      const opId = randomUUID();
      const startedAt = performance.now();
      await prisma.$executeRaw`SELECT pg_sleep(${sleepSeconds})`;
      const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);

      await publishVisualizerBatch(
        [
          {
            traceId,
            correlationId,
            technology: 'postgres',
            eventType: 'postgres.query_initiated',
            source: 'app',
            destination: 'pg-pool',
            operationId: opId,
            status: 'processing',
            label: `Slow query probe (${delayMs}ms target)`,
            metadata: { targetDelayMs: delayMs },
          },
          {
            traceId,
            correlationId,
            technology: 'postgres',
            eventType: 'postgres.slow_query',
            source: 'pg-pool',
            destination: 'postgres-storage',
            operationId: opId,
            status: 'retrying',
            durationMs,
            label: `Slow query completed in ${durationMs}ms`,
            metadata: { targetDelayMs: delayMs, measuredDurationMs: durationMs },
          },
          {
            traceId,
            correlationId,
            technology: 'postgres',
            eventType: 'postgres.result_returned',
            source: 'postgres-storage',
            destination: 'app',
            operationId: opId,
            status: 'success',
            durationMs,
            label: `Delayed response (${durationMs}ms)`,
            metadata: { measuredDurationMs: durationMs },
          },
        ],
        redis,
      );

      resultData = {
        action,
        targetDelayMs: delayMs,
        durationMs,
        measuredDurationMs: durationMs,
      };
    } else if (action === 'rabbitmq_topic_routing') {
      const config = getConfig();
      const allowedRoutingKeys: readonly DomainEventType[] = [
        'ticket.created',
        'ticket.status_changed',
        'customer.created',
      ];
      const requestedKey = (input.routingKey ?? 'ticket.created') as DomainEventType;
      const routingKey: DomainEventType = allowedRoutingKeys.includes(requestedKey)
        ? requestedKey
        : 'ticket.created';

      const sampleTenant = await prisma.tenant.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (!sampleTenant) {
        throw new AppError(404, 'TENANT_NOT_FOUND', 'No seeded tenant available.');
      }

      const envelope = createDomainEventEnvelope({
        eventType: routingKey,
        tenantId: sampleTenant.id,
        aggregateType: routingKey.startsWith('customer.') ? 'customer' : 'ticket',
        aggregateId: randomUUID(),
        correlationId,
        causationId: traceparent ?? null,
        traceparent,
        actor: { type: 'system', id: req.auth?.userId ?? null },
        data: { visualizerTopicRoutingProbe: true, routingKey },
      });

      const startedAt = performance.now();
      const conn = await amqplib.connect(config.RABBITMQ_URL, { timeout: 3000 });
      try {
        const ch = await conn.createConfirmChannel();
        await ch.assertExchange(RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS, 'topic', { durable: true });
        ch.publish(
          RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
          routingKey,
          Buffer.from(JSON.stringify(envelope), 'utf8'),
          {
            persistent: true,
            contentType: 'application/json',
            messageId: envelope.eventId,
            correlationId,
            headers: {
              'x-event-version': 1,
              'x-tenant-id': sampleTenant.id,
              ...(traceparent ? { traceparent } : {}),
            },
          },
        );
        await ch.waitForConfirms();
        await ch.close().catch(() => undefined);
      } finally {
        await conn.close().catch(() => undefined);
      }

      const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
      const matchedQueues = DOMAIN_EVENT_BINDINGS.filter((b) =>
        matchAmqpTopic(b.bindingKey, routingKey),
      );
      const visEvents: PublishVisualizerInput[] = [
        {
          traceId,
          correlationId,
          technology: 'rabbitmq',
          eventType: 'message.published',
          source: 'rmq-producer',
          destination: `exchange:${RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS}`,
          operationId: envelope.eventId,
          status: 'success',
          durationMs,
          label: `Topic publish (${routingKey})`,
          metadata: {
            messageId: envelope.eventId,
            exchange: RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
            exchangeType: 'topic',
            routingKey,
            matchedQueueCount: matchedQueues.length,
          },
        },
        ...matchedQueues.map<PublishVisualizerInput>((match) => ({
          traceId,
          correlationId,
          technology: 'rabbitmq',
          eventType: 'message.routed',
          source: `exchange:${RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS}`,
          destination: `queue:${match.queue}`,
          operationId: envelope.eventId,
          status: 'pending',
          label: `${match.bindingKey} -> ${match.queue}`,
          metadata: {
            messageId: envelope.eventId,
            exchange: RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
            routingKey,
            bindingPattern: match.bindingKey,
            queue: match.queue,
          },
        })),
      ];
      await publishVisualizerBatch(visEvents, redis);

      resultData = {
        action,
        exchange: RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
        routingKey,
        matchedQueues: matchedQueues.map((m) => m.queue),
        messageId: envelope.eventId,
      };
    } else if (action === 'rabbitmq_unmatched_direct') {
      const config = getConfig();
      const routingKey = input.routingKey ?? 'visualizer.unmatched.route';
      const msgId = randomUUID();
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
    } else if (action === 'kafka_partition_produce') {
      const config = getConfig();
      const count = Math.min(6, Math.max(1, input.count ?? 3));
      const sampleTenant = await prisma.tenant.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (!sampleTenant) {
        throw new AppError(404, 'TENANT_NOT_FOUND', 'No seeded tenant available.');
      }

      const kafka = new Kafka({
        clientId: 'opspulse-visualizer-probe',
        brokers: config.kafkaBrokerList,
        connectionTimeout: 3000,
        requestTimeout: 5000,
      });

      const admin = kafka.admin();
      await admin.connect();
      try {
        const existingTopics = await admin.listTopics();
        const missing = ALL_KAFKA_TOPICS.filter((t) => !existingTopics.includes(t));
        if (missing.length > 0) {
          await admin.createTopics({
            waitForLeaders: true,
            topics: missing.map((topic) => ({
              topic,
              numPartitions: 3,
              replicationFactor: 1,
            })),
          });
        }
      } finally {
        await admin.disconnect().catch(() => undefined);
      }

      const producer = kafka.producer({ allowAutoTopicCreation: false });
      await producer.connect();
      const producedRecords: Array<{ partition: number; offset: string; key: string }> = [];
      try {
        const visEvents: PublishVisualizerInput[] = [];
        for (let i = 0; i < count; i++) {
          const aggregateId = randomUUID();
          const envelope = createDomainEventEnvelope({
            eventType: 'ticket.status_changed',
            tenantId: sampleTenant.id,
            aggregateType: 'ticket',
            aggregateId,
            correlationId,
            causationId: traceparent ?? null,
            traceparent,
            actor: { type: 'system', id: req.auth?.userId ?? null },
            data: { visualizerKafkaProbe: true, index: i + 1 },
          });
          const t0 = performance.now();
          const metadata = await producer.send({
            topic: KAFKA_TOPICS.TICKET_EVENTS,
            acks: -1,
            messages: [
              {
                key: aggregateId,
                value: JSON.stringify(envelope),
                headers: {
                  eventId: envelope.eventId,
                  eventType: envelope.eventType,
                  tenantId: sampleTenant.id,
                  correlationId,
                  ...(traceparent ? { traceparent } : {}),
                },
              },
            ],
          });
          const durationMs = Math.max(0.1, Math.round((performance.now() - t0) * 10) / 10);
          const part = metadata[0]?.partition ?? 0;
          const off = metadata[0]?.baseOffset ?? '0';
          producedRecords.push({ partition: part, offset: off, key: aggregateId });

          visEvents.push(
            {
              traceId,
              correlationId,
              technology: 'kafka',
              eventType: 'record.produced',
              source: 'kafka-producer',
              destination: 'kafka-broker',
              operationId: `${KAFKA_TOPICS.TICKET_EVENTS}:${part}:${off}`,
              status: 'processing',
              durationMs,
              label: `Keyed record #${i + 1} -> ${KAFKA_TOPICS.TICKET_EVENTS}`,
              metadata: {
                topic: KAFKA_TOPICS.TICKET_EVENTS,
                key: aggregateId,
                acks: -1,
                eventId: envelope.eventId,
              },
            },
            {
              traceId,
              correlationId,
              technology: 'kafka',
              eventType: 'partition.appended',
              source: 'kafka-broker',
              destination: `partition:${KAFKA_TOPICS.TICKET_EVENTS}:${part}`,
              operationId: `${KAFKA_TOPICS.TICKET_EVENTS}:${part}:${off}`,
              status: 'success',
              durationMs,
              label: `P${part} @ offset ${off}`,
              metadata: {
                topic: KAFKA_TOPICS.TICKET_EVENTS,
                partition: part,
                offset: off,
                key: aggregateId,
              },
            },
          );
        }
        await publishVisualizerBatch(visEvents, redis);
      } finally {
        await producer.disconnect().catch(() => undefined);
      }

      resultData = {
        action,
        topic: KAFKA_TOPICS.TICKET_EVENTS,
        count: producedRecords.length,
        records: producedRecords,
      };
    } else if (action === 'bullmq_demo_job') {
      const delayMs = input.delayMs ?? 0;
      const count = Math.min(5, Math.max(1, input.count ?? 1));
      const openTicket = await prisma.ticket.findFirst({
        where: {
          status: { in: ['OPEN', 'IN_PROGRESS'] },
          assigneeUserId: { not: null },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          tenantId: true,
          ticketNumber: true,
          priority: true,
          dueAt: true,
          assigneeUserId: true,
        },
      });
      if (!openTicket || !openTicket.assigneeUserId) {
        throw new AppError(404, 'TICKET_NOT_FOUND', 'No seeded open assigned ticket available for BullMQ probe.');
      }

      const jobIds: string[] = [];
      for (let i = 0; i < count; i++) {
        if (delayMs > 0) {
          const resJob = await enqueueSlaTimerJob(
            {
              stage: 'WARNING',
              idempotencyKey: `vis-sla-${randomUUID()}`,
              tenantId: openTicket.tenantId,
              ticketId: openTicket.id,
              ticketNumber: openTicket.ticketNumber,
              priority: openTicket.priority,
              dueAtIso: (openTicket.dueAt ?? new Date(Date.now() + 60_000)).toISOString(),
              correlationId,
              ...(traceparent ? { traceparent } : {}),
            },
            delayMs,
          );
          jobIds.push(resJob.jobId);
        } else {
          const resJob = await enqueueNotificationJob({
            jobType: 'ticket.assigned',
            idempotencyKey: `vis-notif-${randomUUID()}`,
            tenantId: openTicket.tenantId,
            recipientUserId: openTicket.assigneeUserId,
            ticketId: openTicket.id,
            ticketNumber: openTicket.ticketNumber,
            subject: `[Lab] Job lifecycle check on ${openTicket.ticketNumber}`,
            message: 'Interactive learning job dispatched from Infrastructure Visualizer.',
            correlationId,
            ...(traceparent ? { traceparent } : {}),
            sendEmail: true,
          });
          jobIds.push(resJob.jobId);
        }
      }

      resultData = {
        action,
        queue: delayMs > 0 ? 'sla-timers' : 'notifications',
        delayMs,
        count: jobIds.length,
        jobIds,
      };
    } else if (action === 'ticket_full_flow') {
      const sampleMembership = await prisma.membership.findFirst({
        where: {
          status: 'ACTIVE',
          tenant: { slug: 'acme' },
        },
        include: {
          tenant: true,
          user: true,
          membershipRoles: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } },
        },
      });
      const sampleCustomer = sampleMembership
        ? await prisma.customer.findFirst({
            where: { tenantId: sampleMembership.tenantId, archivedAt: null },
            select: { id: true },
          })
        : null;
      const sampleAssignee = sampleMembership
        ? await prisma.membership.findFirst({
            where: { tenantId: sampleMembership.tenantId, status: 'ACTIVE' },
            orderBy: { createdAt: 'desc' },
            select: { userId: true },
          })
        : null;

      if (!sampleMembership || !sampleCustomer || !sampleAssignee) {
        throw new AppError(404, 'SEED_REQUIRED', 'Seeded Acme tenant, customer, and member are required.');
      }

      type TicketAuthContext = Parameters<typeof ticketsService.createTicket>[0];
      const authCtx: TicketAuthContext = {
        userId: sampleMembership.userId,
        email: sampleMembership.user.email,
        firstName: sampleMembership.user.firstName,
        lastName: sampleMembership.user.lastName,
        scope: 'TENANT',
        platformRole: null,
        tenantId: sampleMembership.tenantId,
        membershipId: sampleMembership.id,
        roles: sampleMembership.membershipRoles.map(
          (mr) => mr.role.code as TicketAuthContext['roles'][number],
        ),
        permissions: sampleMembership.membershipRoles.flatMap((mr) =>
          mr.role.rolePermissions.map(
            (rp) => rp.permission.code as TicketAuthContext['permissions'][number],
          ),
        ),
        customerProfileId: null,
      };

      const created = await ticketsService.createTicket(
        authCtx,
        {
          customerId: sampleCustomer.id,
          subject: `Learning Lab Ticket Flow (${suffix})`,
          description: 'Single traced workflow demonstrating API -> Redis -> PostgreSQL + Outbox -> RabbitMQ + Kafka + BullMQ.',
          priority: 'HIGH',
          category: 'Technical',
          assigneeUserId: sampleAssignee.userId,
        },
        correlationId,
      );

      resultData = {
        action,
        traceId,
        correlationId,
        ticketId: created.ticket.id,
        ticketNumber: created.ticket.ticketNumber,
        tenantSlug: sampleMembership.tenant.slug,
      };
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
