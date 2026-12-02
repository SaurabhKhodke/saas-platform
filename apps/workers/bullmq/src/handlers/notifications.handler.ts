import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  notificationJobSchema,
  type NotificationJobPayload,
} from '@opspulse/event-contracts';
import { faultRuntime } from '@opspulse/telemetry';
import { DevEmailSinkAdapter, type EmailProvider } from '../email-adapter.js';
import { getWorkerConfig } from '../env.js';

function deterministicNotificationUuid(idempotencyKey: string): string {
  const hash = createHash('sha256').update(`opspulse-notif:${idempotencyKey}`).digest();
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x40;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export async function processNotificationJob(params: {
  prisma: PrismaClient;
  data: NotificationJobPayload;
  attemptsMade: number;
  maxAttempts: number;
  emailProvider?: EmailProvider;
}): Promise<{ status: 'SENT' | 'DUPLICATE_SKIPPED'; notificationId: string }> {
  const payload = notificationJobSchema.parse(params.data);
  const consumerName = 'bullmq:notifications';
  const notificationId = deterministicNotificationUuid(payload.idempotencyKey);

  const alreadyProcessed = await params.prisma.inboxProcessedMessage.findUnique({
    where: {
      consumerName_messageId: {
        consumerName,
        messageId: payload.idempotencyKey,
      },
    },
  });

  if (alreadyProcessed) {
    return { status: 'DUPLICATE_SKIPPED', notificationId };
  }

  const recipient = await params.prisma.user.findUnique({
    where: { id: payload.recipientUserId },
    select: { id: true, email: true, status: true },
  });

  if (!recipient || recipient.status !== 'ACTIVE') {
    await params.prisma.inboxProcessedMessage.create({
      data: {
        consumerName,
        messageId: payload.idempotencyKey,
        tenantId: payload.tenantId,
      },
    });
    return { status: 'DUPLICATE_SKIPPED', notificationId };
  }

  await params.prisma.notification.upsert({
    where: { id: notificationId },
    update: {},
    create: {
      id: notificationId,
      tenantId: payload.tenantId,
      recipientUserId: payload.recipientUserId,
      channel: payload.sendEmail ? 'EMAIL' : 'IN_APP',
      type: payload.jobType,
      subject: payload.subject,
      content: payload.message,
      templateKey: `tpl.${payload.jobType}`,
      status: 'PENDING',
      retryCount: 0,
      relatedEntityType: 'ticket',
      relatedEntityId: payload.ticketId,
      correlationId: payload.correlationId,
    },
  });

  const attemptNumber = params.attemptsMade + 1;
  const emailProvider = params.emailProvider ?? new DevEmailSinkAdapter();
  const config = getWorkerConfig();

  if (payload.sendEmail) {
    try {
      const degradedFault = faultRuntime.getActiveFault('notification_provider_degraded');
      if (degradedFault) {
        const rate = Math.min(
          100,
          Math.max(10, Number(degradedFault.parameters.failureRatePercent ?? 100)),
        );
        if (rate >= 100 || Math.random() * 100 < rate) {
          throw new Error(
            `Simulated notification provider outage (${rate}% degradation, fault run ${degradedFault.runId.slice(0, 8)})`,
          );
        }
      }

      await emailProvider.send({
        to: recipient.email,
        from: config.EMAIL_FROM,
        subject: payload.subject,
        bodyText: payload.message,
        correlationId: payload.correlationId,
      });
    } catch (err) {
      const safeMessage =
        err instanceof Error ? err.message.slice(0, 300) : 'Email provider error';
      const isFinalAttempt = attemptNumber >= params.maxAttempts;

      await params.prisma.$transaction([
        params.prisma.notificationAttempt.create({
          data: {
            tenantId: payload.tenantId,
            notificationId,
            attemptNumber,
            provider: emailProvider.name,
            status: 'FAILED',
            errorCode: 'DELIVERY_FAILED',
            errorMessage: safeMessage,
          },
        }),
        params.prisma.notification.update({
          where: { id: notificationId },
          data: {
            retryCount: attemptNumber,
            status: isFinalAttempt ? 'FAILED' : 'PENDING',
          },
        }),
      ]);

      throw err;
    }
  }

  await params.prisma.$transaction([
    params.prisma.notificationAttempt.create({
      data: {
        tenantId: payload.tenantId,
        notificationId,
        attemptNumber,
        provider: payload.sendEmail ? emailProvider.name : 'in-app-store',
        status: 'SUCCESS',
      },
    }),
    params.prisma.notification.update({
      where: { id: notificationId },
      data: {
        status: 'SENT',
        sentAt: new Date(),
      },
    }),
    params.prisma.inboxProcessedMessage.create({
      data: {
        consumerName,
        messageId: payload.idempotencyKey,
        tenantId: payload.tenantId,
      },
    }),
  ]);

  return { status: 'SENT', notificationId };
}
