import { randomBytes, randomUUID } from 'node:crypto';
import { Worker } from 'bullmq';
import {
  BULLMQ_QUEUES,
  type NotificationJobPayload,
} from '@opspulse/event-contracts';
import {
  extractContextFromHeaders,
  getServiceMetrics,
  publishLiveTelemetryEvent,
  publishVisualizerBatch,
  publishVisualizerEvent,
  withSpan,
} from '@opspulse/telemetry';
import type { Redis } from 'ioredis';
import { getWorkerConfig } from '../env.js';
import { processNotificationJob } from '../handlers/notifications.handler.js';
import { workerLogger } from '../logger.js';
import { prisma } from '../prisma.js';

export function createNotificationsWorker(
  connection: {
    host: string;
    port: number;
    password?: string;
    db: number;
    maxRetriesPerRequest: null;
  },
  telemetryRedis?: Redis | null,
) {
  const config = getWorkerConfig();
  const bullMetrics = getServiceMetrics('opspulse-worker-bullmq');

  const worker = new Worker<NotificationJobPayload>(
    BULLMQ_QUEUES.NOTIFICATIONS,
    async (job) => {
      const startedAt = performance.now();
      const rawTp = job.data.traceparent;
      const traceIdParts = rawTp?.split('-');
      const traceId =
        traceIdParts?.[1] && /^[0-9a-f]{32}$/i.test(traceIdParts[1])
          ? traceIdParts[1].toLowerCase()
          : randomBytes(16).toString('hex');
      const parentContext = extractContextFromHeaders(rawTp ? { traceparent: rawTp } : {});
      const jobId = String(job.id ?? job.data.idempotencyKey);
      const maxAttempts = job.opts.attempts ?? 4;

      void publishVisualizerBatch(
        [
          {
            traceId,
            correlationId: job.data.correlationId,
            technology: 'bullmq',
            eventType: 'job.active',
            source: 'bullmq-state:waiting',
            destination: 'bullmq-state:active',
            operationId: jobId,
            status: 'processing',
            label: `${job.data.jobType} -> Active (attempt ${job.attemptsMade + 1}/${maxAttempts})`,
            metadata: {
              queue: BULLMQ_QUEUES.NOTIFICATIONS,
              jobId,
              jobName: job.data.jobType,
              attempt: job.attemptsMade + 1,
              maxAttempts,
            },
          },
          {
            traceId,
            correlationId: job.data.correlationId,
            technology: 'bullmq',
            eventType: 'worker.picked_up',
            source: 'bullmq-state:active',
            destination: 'bullmq-worker',
            operationId: jobId,
            status: 'processing',
            label: `Worker processing ${job.data.ticketNumber}`,
            metadata: {
              queue: BULLMQ_QUEUES.NOTIFICATIONS,
              jobId,
              concurrency: config.BULLMQ_WORKER_CONCURRENCY,
              attempt: job.attemptsMade + 1,
            },
          },
        ],
        telemetryRedis,
      );

      try {
        const res = await withSpan(
          `bullmq.process.${BULLMQ_QUEUES.NOTIFICATIONS}`,
          {
            parentContext,
            attributes: {
              'messaging.system': 'bullmq',
              'messaging.destination.name': BULLMQ_QUEUES.NOTIFICATIONS,
              'opspulse.job_type': job.data.jobType,
            },
          },
          () =>
            processNotificationJob({
              prisma,
              data: job.data,
              attemptsMade: job.attemptsMade,
              maxAttempts,
            }),
        );
        const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
        bullMetrics.recordWorkerOperation({
          component: 'bullmq',
          queue: BULLMQ_QUEUES.NOTIFICATIONS,
          outcome: res.status === 'DUPLICATE_SKIPPED' ? 'duplicate' : 'success',
          durationMs,
        });
        void publishLiveTelemetryEvent(
          {
            id: randomUUID(),
            traceId,
            requestId: job.data.correlationId,
            correlationId: job.data.correlationId,
            timestamp: new Date().toISOString(),
            component: 'bullmq',
            stage: 'worker.bullmq.notifications',
            routeTemplate: job.data.jobType,
            tenantRef: `tid:${job.data.tenantId.slice(0, 8)}`,
            outcome: 'SUCCESS',
            durationMs,
            retryCount: job.attemptsMade,
            brokerOrQueue: BULLMQ_QUEUES.NOTIFICATIONS,
          },
          telemetryRedis,
        );
        void publishVisualizerEvent(
          {
            traceId,
            correlationId: job.data.correlationId,
            technology: 'bullmq',
            eventType: 'job.completed',
            source: 'bullmq-worker',
            destination: 'bullmq-state:completed',
            operationId: jobId,
            status: 'success',
            durationMs,
            label: `Completed (${res.status}) in ${durationMs}ms`,
            metadata: {
              queue: BULLMQ_QUEUES.NOTIFICATIONS,
              jobId,
              jobName: job.data.jobType,
              outcome: res.status,
              attempt: job.attemptsMade + 1,
            },
          },
          telemetryRedis,
        );
        return res;
      } catch (err) {
        const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
        const nextAttempt = job.attemptsMade + 1;
        const willRetry = nextAttempt < maxAttempts;
        const backoffCfg = job.opts.backoff;
        const baseDelay =
          typeof backoffCfg === 'number'
            ? backoffCfg
            : typeof backoffCfg === 'object' && backoffCfg && typeof backoffCfg.delay === 'number'
              ? backoffCfg.delay
              : 1000;
        const nextBackoffMs =
          typeof backoffCfg === 'object' && backoffCfg && backoffCfg.type === 'exponential'
            ? baseDelay * 2 ** job.attemptsMade
            : baseDelay;
        const safeErr = err instanceof Error ? err.message.slice(0, 180) : 'Job error';

        bullMetrics.recordWorkerOperation({
          component: 'bullmq',
          queue: BULLMQ_QUEUES.NOTIFICATIONS,
          outcome: willRetry ? 'retried' : 'failed',
          durationMs,
        });
        void publishLiveTelemetryEvent(
          {
            id: randomUUID(),
            traceId,
            requestId: job.data.correlationId,
            correlationId: job.data.correlationId,
            timestamp: new Date().toISOString(),
            component: 'bullmq',
            stage: 'worker.bullmq.notifications',
            routeTemplate: job.data.jobType,
            tenantRef: `tid:${job.data.tenantId.slice(0, 8)}`,
            outcome: willRetry ? 'RETRIED' : 'ERROR',
            durationMs,
            retryCount: nextAttempt,
            brokerOrQueue: BULLMQ_QUEUES.NOTIFICATIONS,
            safeErrorSummary: safeErr,
          },
          telemetryRedis,
        );
        void publishVisualizerEvent(
          {
            traceId,
            correlationId: job.data.correlationId,
            technology: 'bullmq',
            eventType: willRetry ? 'job.retrying' : 'job.failed',
            source: 'bullmq-worker',
            destination: willRetry ? 'bullmq-state:retry' : 'bullmq-state:failed',
            operationId: jobId,
            status: willRetry ? 'retrying' : 'error',
            durationMs,
            label: willRetry
              ? `Retry #${nextAttempt}/${maxAttempts} (backoff ${nextBackoffMs}ms)`
              : `Failed after ${nextAttempt}/${maxAttempts} attempts`,
            metadata: {
              queue: BULLMQ_QUEUES.NOTIFICATIONS,
              jobId,
              attempt: nextAttempt,
              maxAttempts,
              ...(willRetry ? { nextBackoffMs } : {}),
              errorSummary: safeErr,
            },
          },
          telemetryRedis,
        );
        throw err;
      }
    },
    {
      prefix: config.BULLMQ_PREFIX,
      connection,
      concurrency: config.BULLMQ_WORKER_CONCURRENCY,
    },
  );

  worker.on('completed', (job, result) => {
    workerLogger.info(
      { queue: BULLMQ_QUEUES.NOTIFICATIONS, jobId: job.id, result },
      'Notification job completed',
    );
  });

  worker.on('failed', (job, err) => {
    workerLogger.warn(
      {
        queue: BULLMQ_QUEUES.NOTIFICATIONS,
        jobId: job?.id,
        attemptsMade: job?.attemptsMade,
        err: err.message,
      },
      'Notification job failed',
    );
  });

  worker.on('stalled', (jobId) => {
    void publishVisualizerEvent(
      {
        traceId: randomBytes(16).toString('hex'),
        correlationId: String(jobId),
        technology: 'bullmq',
        eventType: 'job.stalled',
        source: 'bullmq-state:active',
        destination: 'bullmq-state:waiting',
        operationId: String(jobId),
        status: 'retrying',
        label: `Job ${jobId} stalled -> Waiting`,
        metadata: { queue: BULLMQ_QUEUES.NOTIFICATIONS, jobId: String(jobId) },
      },
      telemetryRedis,
    );
  });

  return worker;
}
