import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Channel, ConsumeMessage } from 'amqplib';
import {
  domainEventEnvelopeSchema,
  RABBITMQ_TOPOLOGY,
  type DomainEventEnvelope,
} from '@opspulse/event-contracts';
import {
  extractContextFromHeaders,
  faultRuntime,
  getServiceMetrics,
  publishLiveTelemetryEvent,
  publishVisualizerBatch,
  publishVisualizerEvent,
  withSpan,
} from '@opspulse/telemetry';
import type { Redis } from 'ioredis';
import { rmqLogger } from './logger.js';

export type RabbitMqQueueName =
  | typeof RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT
  | typeof RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER
  | typeof RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT
  | typeof RABBITMQ_TOPOLOGY.QUEUES.NOTIFICATION_DISPATCH;

export type QueueProcessorOverride = (
  envelope: DomainEventEnvelope,
  tx: Prisma.TransactionClient,
) => Promise<void>;

export async function handleRabbitMqMessage(params: {
  prisma: PrismaClient;
  channel: Channel;
  queueName: RabbitMqQueueName;
  message: ConsumeMessage;
  maxRetries?: number;
  overrideProcessor?: QueueProcessorOverride;
  telemetryRedis?: Redis | null;
}): Promise<'ACKED' | 'DUPLICATE' | 'RETRIED' | 'DEAD_LETTERED'> {
  const { prisma, channel, queueName, message } = params;
  const maxRetries = params.maxRetries ?? 2;
  const rmqMetrics = getServiceMetrics('opspulse-consumer-rabbitmq');
  const startedAt = performance.now();

  let envelope: DomainEventEnvelope;
  try {
    const rawJson = JSON.parse(message.content.toString('utf8')) as unknown;
    envelope = domainEventEnvelopeSchema.parse(rawJson);
  } catch (err) {
    // Poison / unparseable message -> reject without requeue so DLX routes it to *.dlq
    rmqLogger.warn(
      { queueName, err: err instanceof Error ? err.message : 'Invalid payload' },
      'Poison message rejected to RabbitMQ dead-letter queue',
    );
    rmqMetrics.recordWorkerOperation({
      component: 'rabbitmq',
      queue: queueName,
      outcome: 'dead_lettered',
      durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
    });
    channel.nack(message, false, false);
    return 'DEAD_LETTERED';
  }

  const consumerName = `rabbitmq:${queueName}`;
  const headers = (message.properties.headers ?? {}) as Record<string, unknown>;
  const retryCount = Number(headers['x-retry-count'] ?? 0);
  const rawTraceparent =
    typeof headers.traceparent === 'string'
      ? headers.traceparent
      : envelope.traceparent;
  const traceIdParts = rawTraceparent?.split('-');
  const traceId =
    traceIdParts?.[1] && /^[0-9a-f]{32}$/i.test(traceIdParts[1])
      ? traceIdParts[1].toLowerCase()
      : randomBytes(16).toString('hex');
  const parentContext = extractContextFromHeaders(
    rawTraceparent ? { traceparent: rawTraceparent } : {},
  );
  const queueNode = `queue:${queueName}`;
  const consumerNode = `consumer:${queueName}`;

  void publishVisualizerEvent(
    {
      traceId,
      correlationId: envelope.correlationId,
      technology: 'rabbitmq',
      eventType: 'message.delivered',
      source: queueNode,
      destination: consumerNode,
      operationId: envelope.eventId,
      status: 'processing',
      label: `Deliver ${envelope.eventType} (tag #${message.fields.deliveryTag})`,
      metadata: {
        messageId: envelope.eventId,
        queue: queueName,
        consumer: consumerName,
        deliveryTag: message.fields.deliveryTag,
        redelivered: message.fields.redelivered,
        retryCount,
        prefetch: 10,
        manualAck: true,
      },
    },
    params.telemetryRedis,
  );

  try {
    const outcome = await withSpan(
      `rabbitmq.consume.${queueName}`,
      {
        parentContext,
        attributes: {
          'messaging.system': 'rabbitmq',
          'messaging.destination.name': queueName,
          'opspulse.event_type': envelope.eventType,
        },
      },
      async () =>
        prisma.$transaction(async (tx) => {
          const existing = await tx.inboxProcessedMessage.findUnique({
            where: {
              consumerName_messageId: {
                consumerName,
                messageId: envelope.eventId,
              },
            },
          });

          if (existing) {
            return 'DUPLICATE' as const;
          }

          const partialFault = faultRuntime.getActiveFault('partial_message_failure');
          if (partialFault) {
            const targetQueue = String(partialFault.parameters.targetQueue ?? 'ticket.audit');
            const failAttempts = Math.min(
              3,
              Math.max(1, Number(partialFault.parameters.failAttemptsBeforeSuccess ?? 1)),
            );
            if ((targetQueue === 'all' || targetQueue === queueName) && retryCount < failAttempts) {
              throw new Error(
                `Injected partial message failure on ${queueName} (attempt ${retryCount + 1}/${failAttempts}, fault run ${partialFault.runId.slice(0, 8)})`,
              );
            }
          }

          if (params.overrideProcessor) {
            await params.overrideProcessor(envelope, tx);
          } else {
            await executeQueueBusinessLogic(queueName, envelope, tx);
          }

          await tx.inboxProcessedMessage.create({
            data: {
              consumerName,
              messageId: envelope.eventId,
              eventId: envelope.eventId,
              tenantId: envelope.tenantId,
            },
          });

          return 'PROCESSED' as const;
        }),
    );

    const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
    rmqMetrics.recordWorkerOperation({
      component: 'rabbitmq',
      queue: queueName,
      outcome: outcome === 'DUPLICATE' ? 'duplicate' : 'success',
      durationMs,
    });
    void publishLiveTelemetryEvent(
      {
        id: randomUUID(),
        traceId,
        requestId: envelope.correlationId,
        correlationId: envelope.correlationId,
        timestamp: new Date().toISOString(),
        component: 'rabbitmq',
        stage: `consumer.rabbitmq.${queueName}`,
        routeTemplate: envelope.eventType,
        tenantRef: `tid:${envelope.tenantId.slice(0, 8)}`,
        outcome: 'SUCCESS',
        durationMs,
        retryCount,
        brokerOrQueue: queueName,
      },
      params.telemetryRedis,
    );

    channel.ack(message);
    void publishVisualizerEvent(
      {
        traceId,
        correlationId: envelope.correlationId,
        technology: 'rabbitmq',
        eventType: 'message.acknowledged',
        source: consumerNode,
        destination: queueNode,
        operationId: envelope.eventId,
        status: 'success',
        durationMs,
        label: `ACK ${envelope.eventType} (${outcome}, ${durationMs}ms)`,
        metadata: {
          messageId: envelope.eventId,
          queue: queueName,
          consumer: consumerName,
          outcome,
          retryCount,
        },
      },
      params.telemetryRedis,
    );
    return outcome === 'DUPLICATE' ? 'DUPLICATE' : 'ACKED';
  } catch (err) {
    const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
    const safeError = err instanceof Error ? err.message : 'Handler error';
    if (retryCount < maxRetries) {
      rmqLogger.warn(
        {
          queueName,
          eventId: envelope.eventId,
          retryCount: retryCount + 1,
          err: safeError,
        },
        'Transient RabbitMQ consumer failure; requeueing retry attempt',
      );
      channel.sendToQueue(queueName, message.content, {
        persistent: true,
        contentType: 'application/json',
        messageId: message.properties.messageId,
        correlationId: message.properties.correlationId,
        headers: {
          ...headers,
          'x-retry-count': retryCount + 1,
        },
      });
      rmqMetrics.recordWorkerOperation({
        component: 'rabbitmq',
        queue: queueName,
        outcome: 'retried',
        durationMs,
      });
      void publishLiveTelemetryEvent(
        {
          id: randomUUID(),
          traceId,
          requestId: envelope.correlationId,
          correlationId: envelope.correlationId,
          timestamp: new Date().toISOString(),
          component: 'rabbitmq',
          stage: `consumer.rabbitmq.${queueName}`,
          routeTemplate: envelope.eventType,
          tenantRef: `tid:${envelope.tenantId.slice(0, 8)}`,
          outcome: 'RETRIED',
          durationMs,
          retryCount: retryCount + 1,
          brokerOrQueue: queueName,
          safeErrorSummary: safeError.slice(0, 180),
        },
        params.telemetryRedis,
      );
      channel.ack(message);
      void publishVisualizerEvent(
        {
          traceId,
          correlationId: envelope.correlationId,
          technology: 'rabbitmq',
          eventType: 'message.requeued',
          source: consumerNode,
          destination: queueNode,
          operationId: envelope.eventId,
          status: 'retrying',
          durationMs,
          label: `Requeued retry #${retryCount + 1}/${maxRetries}`,
          metadata: {
            messageId: envelope.eventId,
            queue: queueName,
            nextRetryCount: retryCount + 1,
            maxRetries,
            errorSummary: safeError.slice(0, 180),
          },
        },
        params.telemetryRedis,
      );
      return 'RETRIED';
    }

    rmqLogger.error(
      {
        queueName,
        eventId: envelope.eventId,
        retryCount,
        err: safeError,
      },
      'RabbitMQ consumer retries exhausted; routing message to DLQ',
    );
    rmqMetrics.recordWorkerOperation({
      component: 'rabbitmq',
      queue: queueName,
      outcome: 'dead_lettered',
      durationMs,
    });
    void publishLiveTelemetryEvent(
      {
        id: randomUUID(),
        traceId,
        requestId: envelope.correlationId,
        correlationId: envelope.correlationId,
        timestamp: new Date().toISOString(),
        component: 'rabbitmq',
        stage: `consumer.rabbitmq.${queueName}`,
        routeTemplate: envelope.eventType,
        tenantRef: `tid:${envelope.tenantId.slice(0, 8)}`,
        outcome: 'DEAD_LETTERED',
        durationMs,
        retryCount,
        brokerOrQueue: `${queueName}.dlq`,
        errorCategory: 'DLQ_ROUTED',
        safeErrorSummary: safeError.slice(0, 180),
      },
      params.telemetryRedis,
    );
    channel.nack(message, false, false);
    void publishVisualizerBatch(
      [
        {
          traceId,
          correlationId: envelope.correlationId,
          technology: 'rabbitmq',
          eventType: 'message.rejected',
          source: consumerNode,
          destination: `exchange:${RABBITMQ_TOPOLOGY.EXCHANGES.DLX}`,
          operationId: envelope.eventId,
          status: 'dead_lettered',
          durationMs,
          label: `NACK requeue=false -> ${RABBITMQ_TOPOLOGY.EXCHANGES.DLX}`,
          metadata: {
            messageId: envelope.eventId,
            queue: queueName,
            retryCount,
            errorSummary: safeError.slice(0, 180),
          },
        },
        {
          traceId,
          correlationId: envelope.correlationId,
          technology: 'rabbitmq',
          eventType: 'message.dead_lettered',
          source: `exchange:${RABBITMQ_TOPOLOGY.EXCHANGES.DLX}`,
          destination: 'dlq:operational',
          operationId: envelope.eventId,
          status: 'dead_lettered',
          durationMs,
          label: `Dead-lettered -> ${queueName}.dlq`,
          metadata: {
            messageId: envelope.eventId,
            dlq: `${queueName}.dlq`,
            exchange: RABBITMQ_TOPOLOGY.EXCHANGES.DLX,
          },
        },
      ],
      params.telemetryRedis,
    );
    return 'DEAD_LETTERED';
  }
}

async function executeQueueBusinessLogic(
  queueName: RabbitMqQueueName,
  envelope: DomainEventEnvelope,
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (queueName === RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT) {
    if (envelope.eventType !== 'ticket.created') return;
    const ticket = await tx.ticket.findUnique({
      where: {
        tenantId_id: { tenantId: envelope.tenantId, id: envelope.aggregateId },
      },
      select: { id: true, teamId: true, priority: true },
    });
    if (!ticket || ticket.teamId) return;

    if (ticket.priority === 'HIGH' || ticket.priority === 'URGENT') {
      const techTeam = await tx.team.findFirst({
        where: {
          tenantId: envelope.tenantId,
          name: { contains: 'Technical', mode: 'insensitive' },
        },
        select: { id: true, name: true },
      });
      if (techTeam) {
        await tx.ticket.update({
          where: { id: ticket.id },
          data: { teamId: techTeam.id },
        });
        await tx.ticketEvent.create({
          data: {
            tenantId: envelope.tenantId,
            ticketId: ticket.id,
            eventType: 'ticket.auto_routed',
            toState: { teamId: techTeam.id, teamName: techTeam.name },
            metadata: { source: 'rabbitmq:ticket.assignment', eventId: envelope.eventId },
          },
        });
      }
    }
    return;
  }

  if (queueName === RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER) {
    const activeWorkflows = await tx.workflow.findMany({
      where: {
        tenantId: envelope.tenantId,
        triggerEvent: envelope.eventType,
        status: 'ACTIVE',
      },
    });
    for (const wf of activeWorkflows) {
      const exec = await tx.workflowExecution.create({
        data: {
          tenantId: envelope.tenantId,
          workflowId: wf.id,
          triggerEntityType: envelope.aggregateType,
          triggerEntityId: envelope.aggregateId,
          status: 'COMPLETED',
          completedAt: new Date(),
        },
      });
      await tx.workflowExecutionStep.create({
        data: {
          tenantId: envelope.tenantId,
          executionId: exec.id,
          stepOrder: 1,
          actionType: 'rabbitmq_event_dispatched',
          status: 'COMPLETED',
          inputPayload: { eventId: envelope.eventId, eventType: envelope.eventType },
          outputPayload: { processed: true },
          completedAt: new Date(),
        },
      });
    }
    return;
  }

  if (queueName === RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT) {
    await tx.auditLog.create({
      data: {
        tenantId: envelope.tenantId,
        actorType: 'CONSUMER',
        action: `rabbitmq.observed.${envelope.eventType}`,
        resourceType: envelope.aggregateType,
        resourceId: envelope.aggregateId,
        summary: `RabbitMQ audit consumer processed ${envelope.eventType}`,
        metadata: { eventId: envelope.eventId, correlationId: envelope.correlationId },
        requestId: envelope.correlationId,
      },
    });
  }
}
