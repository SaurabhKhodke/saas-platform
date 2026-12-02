import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BULLMQ_QUEUES,
  type NotificationJobPayload,
  type SlaTimerJobPayload,
} from '@opspulse/event-contracts';
import { faultRuntime } from '@opspulse/telemetry';
import type { EmailProvider } from './email-adapter.js';
import { getWorkerConfig } from './env.js';
import { processNotificationJob } from './handlers/notifications.handler.js';
import { processSlaTimerJob } from './handlers/sla-timers.handler.js';
import { prisma } from './prisma.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

function getTestRedisConn() {
  const config = getWorkerConfig();
  const parsed = new URL(config.REDIS_URL);
  const dbText = parsed.pathname.replace(/^\//, '');
  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    db: dbText.length > 0 ? Number(dbText) : 1,
    maxRetriesPerRequest: null as null,
  };
}

describe('BullMQ Workers: Delayed SLA Timers, Retries & Idempotency', () => {
  let acmeTenantId = '';
  let acmeCustomerId = '';
  let acmeAgent1Id = '';

  beforeAll(async () => {
    execSync('./node_modules/.bin/tsx prisma/seed.ts', {
      cwd: repoRoot,
      stdio: 'pipe',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL,
      },
    });

    const acme = await prisma.tenant.findUniqueOrThrow({ where: { slug: 'acme' } });
    acmeTenantId = acme.id;
    const customer = await prisma.customer.findFirstOrThrow({
      where: { tenantId: acmeTenantId },
    });
    acmeCustomerId = customer.id;
    const agent = await prisma.user.findUniqueOrThrow({
      where: { email: 'agent1@acme.opspulse.local' },
    });
    acmeAgent1Id = agent.id;

    const conn = getTestRedisConn();
    const redis = new Redis({ host: conn.host, port: conn.port, db: conn.db });
    await redis.flushdb();
    await redis.quit();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('executes delayed SLA timer job at/after due delay and skips cleanly when ticket is resolved', async () => {
    const conn = getTestRedisConn();
    const prefix = `opspulse-test-sla-${randomUUID().slice(0, 6)}`;
    const queue = new Queue<SlaTimerJobPayload>(BULLMQ_QUEUES.SLA_TIMERS, {
      prefix,
      connection: conn,
    });

    const openTicket = await prisma.ticket.create({
      data: {
        tenantId: acmeTenantId,
        ticketNumber: `ACM-SLA-${randomUUID().slice(0, 6)}`,
        customerId: acmeCustomerId,
        subject: 'Delayed SLA worker test ticket',
        description: 'Testing BullMQ delayed SLA reminder execution.',
        status: 'OPEN',
        priority: 'HIGH',
        assigneeUserId: acmeAgent1Id,
      },
    });

    const resolvedTicket = await prisma.ticket.create({
      data: {
        tenantId: acmeTenantId,
        ticketNumber: `ACM-RES-${randomUUID().slice(0, 6)}`,
        customerId: acmeCustomerId,
        subject: 'Resolved SLA skip test ticket',
        description: 'Testing BullMQ skips SLA warning on already resolved ticket.',
        status: 'RESOLVED',
        priority: 'HIGH',
        assigneeUserId: acmeAgent1Id,
        resolvedAt: new Date(),
      },
    });

    let resolveDone!: () => void;
    let completedCount = 0;
    const allCompleted = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const worker = new Worker<SlaTimerJobPayload>(
      BULLMQ_QUEUES.SLA_TIMERS,
      async (job) => processSlaTimerJob({ prisma, data: job.data }),
      { prefix, connection: conn },
    );

    const results: string[] = [];
    worker.on('completed', (_job, res: { status: string }) => {
      results.push(res.status);
      completedCount += 1;
      if (completedCount === 2) {
        resolveDone();
      }
    });

    const enqueuedAt = Date.now();
    await queue.add(
      'sla.warning',
      {
        stage: 'WARNING',
        idempotencyKey: `sla:WARNING:${openTicket.id}`,
        tenantId: acmeTenantId,
        ticketId: openTicket.id,
        ticketNumber: openTicket.ticketNumber,
        priority: 'HIGH',
        dueAtIso: new Date(Date.now() + 60_000).toISOString(),
        correlationId: 'test-sla-delayed',
      },
      { delay: 300 },
    );

    await queue.add(
      'sla.warning',
      {
        stage: 'WARNING',
        idempotencyKey: `sla:WARNING:${resolvedTicket.id}`,
        tenantId: acmeTenantId,
        ticketId: resolvedTicket.id,
        ticketNumber: resolvedTicket.ticketNumber,
        priority: 'HIGH',
        dueAtIso: new Date(Date.now() + 60_000).toISOString(),
        correlationId: 'test-sla-resolved',
      },
      { delay: 50 },
    );

    await allCompleted;
    const elapsedMs = Date.now() - enqueuedAt;

    await worker.close();
    await queue.close();

    expect(elapsedMs).toBeGreaterThanOrEqual(250);
    expect(results).toContain('RECORDED');
    expect(results).toContain('SKIPPED_CLOSED');

    const slaEvents = await prisma.ticketEvent.findMany({
      where: { ticketId: openTicket.id, eventType: 'sla.approaching' },
    });
    expect(slaEvents.length).toBe(1);
  });

  it('retries transient notification delivery failures and deduplicates duplicate executions via inbox idempotency', async () => {
    const conn = getTestRedisConn();
    const prefix = `opspulse-test-notif-${randomUUID().slice(0, 6)}`;
    const queue = new Queue<NotificationJobPayload>(BULLMQ_QUEUES.NOTIFICATIONS, {
      prefix,
      connection: conn,
    });

    const ticket = await prisma.ticket.create({
      data: {
        tenantId: acmeTenantId,
        ticketNumber: `ACM-NTF-${randomUUID().slice(0, 6)}`,
        customerId: acmeCustomerId,
        subject: 'Notification retry & idempotency ticket',
        description: 'Testing transient failure retry and deduplication.',
        status: 'OPEN',
        priority: 'URGENT',
        assigneeUserId: acmeAgent1Id,
      },
    });

    let sendAttempts = 0;
    const flakyProvider: EmailProvider = {
      name: 'test-flaky-sink',
      async send() {
        sendAttempts += 1;
        if (sendAttempts === 1) {
          throw new Error('Simulated transient email provider 503');
        }
        return {
          provider: 'test-flaky-sink',
          accepted: true,
          messageId: `msg-${sendAttempts}`,
        };
      },
    };

    let finishRetry!: () => void;
    const retryCompleted = new Promise<void>((resolve) => {
      finishRetry = resolve;
    });

    const worker = new Worker<NotificationJobPayload>(
      BULLMQ_QUEUES.NOTIFICATIONS,
      async (job) =>
        processNotificationJob({
          prisma,
          data: job.data,
          attemptsMade: job.attemptsMade,
          maxAttempts: job.opts.attempts ?? 3,
          emailProvider: flakyProvider,
        }),
      { prefix, connection: conn },
    );

    let finalNotificationId = '';
    worker.on('completed', (_job, res: { notificationId: string }) => {
      finalNotificationId = res.notificationId;
      finishRetry();
    });

    const payload: NotificationJobPayload = {
      jobType: 'ticket.assigned',
      idempotencyKey: `notif:test-retry:${ticket.id}:${acmeAgent1Id}`,
      tenantId: acmeTenantId,
      recipientUserId: acmeAgent1Id,
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      subject: `Ticket ${ticket.ticketNumber} assigned`,
      message: 'Please review this urgent ticket.',
      correlationId: 'test-notif-retry',
      sendEmail: true,
    };

    await queue.add('ticket.assigned', payload, {
      attempts: 3,
      backoff: { type: 'fixed', delay: 100 },
    });

    await retryCompleted;
    await worker.close();
    await queue.close();

    expect(sendAttempts).toBe(2);

    const notification = await prisma.notification.findUniqueOrThrow({
      where: { id: finalNotificationId },
      include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
    });

    expect(notification.status).toBe('SENT');
    expect(notification.retryCount).toBe(1);
    expect(notification.attempts.length).toBe(2);
    expect(notification.attempts[0]?.status).toBe('FAILED');
    expect(notification.attempts[1]?.status).toBe('SUCCESS');

    // Duplicate replay with identical idempotencyKey must be skipped safely without calling emailProvider
    const duplicateResult = await processNotificationJob({
      prisma,
      data: payload,
      attemptsMade: 0,
      maxAttempts: 3,
      emailProvider: flakyProvider,
    });
    expect(duplicateResult.status).toBe('DUPLICATE_SKIPPED');
    expect(sendAttempts).toBe(2);
  });

  it('degrades notification delivery cleanly under notification_provider_degraded fault and recovers without duplicates', async () => {
    const prevEnv = process.env.DEPLOY_ENVIRONMENT;
    const prevEnabled = process.env.FAULT_INJECTION_ENABLED;

    try {
      process.env.DEPLOY_ENVIRONMENT = 'local';
      process.env.FAULT_INJECTION_ENABLED = 'true';
      faultRuntime.resetForTests();

      const ticket = await prisma.ticket.create({
        data: {
          tenantId: acmeTenantId,
          ticketNumber: `ACM-FLT-${randomUUID().slice(0, 6)}`,
          customerId: acmeCustomerId,
          subject: 'Fault injection degraded email test',
          description: 'Verifies controlled failure retry and idempotent recovery.',
          status: 'OPEN',
          priority: 'HIGH',
          assigneeUserId: acmeAgent1Id,
        },
      });

      const runId = randomUUID();
      await faultRuntime.activateFault({
        runId,
        experimentKey: 'notification_provider_degraded',
        environment: 'local',
        targetComponent: 'mock-email-provider',
        parameters: { failureRatePercent: 100 },
        startedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
      });

      const payload: NotificationJobPayload = {
        jobType: 'ticket.created',
        idempotencyKey: `notif:fault-degraded:${ticket.id}:${acmeAgent1Id}`,
        tenantId: acmeTenantId,
        recipientUserId: acmeAgent1Id,
        ticketId: ticket.id,
        ticketNumber: ticket.ticketNumber,
        subject: `Fault Drill ${ticket.ticketNumber}`,
        message: 'Testing notification degradation under Phase 6.',
        correlationId: 'phase6-bullmq-degraded',
        sendEmail: true,
      };

      await expect(
        processNotificationJob({
          prisma,
          data: payload,
          attemptsMade: 0,
          maxAttempts: 3,
        }),
      ).rejects.toThrow('Simulated notification provider outage');

      // Stop/deactivate fault -> retry succeeds cleanly with single notification record
      await faultRuntime.deactivateFaultByRunId(runId);

      const recovered = await processNotificationJob({
        prisma,
        data: payload,
        attemptsMade: 1,
        maxAttempts: 3,
      });
      expect(recovered.status).toBe('SENT');

      const record = await prisma.notification.findUniqueOrThrow({
        where: { id: recovered.notificationId },
        include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
      });
      expect(record.status).toBe('SENT');
      expect(record.attempts.map((a) => a.status)).toEqual(['FAILED', 'SUCCESS']);
    } finally {
      faultRuntime.resetForTests();
      process.env.DEPLOY_ENVIRONMENT = prevEnv;
      process.env.FAULT_INJECTION_ENABLED = prevEnabled;
    }
  });
});
