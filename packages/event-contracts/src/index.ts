import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const DOMAIN_EVENT_TYPES = [
  'ticket.created',
  'ticket.assigned',
  'ticket.status_changed',
  'ticket.comment_added',
  'ticket.resolved',
  'ticket.reopened',
  'customer.created',
  'customer.updated',
  'customer.archived',
] as const;

export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

export const eventActorSchema = z.object({
  type: z.enum(['user', 'customer', 'system']),
  id: z.string().uuid().nullable(),
});

export const domainEventEnvelopeSchema = z.object({
  eventId: z.string().uuid(),
  eventType: z.enum(DOMAIN_EVENT_TYPES),
  eventVersion: z.literal(1),
  occurredAt: z.string().datetime(),
  tenantId: z.string().uuid(),
  aggregateType: z.enum(['ticket', 'customer']),
  aggregateId: z.string().uuid(),
  correlationId: z.string().min(1),
  causationId: z.string().nullable(),
  traceparent: z.string().min(10).max(128).optional(),
  actor: eventActorSchema,
  data: z.record(z.string(), z.unknown()),
});

export type DomainEventEnvelope = z.infer<typeof domainEventEnvelopeSchema>;

export function createDomainEventEnvelope(params: {
  eventType: DomainEventType;
  tenantId: string;
  aggregateType: 'ticket' | 'customer';
  aggregateId: string;
  correlationId: string;
  causationId?: string | null;
  traceparent?: string;
  actor: { type: 'user' | 'customer' | 'system'; id: string | null };
  data: Record<string, unknown>;
}): DomainEventEnvelope {
  return domainEventEnvelopeSchema.parse({
    eventId: randomUUID(),
    eventType: params.eventType,
    eventVersion: 1,
    occurredAt: new Date().toISOString(),
    tenantId: params.tenantId,
    aggregateType: params.aggregateType,
    aggregateId: params.aggregateId,
    correlationId: params.correlationId,
    causationId: params.causationId ?? null,
    ...(params.traceparent ? { traceparent: params.traceparent } : {}),
    actor: params.actor,
    data: params.data,
  });
}

// ============================================================================
// Phase 2: BullMQ Job Contracts
// ============================================================================

export const BULLMQ_QUEUES = {
  NOTIFICATIONS: 'notifications',
  SLA_TIMERS: 'sla-timers',
} as const;

export type BullMqQueueName = (typeof BULLMQ_QUEUES)[keyof typeof BULLMQ_QUEUES];

export const notificationJobSchema = z.object({
  jobType: z.enum([
    'ticket.created',
    'ticket.assigned',
    'ticket.comment_added',
    'ticket.resolved',
  ]),
  idempotencyKey: z.string().min(8).max(150),
  tenantId: z.string().uuid(),
  recipientUserId: z.string().uuid(),
  ticketId: z.string().uuid(),
  ticketNumber: z.string().min(1).max(32),
  subject: z.string().min(1).max(250),
  message: z.string().min(1).max(2000),
  correlationId: z.string().min(1),
  traceparent: z.string().min(10).max(128).optional(),
  sendEmail: z.boolean().default(true),
});

export type NotificationJobPayload = z.infer<typeof notificationJobSchema>;

export const slaTimerJobSchema = z.object({
  stage: z.enum(['WARNING', 'BREACH']),
  idempotencyKey: z.string().min(8).max(150),
  tenantId: z.string().uuid(),
  ticketId: z.string().uuid(),
  ticketNumber: z.string().min(1).max(32),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
  dueAtIso: z.string().datetime(),
  correlationId: z.string().min(1),
  traceparent: z.string().min(10).max(128).optional(),
});

export type SlaTimerJobPayload = z.infer<typeof slaTimerJobSchema>;

// ============================================================================
// Phase 3: RabbitMQ Topology & Kafka Topics
// ============================================================================

export const RABBITMQ_TOPOLOGY = {
  EXCHANGES: {
    DOMAIN_EVENTS: 'opspulse.domain.events',
    COMMANDS: 'opspulse.commands',
    DLX: 'opspulse.dlx',
  },
  QUEUES: {
    TICKET_ASSIGNMENT: 'ticket.assignment',
    WORKFLOW_TRIGGER: 'workflow.trigger',
    TICKET_AUDIT: 'ticket.audit',
    NOTIFICATION_DISPATCH: 'notification.dispatch',
  },
  DLQS: {
    TICKET_ASSIGNMENT: 'ticket.assignment.dlq',
    WORKFLOW_TRIGGER: 'workflow.trigger.dlq',
    TICKET_AUDIT: 'ticket.audit.dlq',
    NOTIFICATION_DISPATCH: 'notification.dispatch.dlq',
  },
  ROUTING_KEYS: {
    NOTIFICATION_SEND: 'notification.send',
  },
} as const;

export const KAFKA_TOPICS = {
  TICKET_EVENTS: 'opspulse.ticket-events.v1',
  CUSTOMER_EVENTS: 'opspulse.customer-events.v1',
} as const;

export const ALL_KAFKA_TOPICS = [
  KAFKA_TOPICS.TICKET_EVENTS,
  KAFKA_TOPICS.CUSTOMER_EVENTS,
] as const;

export function getKafkaTopicForAggregate(aggregateType: string): string {
  return aggregateType === 'customer'
    ? KAFKA_TOPICS.CUSTOMER_EVENTS
    : KAFKA_TOPICS.TICKET_EVENTS;
}
