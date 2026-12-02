import { randomBytes, randomUUID } from 'node:crypto';
import { Worker } from 'bullmq';
import {
  BULLMQ_QUEUES,
  type SlaTimerJobPayload,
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
import { processSlaTimerJob } from '../handlers/sla-timers.handler.js';
import { workerLogger } from '../logger.js';
import { prisma } from '../prisma.js';

export function createSlaTimersWorker(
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

  const worker = new Worker<SlaTimerJobPayload>(
    BULLMQ_QUEUES.SLA_TIMERS,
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

      void publishVisualizerBatch(
        [
          {
            traceId,
            correlationId: job.data.correlationId,
            technology: 'bullmq',
            eventType: 'job.active',
            source: 'bullmq-state:delayed',
            destination: 'bullmq-state:active',
            operationId: jobId,
            status: 'processing',
            label: `SLA ${job.data.stage} due -> Active`,
            metadata: {
              queue: BULLMQ_QUEUES.SLA_TIMERS,
              jobId,
              stage: job.data.stage,
              priority: job.data.priority,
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
            label: `Worker processing SLA ${job.data.ticketNumber}`,
            metadata: {
              queue: BULLMQ_QUEUES.SLA_TIMERS,
              jobId,
              concurrency: config.BULLMQ_WORKER_CONCURRENCY,
            },
          },
        ],
        telemetryRedis,
      );

      const res = await withSpan(
        `bullmq.process.${BULLMQ_QUEUES.SLA_TIMERS}`,
        {
          parentContext,
          attributes: {
            'messaging.system': 'bullmq',
            'messaging.destination.name': BULLMQ_QUEUES.SLA_TIMERS,
            'opspulse.sla_stage': job.data.stage,
          },
        },
        () =>
          processSlaTimerJob({
            prisma,
            data: job.data,
          }),
      );
      const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
      bullMetrics.recordWorkerOperation({
        component: 'bullmq',
        queue: BULLMQ_QUEUES.SLA_TIMERS,
        outcome: 'success',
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
          stage: `worker.bullmq.sla.${job.data.stage.toLowerCase()}`,
          routeTemplate: `sla.${job.data.stage}`,
          tenantRef: `tid:${job.data.tenantId.slice(0, 8)}`,
          outcome: 'SUCCESS',
          durationMs,
          retryCount: job.attemptsMade,
          brokerOrQueue: BULLMQ_QUEUES.SLA_TIMERS,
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
          label: `SLA ${job.data.stage} completed in ${durationMs}ms`,
          metadata: {
            queue: BULLMQ_QUEUES.SLA_TIMERS,
            jobId,
            stage: job.data.stage,
          },
        },
        telemetryRedis,
      );
      return res;
    },
    {
      prefix: config.BULLMQ_PREFIX,
      connection,
      concurrency: config.BULLMQ_WORKER_CONCURRENCY,
    },
  );

  worker.on('completed', (job, result) => {
    workerLogger.info(
      { queue: BULLMQ_QUEUES.SLA_TIMERS, jobId: job.id, result },
      'SLA timer job completed',
    );
  });

  worker.on('failed', (job, err) => {
    workerLogger.warn(
      {
        queue: BULLMQ_QUEUES.SLA_TIMERS,
        jobId: job?.id,
        attemptsMade: job?.attemptsMade,
        err: err.message,
      },
      'SLA timer job failed',
    );
  });

  return worker;
}
