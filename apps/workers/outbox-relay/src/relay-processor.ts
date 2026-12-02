import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { redactSensitiveFields } from '@opspulse/config';
import {
  extractContextFromHeaders,
  getServiceMetrics,
  publishLiveTelemetryEvent,
  publishVisualizerBatch,
  withSpan,
  type PublishVisualizerInput,
} from '@opspulse/telemetry';
import type { Redis } from 'ioredis';
import { relayLogger } from './logger.js';
import {
  resolveOutboxTraceparent,
  type KafkaPublishReceipt,
  type OutboxDestinations,
  type RabbitMqPublishReceipt,
} from './publishers.js';

export type DestinationState = 'pending' | 'published' | 'failed';

export interface DestinationStatesMap {
  rabbitmq: DestinationState;
  kafka: DestinationState;
}

function normalizeStates(raw: unknown): DestinationStatesMap {
  const obj =
    typeof raw === 'object' && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const rmq =
    obj.rabbitmq === 'published' || obj.rabbitmq === 'failed'
      ? obj.rabbitmq
      : 'pending';
  const kafka =
    obj.kafka === 'published' || obj.kafka === 'failed'
      ? obj.kafka
      : 'pending';
  return { rabbitmq: rmq, kafka };
}

export interface RelayBatchResult {
  polled: number;
  published: number;
  partialOrRetried: number;
  failedPermanently: number;
}

export async function processOutboxBatch(params: {
  prisma: PrismaClient;
  destinations: OutboxDestinations;
  batchSize?: number;
  maxRetries?: number;
  telemetryRedis?: Redis | null;
}): Promise<RelayBatchResult> {
  const batchSize = params.batchSize ?? 25;
  const maxRetries = params.maxRetries ?? 8;
  const now = new Date();
  const relayMetrics = getServiceMetrics('opspulse-worker-outbox-relay');

  const rows = await params.prisma.outboxEvent.findMany({
    where: {
      status: { in: ['PENDING', 'FAILED'] },
      retryCount: { lt: maxRetries },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    },
    orderBy: { occurredAt: 'asc' },
    take: batchSize,
  });

  const result: RelayBatchResult = {
    polled: rows.length,
    published: 0,
    partialOrRetried: 0,
    failedPermanently: 0,
  };

  for (const row of rows) {
    const states = normalizeStates(row.destinationStates);
    const errors: string[] = [];
    const rowStart = performance.now();
    const traceparent = resolveOutboxTraceparent(row);
    const parentContext = extractContextFromHeaders(
      traceparent ? { traceparent } : {},
    );
    const traceIdMatch = traceparent?.split('-')[1];
    const traceId =
      traceIdMatch && /^[0-9a-f]{32}$/i.test(traceIdMatch)
        ? traceIdMatch.toLowerCase()
        : randomBytes(16).toString('hex');

    let rmqReceipt: RabbitMqPublishReceipt | null = null;
    let kafkaReceipt: KafkaPublishReceipt | null = null;

    await withSpan(
      `outbox.relay.${row.eventType}`,
      {
        parentContext,
        attributes: {
          'messaging.system': 'outbox',
          'opspulse.event_type': row.eventType,
        },
      },
      async () => {
        if (states.rabbitmq !== 'published') {
          try {
            const receipt = await params.destinations.publishToRabbitMq(row);
            if (receipt && typeof receipt === 'object') {
              rmqReceipt = receipt;
            }
            states.rabbitmq = 'published';
          } catch (err) {
            states.rabbitmq = 'failed';
            const msg = err instanceof Error ? err.message : 'RabbitMQ publish error';
            errors.push(`rabbitmq: ${msg}`);
          }
        }

        if (states.kafka !== 'published') {
          try {
            const receipt = await params.destinations.publishToKafka(row);
            if (receipt && typeof receipt === 'object') {
              kafkaReceipt = receipt;
            }
            states.kafka = 'published';
          } catch (err) {
            states.kafka = 'failed';
            const msg = err instanceof Error ? err.message : 'Kafka publish error';
            errors.push(`kafka: ${msg}`);
          }
        }
      },
    );

    const visEvents: PublishVisualizerInput[] = [
      {
        traceId,
        correlationId: row.correlationId ?? row.id,
        technology: 'outbox',
        eventType: 'outbox.polled',
        source: 'postgres-outbox',
        destination: 'outbox-relay',
        operationId: row.id,
        status: 'processing',
        label: `Polled ${row.eventType}`,
        metadata: {
          outboxEventId: row.id,
          aggregateType: row.aggregateType,
          eventType: row.eventType,
        },
      },
    ];

    if (rmqReceipt) {
      const receipt: RabbitMqPublishReceipt = rmqReceipt;
      visEvents.push({
        traceId,
        correlationId: row.correlationId ?? row.id,
        technology: 'rabbitmq',
        eventType: 'message.published',
        source: 'rmq-producer',
        destination: `exchange:${receipt.exchange}`,
        operationId: row.id,
        status: 'success',
        durationMs: receipt.durationMs,
        label: `Publish (${receipt.routingKey})`,
        metadata: {
          messageId: row.id,
          exchange: receipt.exchange,
          exchangeType: 'topic',
          routingKey: receipt.routingKey,
          confirmMode: true,
        },
      });
      if (receipt.matchedQueues.length === 0) {
        visEvents.push({
          traceId,
          correlationId: row.correlationId ?? row.id,
          technology: 'rabbitmq',
          eventType: 'message.unrouted',
          source: `exchange:${receipt.exchange}`,
          destination: 'rmq-producer',
          operationId: row.id,
          status: 'unrouted',
          label: `No binding matched ${receipt.routingKey}`,
          metadata: {
            messageId: row.id,
            exchange: receipt.exchange,
            routingKey: receipt.routingKey,
          },
        });
      } else {
        for (const match of receipt.matchedQueues) {
          visEvents.push({
            traceId,
            correlationId: row.correlationId ?? row.id,
            technology: 'rabbitmq',
            eventType: 'message.routed',
            source: `exchange:${receipt.exchange}`,
            destination: `queue:${match.queue}`,
            operationId: row.id,
            status: 'pending',
            label: `${match.bindingKey} -> ${match.queue}`,
            metadata: {
              messageId: row.id,
              exchange: receipt.exchange,
              routingKey: receipt.routingKey,
              bindingPattern: match.bindingKey,
              queue: match.queue,
            },
          });
        }
      }
    }

    if (kafkaReceipt) {
      const receipt: KafkaPublishReceipt = kafkaReceipt;
      visEvents.push(
        {
          traceId,
          correlationId: row.correlationId ?? row.id,
          technology: 'kafka',
          eventType: 'record.produced',
          source: 'kafka-producer',
          destination: 'kafka-broker',
          operationId: `${receipt.topic}:${receipt.partition}:${receipt.baseOffset}`,
          status: 'processing',
          durationMs: receipt.durationMs,
          label: `Send ${row.eventType} -> ${receipt.topic}`,
          metadata: {
            topic: receipt.topic,
            key: receipt.key,
            acks: -1,
            eventId: row.id,
            eventType: row.eventType,
          },
        },
        {
          traceId,
          correlationId: row.correlationId ?? row.id,
          technology: 'kafka',
          eventType: 'partition.appended',
          source: 'kafka-broker',
          destination: `partition:${receipt.topic}:${receipt.partition}`,
          operationId: `${receipt.topic}:${receipt.partition}:${receipt.baseOffset}`,
          status: 'success',
          durationMs: receipt.durationMs,
          label: `P${receipt.partition} @ offset ${receipt.baseOffset}`,
          metadata: {
            topic: receipt.topic,
            partition: receipt.partition,
            offset: receipt.baseOffset,
            key: receipt.key,
            eventId: row.id,
          },
        },
      );
    }

    void publishVisualizerBatch(visEvents, params.telemetryRedis);

    const rowDurationMs = Math.max(0.1, Math.round((performance.now() - rowStart) * 10) / 10);

    if (states.rabbitmq === 'published' && states.kafka === 'published') {
      await params.prisma.outboxEvent.update({
        where: { id: row.id },
        data: {
          status: 'PUBLISHED',
          publishedAt: new Date(),
          destinationStates: states as unknown as Prisma.InputJsonValue,
          lastError: null,
          nextRetryAt: null,
        },
      });
      result.published += 1;
      relayMetrics.recordWorkerOperation({
        component: 'outbox-relay',
        queue: 'rabbitmq+kafka',
        outcome: 'success',
        durationMs: rowDurationMs,
      });
      void publishLiveTelemetryEvent(
        {
          id: randomUUID(),
          traceId,
          requestId: row.correlationId ?? row.id,
          correlationId: row.correlationId ?? row.id,
          timestamp: new Date().toISOString(),
          component: 'outbox-relay',
          stage: 'outbox.relay',
          routeTemplate: row.eventType,
          tenantRef: row.tenantId ? `tid:${row.tenantId.slice(0, 8)}` : undefined,
          outcome: 'SUCCESS',
          durationMs: rowDurationMs,
          brokerOrQueue: 'rabbitmq+kafka',
        },
        params.telemetryRedis,
      );
      continue;
    }

    const nextRetryCount = row.retryCount + 1;
    const isPermanent = nextRetryCount >= maxRetries;
    const backoffMs = Math.min(2000 * 2 ** row.retryCount, 60_000);
    const nextRetryAt = isPermanent ? null : new Date(Date.now() + backoffMs);
    const sanitizedError = JSON.stringify(
      redactSensitiveFields({ errors }),
    ).slice(0, 480);

    await params.prisma.outboxEvent.update({
      where: { id: row.id },
      data: {
        status: isPermanent ? 'FAILED' : 'PENDING',
        retryCount: nextRetryCount,
        destinationStates: states as unknown as Prisma.InputJsonValue,
        lastError: sanitizedError,
        nextRetryAt,
      },
    });
    relayMetrics.recordWorkerOperation({
      component: 'outbox-relay',
      queue: 'rabbitmq+kafka',
      outcome: isPermanent ? 'failed' : 'retried',
      durationMs: rowDurationMs,
    });
    void publishLiveTelemetryEvent(
      {
        id: randomUUID(),
        traceId,
        requestId: row.correlationId ?? row.id,
        correlationId: row.correlationId ?? row.id,
        timestamp: new Date().toISOString(),
        component: 'outbox-relay',
        stage: 'outbox.relay',
        routeTemplate: row.eventType,
        tenantRef: row.tenantId ? `tid:${row.tenantId.slice(0, 8)}` : undefined,
        outcome: isPermanent ? 'ERROR' : 'RETRIED',
        durationMs: rowDurationMs,
        retryCount: nextRetryCount,
        brokerOrQueue: 'rabbitmq+kafka',
        safeErrorSummary: sanitizedError.slice(0, 180),
      },
      params.telemetryRedis,
    );

    if (isPermanent) {
      result.failedPermanently += 1;
      relayLogger.error(
        { outboxEventId: row.id, eventType: row.eventType, states },
        'Outbox event exhausted max retries and moved to FAILED',
      );
    } else {
      result.partialOrRetried += 1;
      relayLogger.warn(
        { outboxEventId: row.id, eventType: row.eventType, states, nextRetryCount },
        'Outbox event publish incomplete; scheduled bounded retry',
      );
    }
  }

  return result;
}
