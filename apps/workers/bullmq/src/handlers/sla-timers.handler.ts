import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  slaTimerJobSchema,
  type SlaTimerJobPayload,
} from '@opspulse/event-contracts';

function deterministicSlaNotificationId(idempotencyKey: string): string {
  const hash = createHash('sha256').update(`opspulse-sla-notif:${idempotencyKey}`).digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x40;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export async function processSlaTimerJob(params: {
  prisma: PrismaClient;
  data: SlaTimerJobPayload;
}): Promise<{
  status: 'RECORDED' | 'SKIPPED_CLOSED' | 'DUPLICATE_SKIPPED';
}> {
  const payload = slaTimerJobSchema.parse(params.data);
  const consumerName = 'bullmq:sla-timers';

  const alreadyProcessed = await params.prisma.inboxProcessedMessage.findUnique({
    where: {
      consumerName_messageId: {
        consumerName,
        messageId: payload.idempotencyKey,
      },
    },
  });

  if (alreadyProcessed) {
    return { status: 'DUPLICATE_SKIPPED' };
  }

  const ticket = await params.prisma.ticket.findUnique({
    where: {
      tenantId_id: {
        tenantId: payload.tenantId,
        id: payload.ticketId,
      },
    },
    select: {
      id: true,
      ticketNumber: true,
      subject: true,
      status: true,
      assigneeUserId: true,
    },
  });

  if (!ticket || ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') {
    await params.prisma.inboxProcessedMessage.create({
      data: {
        consumerName,
        messageId: payload.idempotencyKey,
        tenantId: payload.tenantId,
      },
    });
    return { status: 'SKIPPED_CLOSED' };
  }

  const eventType = payload.stage === 'WARNING' ? 'sla.approaching' : 'sla.breached';
  const notifId = deterministicSlaNotificationId(payload.idempotencyKey);

  await params.prisma.$transaction(async (tx) => {
    await tx.ticketEvent.create({
      data: {
        tenantId: payload.tenantId,
        ticketId: ticket.id,
        eventType,
        metadata: {
          stage: payload.stage,
          priority: payload.priority,
          dueAtIso: payload.dueAtIso,
          correlationId: payload.correlationId,
        },
      },
    });

    if (ticket.assigneeUserId) {
      await tx.notification.upsert({
        where: { id: notifId },
        update: {},
        create: {
          id: notifId,
          tenantId: payload.tenantId,
          recipientUserId: ticket.assigneeUserId,
          channel: 'IN_APP',
          type: eventType,
          subject:
            payload.stage === 'WARNING'
              ? `SLA approaching for ${ticket.ticketNumber}`
              : `SLA breached for ${ticket.ticketNumber}`,
          content: `Ticket ${ticket.ticketNumber} (${ticket.subject}) has reached ${payload.stage} SLA threshold.`,
          templateKey: `tpl.${eventType}`,
          status: 'SENT',
          relatedEntityType: 'ticket',
          relatedEntityId: ticket.id,
          correlationId: payload.correlationId,
          sentAt: new Date(),
        },
      });
    }

    await tx.inboxProcessedMessage.create({
      data: {
        consumerName,
        messageId: payload.idempotencyKey,
        tenantId: payload.tenantId,
      },
    });
  });

  return { status: 'RECORDED' };
}
