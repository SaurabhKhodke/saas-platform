import { randomBytes, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { domainEventEnvelopeSchema } from '@opspulse/event-contracts';
import {
  extractContextFromHeaders,
  getServiceMetrics,
  publishLiveTelemetryEvent,
  publishVisualizerBatch,
  withSpan,
} from '@opspulse/telemetry';
import type { Redis } from 'ioredis';
import { kafkaLogger } from './logger.js';

export const KAFKA_ANALYTICS_CONSUMER_NAME = 'kafka:analytics-projection';

export async function processKafkaDomainEvent(params: {
  prisma: PrismaClient;
  rawValue: string | null;
  consumerName?: string;
  topic?: string;
  partition?: number;
  offset?: string;
  consumerGroup?: string;
  traceparent?: string;
  telemetryRedis?: Redis | null;
}): Promise<'PROJECTED' | 'DUPLICATE_SKIPPED' | 'INVALID_SKIPPED'> {
  if (!params.rawValue) {
    return 'INVALID_SKIPPED';
  }

  const startedAt = performance.now();
  const kafkaMetrics = getServiceMetrics('opspulse-consumer-kafka');
  let envelope;
  try {
    const parsed = JSON.parse(params.rawValue) as unknown;
    envelope = domainEventEnvelopeSchema.parse(parsed);
  } catch (err) {
    kafkaLogger.warn(
      { err: err instanceof Error ? err.message : 'Invalid event payload' },
      'Skipping malformed Kafka domain event',
    );
    return 'INVALID_SKIPPED';
  }

  const consumerName = params.consumerName ?? KAFKA_ANALYTICS_CONSUMER_NAME;
  const rawTraceparent = params.traceparent ?? envelope.traceparent;
  const traceIdParts = rawTraceparent?.split('-');
  const traceId =
    traceIdParts?.[1] && /^[0-9a-f]{32}$/i.test(traceIdParts[1])
      ? traceIdParts[1].toLowerCase()
      : randomBytes(16).toString('hex');
  const parentContext = extractContextFromHeaders(
    rawTraceparent ? { traceparent: rawTraceparent } : {},
  );

  const outcome = await withSpan(
    `kafka.consume.${params.topic ?? 'domain-events'}`,
    {
      parentContext,
      attributes: {
        'messaging.system': 'kafka',
        'messaging.destination.name': params.topic ?? 'opspulse',
        'opspulse.event_type': envelope.eventType,
      },
    },
    async () =>
      params.prisma.$transaction(async (tx) => {
        const existing = await tx.inboxProcessedMessage.findUnique({
          where: {
            consumerName_messageId: {
              consumerName,
              messageId: envelope.eventId,
            },
          },
        });

        if (existing) {
          return 'DUPLICATE_SKIPPED' as const;
        }

        await tx.analyticsEventProjection.upsert({
          where: {
            tenantId_aggregateType_eventType: {
              tenantId: envelope.tenantId,
              aggregateType: envelope.aggregateType,
              eventType: envelope.eventType,
            },
          },
          update: {
            eventCount: { increment: 1 },
            lastEventId: envelope.eventId,
            lastOccurredAt: new Date(envelope.occurredAt),
          },
          create: {
            tenantId: envelope.tenantId,
            aggregateType: envelope.aggregateType,
            eventType: envelope.eventType,
            eventCount: 1,
            lastEventId: envelope.eventId,
            lastOccurredAt: new Date(envelope.occurredAt),
          },
        });

        await tx.inboxProcessedMessage.create({
          data: {
            consumerName,
            messageId: envelope.eventId,
            eventId: envelope.eventId,
            tenantId: envelope.tenantId,
          },
        });

        return 'PROJECTED' as const;
      }),
  );

  const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
  kafkaMetrics.recordWorkerOperation({
    component: 'kafka',
    queue: params.topic ?? 'analytics-projection',
    outcome: outcome === 'DUPLICATE_SKIPPED' ? 'duplicate' : 'success',
    durationMs,
  });
  void publishLiveTelemetryEvent(
    {
      id: randomUUID(),
      traceId,
      requestId: envelope.correlationId,
      correlationId: envelope.correlationId,
      timestamp: new Date().toISOString(),
      component: 'kafka',
      stage: 'consumer.kafka',
      routeTemplate: envelope.eventType,
      tenantRef: `tid:${envelope.tenantId.slice(0, 8)}`,
      outcome: 'SUCCESS',
      durationMs,
      brokerOrQueue: params.topic ?? 'opspulse-kafka',
    },
    params.telemetryRedis,
  );

  const topicName = params.topic ?? 'opspulse.ticket-events.v1';
  const partitionNum = params.partition ?? 0;
  const offsetStr = params.offset ?? '0';
  const opId = `${topicName}:${partitionNum}:${offsetStr}`;
  const partitionNode = `partition:${topicName}:${partitionNum}`;

  void publishVisualizerBatch(
    [
      {
        traceId,
        correlationId: envelope.correlationId,
        technology: 'kafka',
        eventType: 'record.fetched',
        source: partitionNode,
        destination: 'kafka-consumer-group',
        operationId: opId,
        status: 'processing',
        label: `Fetch P${partitionNum} @ ${offsetStr}`,
        metadata: {
          topic: topicName,
          partition: partitionNum,
          offset: offsetStr,
          consumerGroup: params.consumerGroup ?? 'opspulse-analytics-projection-v1',
          eventType: envelope.eventType,
        },
      },
      {
        traceId,
        correlationId: envelope.correlationId,
        technology: 'kafka',
        eventType: 'consumer.assigned_delivery',
        source: 'kafka-consumer-group',
        destination: 'kafka-consumer-0',
        operationId: opId,
        status: 'processing',
        label: `Deliver ${envelope.eventType} to consumer member`,
        metadata: {
          topic: topicName,
          partition: partitionNum,
          offset: offsetStr,
          eventId: envelope.eventId,
        },
      },
      {
        traceId,
        correlationId: envelope.correlationId,
        technology: 'kafka',
        eventType: 'projection.updated',
        source: 'kafka-consumer-0',
        destination: 'kafka-projection',
        operationId: opId,
        status: 'success',
        durationMs,
        label: `${outcome} ${envelope.eventType} (${durationMs}ms)`,
        metadata: {
          topic: topicName,
          partition: partitionNum,
          offset: offsetStr,
          outcome,
          eventId: envelope.eventId,
        },
      },
    ],
    params.telemetryRedis,
  );

  return outcome;
}
