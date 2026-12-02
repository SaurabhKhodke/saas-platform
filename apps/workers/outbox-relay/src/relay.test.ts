import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDomainEventEnvelope } from '@opspulse/event-contracts';
import { prisma } from './prisma.js';
import {
  createBrokerOutboxDestinations,
  type OutboxDestinations,
} from './publishers.js';
import { processOutboxBatch } from './relay-processor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 3: Outbox Relay Worker', () => {
  let acmeTenantId = '';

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
    // Clear pre-existing pending test outbox rows so batch tests are deterministic
    await prisma.outboxEvent.deleteMany({});
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('tracks per-destination publication state across partial broker outage and recovers cleanly', async () => {
    const ticketId = randomUUID();
    const envelope = createDomainEventEnvelope({
      eventType: 'ticket.created',
      tenantId: acmeTenantId,
      aggregateType: 'ticket',
      aggregateId: ticketId,
      correlationId: 'relay-partial-test',
      actor: { type: 'user', id: null },
      data: { ticketId },
    });

    await prisma.outboxEvent.create({
      data: {
        id: envelope.eventId,
        tenantId: acmeTenantId,
        aggregateType: 'ticket',
        aggregateId: ticketId,
        eventType: envelope.eventType,
        eventVersion: 1,
        payload: envelope as unknown as Prisma.InputJsonValue,
        correlationId: 'relay-partial-test',
        status: 'PENDING',
        destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
      },
    });

    let rmqPublishCalls = 0;
    let kafkaShouldFail = true;
    let kafkaPublishCalls = 0;

    const destinations: OutboxDestinations = {
      async publishToRabbitMq() {
        rmqPublishCalls += 1;
      },
      async publishToKafka() {
        kafkaPublishCalls += 1;
        if (kafkaShouldFail) {
          throw new Error('Kafka broker temporarily unreachable');
        }
      },
      async close() {},
    };

    // 1. First poll: RabbitMQ succeeds, Kafka fails
    const firstResult = await processOutboxBatch({
      prisma,
      destinations,
      maxRetries: 5,
    });
    expect(firstResult.partialOrRetried).toBe(1);
    expect(firstResult.published).toBe(0);
    expect(rmqPublishCalls).toBe(1);
    expect(kafkaPublishCalls).toBe(1);

    const midRow = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: envelope.eventId },
    });
    expect(midRow.status).toBe('PENDING');
    expect(midRow.publishedAt).toBeNull();
    expect(midRow.retryCount).toBe(1);
    expect(midRow.destinationStates).toEqual({
      rabbitmq: 'published',
      kafka: 'failed',
    });

    // 2. Recover Kafka & make nextRetryAt immediately eligible
    kafkaShouldFail = false;
    await prisma.outboxEvent.update({
      where: { id: envelope.eventId },
      data: { nextRetryAt: new Date(Date.now() - 1000) },
    });

    const secondResult = await processOutboxBatch({
      prisma,
      destinations,
      maxRetries: 5,
    });
    expect(secondResult.published).toBe(1);
    // Must NOT re-publish to RabbitMQ since it was already confirmed
    expect(rmqPublishCalls).toBe(1);
    expect(kafkaPublishCalls).toBe(2);

    const finalRow = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: envelope.eventId },
    });
    expect(finalRow.status).toBe('PUBLISHED');
    expect(finalRow.publishedAt).not.toBeNull();
    expect(finalRow.destinationStates).toEqual({
      rabbitmq: 'published',
      kafka: 'published',
    });
  });

  it('moves persistently failing outbox rows to FAILED after maxRetries without blocking healthy events', async () => {
    const failingEnv = createDomainEventEnvelope({
      eventType: 'ticket.created',
      tenantId: acmeTenantId,
      aggregateType: 'ticket',
      aggregateId: randomUUID(),
      correlationId: 'relay-poison',
      actor: { type: 'user', id: null },
      data: { fail: true },
    });

    await prisma.outboxEvent.create({
      data: {
        id: failingEnv.eventId,
        tenantId: acmeTenantId,
        aggregateType: 'ticket',
        aggregateId: failingEnv.aggregateId,
        eventType: failingEnv.eventType,
        eventVersion: 1,
        payload: failingEnv as unknown as Prisma.InputJsonValue,
        status: 'PENDING',
        destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
      },
    });

    const alwaysFail: OutboxDestinations = {
      async publishToRabbitMq() {
        throw new Error('Broker down');
      },
      async publishToKafka() {
        throw new Error('Broker down');
      },
      async close() {},
    };

    await processOutboxBatch({ prisma, destinations: alwaysFail, maxRetries: 2 });
    await prisma.outboxEvent.update({
      where: { id: failingEnv.eventId },
      data: { nextRetryAt: new Date(Date.now() - 1000) },
    });
    const res = await processOutboxBatch({
      prisma,
      destinations: alwaysFail,
      maxRetries: 2,
    });

    expect(res.failedPermanently).toBe(1);
    const stored = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: failingEnv.eventId },
    });
    expect(stored.status).toBe('FAILED');
    expect(stored.retryCount).toBe(2);
  });

  it('publishes real outbox event to live RabbitMQ and Kafka brokers', async () => {
    const env = createDomainEventEnvelope({
      eventType: 'customer.created',
      tenantId: acmeTenantId,
      aggregateType: 'customer',
      aggregateId: randomUUID(),
      correlationId: 'relay-live-brokers',
      actor: { type: 'user', id: null },
      data: { test: true },
    });

    await prisma.outboxEvent.create({
      data: {
        id: env.eventId,
        tenantId: acmeTenantId,
        aggregateType: 'customer',
        aggregateId: env.aggregateId,
        eventType: env.eventType,
        eventVersion: 1,
        payload: env as unknown as Prisma.InputJsonValue,
        correlationId: 'relay-live-brokers',
        status: 'PENDING',
        destinationStates: { rabbitmq: 'pending', kafka: 'pending' },
      },
    });

    const liveDestinations = createBrokerOutboxDestinations();
    try {
      const res = await processOutboxBatch({
        prisma,
        destinations: liveDestinations,
      });
      expect(res.published).toBeGreaterThanOrEqual(1);

      const updated = await prisma.outboxEvent.findUniqueOrThrow({
        where: { id: env.eventId },
      });
      expect(updated.status).toBe('PUBLISHED');
      expect(updated.destinationStates).toEqual({
        rabbitmq: 'published',
        kafka: 'published',
      });
    } finally {
      await liveDestinations.close();
    }
  });
});
