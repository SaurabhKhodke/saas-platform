import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import amqplib from 'amqplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDomainEventEnvelope,
  RABBITMQ_TOPOLOGY,
} from '@opspulse/event-contracts';
import { faultRuntime } from '@opspulse/telemetry';
import { getRabbitMqWorkerConfig } from './env.js';
import { handleRabbitMqMessage } from './handlers.js';
import { prisma } from './prisma.js';
import { ensureRabbitMqTopology } from './topology.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 3: RabbitMQ Consumers, Retries, Idempotency & DLQ', () => {
  let acmeTenantId = '';
  let acmeCustomerId = '';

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
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('routes high-priority ticket, triggers workflows idempotently, and ignores duplicate delivery', async () => {
    const config = getRabbitMqWorkerConfig();
    const conn = await amqplib.connect(config.RABBITMQ_URL, { timeout: 5000 });
    const ch = await conn.createChannel();
    await ensureRabbitMqTopology(ch);

    // Purge test queues cleanly
    await ch.purgeQueue(RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT);
    await ch.purgeQueue(RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER);

    const ticket = await prisma.ticket.create({
      data: {
        tenantId: acmeTenantId,
        ticketNumber: `ACM-RMQ-${randomUUID().slice(0, 6)}`,
        customerId: acmeCustomerId,
        subject: 'RabbitMQ auto-routing test ticket',
        description: 'Should be assigned to Technical Support by RabbitMQ consumer.',
        status: 'OPEN',
        priority: 'HIGH',
        teamId: null,
      },
    });

    const envelope = createDomainEventEnvelope({
      eventType: 'ticket.created',
      tenantId: acmeTenantId,
      aggregateType: 'ticket',
      aggregateId: ticket.id,
      correlationId: 'rmq-test-corr',
      actor: { type: 'user', id: null },
      data: { ticketId: ticket.id, priority: 'HIGH' },
    });

    // Publish twice (simulating duplicate delivery) to ticket.assignment
    const payloadBuf = Buffer.from(JSON.stringify(envelope), 'utf8');
    ch.sendToQueue(RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT, payloadBuf, {
      persistent: true,
    });
    ch.sendToQueue(RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT, payloadBuf, {
      persistent: true,
    });

    // Wait briefly for broker delivery and pull via ch.get
    await new Promise((r) => setTimeout(r, 150));
    const msg1 = await ch.get(RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT, { noAck: false });
    const msg2 = await ch.get(RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT, { noAck: false });
    expect(msg1).not.toBe(false);
    expect(msg2).not.toBe(false);

    if (msg1 !== false && msg2 !== false) {
      const r1 = await handleRabbitMqMessage({
        prisma,
        channel: ch,
        queueName: RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT,
        message: msg1,
      });
      const r2 = await handleRabbitMqMessage({
        prisma,
        channel: ch,
        queueName: RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT,
        message: msg2,
      });
      expect(r1).toBe('ACKED');
      expect(r2).toBe('DUPLICATE');
    }

    const updatedTicket = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
      include: { team: true },
    });
    expect(updatedTicket.team?.name).toContain('Technical');

    const autoRouteEvents = await prisma.ticketEvent.count({
      where: { ticketId: ticket.id, eventType: 'ticket.auto_routed' },
    });
    expect(autoRouteEvents).toBe(1);

    await ch.close();
    await conn.close();
  });

  it('retries transient failure and dead-letters poison messages to *.dlq', async () => {
    const config = getRabbitMqWorkerConfig();
    const conn = await amqplib.connect(config.RABBITMQ_URL, { timeout: 5000 });
    const ch = await conn.createChannel();
    await ensureRabbitMqTopology(ch);

    await ch.purgeQueue(RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT);
    await ch.purgeQueue(RABBITMQ_TOPOLOGY.DLQS.TICKET_AUDIT);

    // 1. Transient failure retry test
    const envelope = createDomainEventEnvelope({
      eventType: 'ticket.resolved',
      tenantId: acmeTenantId,
      aggregateType: 'ticket',
      aggregateId: randomUUID(),
      correlationId: 'rmq-retry-test',
      actor: { type: 'user', id: null },
      data: { resolved: true },
    });

    ch.sendToQueue(
      RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
      Buffer.from(JSON.stringify(envelope), 'utf8'),
      { persistent: true },
    );

    await new Promise((r) => setTimeout(r, 100));
    const msgAttempt1 = await ch.get(RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT, { noAck: false });
    expect(msgAttempt1).not.toBe(false);

    let failCount = 0;
    if (msgAttempt1 !== false) {
      const outcome1 = await handleRabbitMqMessage({
        prisma,
        channel: ch,
        queueName: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
        message: msgAttempt1,
        maxRetries: 2,
        overrideProcessor: async () => {
          failCount += 1;
          throw new Error('Transient DB connection blip');
        },
      });
      expect(outcome1).toBe('RETRIED');
      expect(failCount).toBe(1);
    }

    await new Promise((r) => setTimeout(r, 100));
    const msgAttempt2 = await ch.get(RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT, { noAck: false });
    expect(msgAttempt2).not.toBe(false);
    if (msgAttempt2 !== false) {
      const outcome2 = await handleRabbitMqMessage({
        prisma,
        channel: ch,
        queueName: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
        message: msgAttempt2,
        maxRetries: 2,
      });
      expect(outcome2).toBe('ACKED');
    }

    // 2. Poison message dead-letter routing test
    ch.sendToQueue(
      RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
      Buffer.from('{invalid-poison-json', 'utf8'),
      { persistent: true },
    );

    await new Promise((r) => setTimeout(r, 100));
    const poisonMsg = await ch.get(RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT, { noAck: false });
    expect(poisonMsg).not.toBe(false);
    if (poisonMsg !== false) {
      const dlqOutcome = await handleRabbitMqMessage({
        prisma,
        channel: ch,
        queueName: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
        message: poisonMsg,
      });
      expect(dlqOutcome).toBe('DEAD_LETTERED');
    }

    await new Promise((r) => setTimeout(r, 150));
    const dlqMsg = await ch.get(RABBITMQ_TOPOLOGY.DLQS.TICKET_AUDIT, { noAck: true });
    expect(dlqMsg).not.toBe(false);
    if (dlqMsg !== false) {
      expect(dlqMsg.content.toString('utf8')).toBe('{invalid-poison-json');
    }

    await ch.close();
    await conn.close();
  });

  it('injects controlled partial_message_failure retries and recovers idempotently once retry attempts pass threshold', async () => {
    const prevEnv = process.env.DEPLOY_ENVIRONMENT;
    const prevEnabled = process.env.FAULT_INJECTION_ENABLED;

    const config = getRabbitMqWorkerConfig();
    const conn = await amqplib.connect(config.RABBITMQ_URL, { timeout: 5000 });
    const ch = await conn.createChannel();
    await ensureRabbitMqTopology(ch);
    await ch.purgeQueue(RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT);

    try {
      process.env.DEPLOY_ENVIRONMENT = 'local';
      process.env.FAULT_INJECTION_ENABLED = 'true';
      faultRuntime.resetForTests();

      const runId = randomUUID();
      await faultRuntime.activateFault({
        runId,
        experimentKey: 'partial_message_failure',
        environment: 'local',
        targetComponent: 'consumer-rabbitmq',
        parameters: { targetQueue: 'ticket.audit', failAttemptsBeforeSuccess: 1 },
        startedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
      });

      const aggregateId = randomUUID();
      const envelope = createDomainEventEnvelope({
        eventType: 'ticket.created',
        tenantId: acmeTenantId,
        aggregateType: 'ticket',
        aggregateId,
        correlationId: 'phase6-rmq-partial',
        actor: { type: 'user', id: null },
        data: { created: true },
      });

      ch.sendToQueue(
        RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
        Buffer.from(JSON.stringify(envelope), 'utf8'),
        { persistent: true },
      );

      await new Promise((r) => setTimeout(r, 120));
      const msg1 = await ch.get(RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT, { noAck: false });
      expect(msg1).not.toBe(false);
      if (msg1 !== false) {
        const res1 = await handleRabbitMqMessage({
          prisma,
          channel: ch,
          queueName: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
          message: msg1,
          maxRetries: 2,
        });
        expect(res1).toBe('RETRIED');
      }

      await new Promise((r) => setTimeout(r, 120));
      const msg2 = await ch.get(RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT, { noAck: false });
      expect(msg2).not.toBe(false);
      if (msg2 !== false) {
        const res2 = await handleRabbitMqMessage({
          prisma,
          channel: ch,
          queueName: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
          message: msg2,
          maxRetries: 2,
        });
        expect(res2).toBe('ACKED');
      }

      const auditCount = await prisma.auditLog.count({
        where: { resourceId: aggregateId, action: 'rabbitmq.observed.ticket.created' },
      });
      expect(auditCount).toBe(1);
    } finally {
      faultRuntime.resetForTests();
      process.env.DEPLOY_ENVIRONMENT = prevEnv;
      process.env.FAULT_INJECTION_ENABLED = prevEnabled;
      await ch.close();
      await conn.close();
    }
  });
});
