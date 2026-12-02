import { randomBytes } from 'node:crypto';
import { Queue } from 'bullmq';
import {
  BULLMQ_QUEUES,
  notificationJobSchema,
  slaTimerJobSchema,
  type BullMqQueueName,
  type NotificationJobPayload,
  type SlaTimerJobPayload,
} from '@opspulse/event-contracts';
import { publishVisualizerBatch } from '@opspulse/telemetry';
import { logger } from '../../common/logger.js';
import { getConfig } from '../../config/env.js';
import { ensureCacheRedisConnected, parseRedisUrl } from '../cache/redis.js';
import {
  apiMetrics,
  getTelemetryCorrelationContext,
  getTelemetryTraceContext,
  recordActiveRequestStage,
} from '../telemetry/telemetry.js';

let notificationsQueue: Queue | null = null;
let slaTimersQueue: Queue | null = null;

function getBullMqConnection() {
  const config = getConfig();
  const parsed = parseRedisUrl(config.REDIS_URL);
  return {
    host: parsed.host,
    port: parsed.port,
    password: parsed.password,
    db: parsed.db,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    connectTimeout: 1500,
  };
}

function getQueue(name: BullMqQueueName): Queue {
  const config = getConfig();
  if (name === BULLMQ_QUEUES.NOTIFICATIONS) {
    if (!notificationsQueue) {
      notificationsQueue = new Queue(BULLMQ_QUEUES.NOTIFICATIONS, {
        prefix: config.BULLMQ_PREFIX,
        connection: getBullMqConnection(),
        defaultJobOptions: {
          attempts: 4,
          backoff: {
            type: 'exponential',
            delay: 1000,
          },
          removeOnComplete: { count: 200, age: 86400 },
          removeOnFail: { count: 200, age: 7 * 86400 },
        },
      });
      notificationsQueue.on('error', (err) => {
        logger.warn({ err, queue: name }, 'BullMQ notifications queue error');
      });
    }
    return notificationsQueue;
  }

  if (!slaTimersQueue) {
    slaTimersQueue = new Queue(BULLMQ_QUEUES.SLA_TIMERS, {
      prefix: config.BULLMQ_PREFIX,
      connection: getBullMqConnection(),
      defaultJobOptions: {
        attempts: 4,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
        removeOnComplete: { count: 200, age: 86400 },
        removeOnFail: { count: 200, age: 7 * 86400 },
      },
    });
    slaTimersQueue.on('error', (err) => {
      logger.warn({ err, queue: name }, 'BullMQ sla-timers queue error');
    });
  }
  return slaTimersQueue;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      setTimeout(() => reject(new Error(`Operation timed out after ${timeoutMs}ms`)), timeoutMs).unref();
    }),
  ]);
}

function recordEnqueueTelemetry(params: {
  queue: BullMqQueueName;
  operation: string;
  jobId: string;
  jobName: string;
  correlationId: string;
  traceparent?: string;
  delayMs?: number;
  startedAt: number;
}): void {
  const durationMs = Math.max(0.1, Math.round((performance.now() - params.startedAt) * 10) / 10);
  apiMetrics.recordWorkerOperation({
    component: 'api-enqueue',
    queue: params.queue,
    outcome: 'success',
    durationMs,
  });
  recordActiveRequestStage({
    stage: 'api.bullmq.enqueue',
    component: 'bullmq',
    operation: params.operation,
    brokerOrQueue: params.queue,
    durationMs,
    status: 'ok',
    startedAt: new Date().toISOString(),
  });

  const corrCtx = getTelemetryCorrelationContext();
  const tpParts = params.traceparent?.split('-');
  const traceId =
    tpParts?.[1] && /^[0-9a-f]{32}$/i.test(tpParts[1])
      ? tpParts[1].toLowerCase()
      : corrCtx.traceId || randomBytes(16).toString('hex');
  const queueNode = `bullmq-queue:${params.queue}`;
  const isDelayed = typeof params.delayMs === 'number' && params.delayMs > 0;
  const targetStateNode = isDelayed ? 'bullmq-state:delayed' : 'bullmq-state:waiting';

  void ensureCacheRedisConnected().then((redis) =>
    publishVisualizerBatch(
      [
        {
          traceId,
          correlationId: params.correlationId || corrCtx.correlationId,
          technology: 'bullmq',
          eventType: 'job.added',
          source: 'bullmq-producer',
          destination: queueNode,
          operationId: params.jobId,
          status: 'pending',
          durationMs,
          label: `Enqueue ${params.jobName} (${params.queue})`,
          metadata: {
            queue: params.queue,
            jobId: params.jobId,
            jobName: params.jobName,
            ...(isDelayed ? { delayMs: params.delayMs } : {}),
          },
        },
        {
          traceId,
          correlationId: params.correlationId || corrCtx.correlationId,
          technology: 'bullmq',
          eventType: 'job.persisted',
          source: queueNode,
          destination: 'bullmq-redis',
          operationId: params.jobId,
          status: 'pending',
          label: `Persisted to Redis (${params.queue})`,
          metadata: {
            queue: params.queue,
            jobId: params.jobId,
          },
        },
        {
          traceId,
          correlationId: params.correlationId || corrCtx.correlationId,
          technology: 'bullmq',
          eventType: isDelayed ? 'job.delayed' : 'job.waiting',
          source: 'bullmq-redis',
          destination: targetStateNode,
          operationId: params.jobId,
          status: 'pending',
          label: isDelayed
            ? `Delayed (${Math.round((params.delayMs ?? 0) / 1000)}s)`
            : 'Waiting for worker',
          metadata: {
            queue: params.queue,
            jobId: params.jobId,
            state: isDelayed ? 'delayed' : 'waiting',
            ...(isDelayed ? { delayMs: params.delayMs } : {}),
          },
        },
      ],
      redis,
    ),
  );
}

export async function enqueueNotificationJob(
  payload: NotificationJobPayload,
): Promise<{ enqueued: boolean; jobId: string }> {
  const { traceparent } = getTelemetryTraceContext();
  const validated = notificationJobSchema.parse({
    ...payload,
    ...(payload.traceparent ? {} : traceparent ? { traceparent } : {}),
  });
  const safeJobId = validated.idempotencyKey.replace(/:/g, '_');
  const startedAt = performance.now();

  try {
    const queue = getQueue(BULLMQ_QUEUES.NOTIFICATIONS);
    await withTimeout(
      queue.add(validated.jobType, validated, {
        jobId: safeJobId,
      }),
      1500,
    );
    recordEnqueueTelemetry({
      queue: BULLMQ_QUEUES.NOTIFICATIONS,
      operation: `Enqueue ${validated.jobType}`,
      jobId: safeJobId,
      jobName: validated.jobType,
      correlationId: validated.correlationId,
      traceparent: validated.traceparent,
      startedAt,
    });
    return { enqueued: true, jobId: safeJobId };
  } catch (err) {
    logger.warn(
      { err, ticketId: validated.ticketId, jobType: validated.jobType },
      'Failed to enqueue BullMQ notification job; core DB transaction preserved',
    );
    return { enqueued: false, jobId: safeJobId };
  }
}

export async function enqueueSlaTimerJob(
  payload: SlaTimerJobPayload,
  delayMs: number,
): Promise<{ enqueued: boolean; jobId: string }> {
  const { traceparent } = getTelemetryTraceContext();
  const validated = slaTimerJobSchema.parse({
    ...payload,
    ...(payload.traceparent ? {} : traceparent ? { traceparent } : {}),
  });
  const safeJobId = validated.idempotencyKey.replace(/:/g, '_');
  const effectiveDelay = Math.max(0, Math.round(delayMs));
  const startedAt = performance.now();

  try {
    const queue = getQueue(BULLMQ_QUEUES.SLA_TIMERS);
    await withTimeout(
      queue.add(`sla.${validated.stage.toLowerCase()}`, validated, {
        jobId: safeJobId,
        delay: effectiveDelay,
      }),
      1500,
    );
    recordEnqueueTelemetry({
      queue: BULLMQ_QUEUES.SLA_TIMERS,
      operation: `Enqueue sla.${validated.stage.toLowerCase()}`,
      jobId: safeJobId,
      jobName: `sla.${validated.stage.toLowerCase()}`,
      correlationId: validated.correlationId,
      traceparent: validated.traceparent,
      delayMs: effectiveDelay,
      startedAt,
    });
    return { enqueued: true, jobId: safeJobId };
  } catch (err) {
    logger.warn(
      { err, ticketId: validated.ticketId, stage: validated.stage },
      'Failed to enqueue BullMQ SLA timer job; core DB transaction preserved',
    );
    return { enqueued: false, jobId: safeJobId };
  }
}

export async function getBullMqQueueStats() {
  const queueNames: BullMqQueueName[] = [
    BULLMQ_QUEUES.NOTIFICATIONS,
    BULLMQ_QUEUES.SLA_TIMERS,
  ];

  const results = await Promise.all(
    queueNames.map(async (name) => {
      try {
        const queue = getQueue(name);
        const [counts, isPaused] = await Promise.all([
          withTimeout(
            queue.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
            1500,
          ),
          withTimeout(queue.isPaused(), 1500),
        ]);
        const recentJobs = await withTimeout(
          queue.getJobs(['delayed', 'failed', 'active', 'waiting'], 0, 9, true),
          1500,
        );

        return {
          name,
          status: 'available' as const,
          isPaused,
          counts: {
            waiting: counts.waiting ?? 0,
            active: counts.active ?? 0,
            delayed: counts.delayed ?? 0,
            completed: counts.completed ?? 0,
            failed: counts.failed ?? 0,
          },
          recentJobs: recentJobs.map((job) => ({
            id: job.id ?? 'unknown',
            name: job.name,
            attemptsMade: job.attemptsMade,
            delay: job.delay,
            timestamp: job.timestamp,
            failedReason: job.failedReason ?? null,
          })),
        };
      } catch {
        return {
          name,
          status: 'unavailable' as const,
          isPaused: false,
          counts: {
            waiting: 0,
            active: 0,
            delayed: 0,
            completed: 0,
            failed: 0,
          },
          recentJobs: [],
        };
      }
    }),
  );

  return results;
}

export async function closeBullMqQueues(): Promise<void> {
  const closers: Promise<void>[] = [];
  if (notificationsQueue) {
    closers.push(notificationsQueue.close().catch(() => undefined));
    notificationsQueue = null;
  }
  if (slaTimersQueue) {
    closers.push(slaTimersQueue.close().catch(() => undefined));
    slaTimersQueue = null;
  }
  await Promise.all(closers);
}
