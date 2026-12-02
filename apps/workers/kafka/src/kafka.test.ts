import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kafka } from 'kafkajs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ALL_KAFKA_TOPICS,
  createDomainEventEnvelope,
  KAFKA_TOPICS,
} from '@opspulse/event-contracts';
import { getKafkaWorkerConfig } from './env.js';
import { prisma } from './prisma.js';
import { processKafkaDomainEvent } from './projection-handler.js';
import { ensureKafkaTopicsExist, replayKafkaAnalyticsProjection } from './replay.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 3: Kafka Event Stream Consumer, Idempotency & Replay', () => {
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
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('deduplicates duplicate Kafka events cleanly via inbox_processed_messages', async () => {
    const envelope = createDomainEventEnvelope({
      eventType: 'ticket.created',
      tenantId: acmeTenantId,
      aggregateType: 'ticket',
      aggregateId: randomUUID(),
      correlationId: 'kafka-dedup-test',
      actor: { type: 'user', id: null },
      data: { priority: 'MEDIUM' },
    });

    const raw = JSON.stringify(envelope);
    const first = await processKafkaDomainEvent({ prisma, rawValue: raw });
    const duplicate = await processKafkaDomainEvent({ prisma, rawValue: raw });

    expect(first).toBe('PROJECTED');
    expect(duplicate).toBe('DUPLICATE_SKIPPED');
  });

  it('replays retained Kafka events into disposable projection without corrupting canonical business records', async () => {
    const config = getKafkaWorkerConfig();
    await ensureKafkaTopicsExist(config.kafkaBrokerList);

    const kafka = new Kafka({
      clientId: 'opspulse-kafka-test-producer',
      brokers: config.kafkaBrokerList,
    });
    const producer = kafka.producer();
    await producer.connect();

    const env = createDomainEventEnvelope({
      eventType: 'ticket.resolved',
      tenantId: acmeTenantId,
      aggregateType: 'ticket',
      aggregateId: randomUUID(),
      correlationId: 'kafka-replay-test',
      actor: { type: 'user', id: null },
      data: { resolved: true },
    });

    await producer.send({
      topic: KAFKA_TOPICS.TICKET_EVENTS,
      acks: -1,
      messages: [
        {
          key: env.aggregateId,
          value: JSON.stringify(env),
        },
      ],
    });
    await producer.disconnect();

    const [ticketsBefore, customersBefore] = await Promise.all([
      prisma.ticket.count(),
      prisma.customer.count(),
    ]);

    const replayResult = await replayKafkaAnalyticsProjection({
      prisma,
      brokers: config.kafkaBrokerList,
      topics: ALL_KAFKA_TOPICS,
    });

    expect(replayResult.replayedEvents).toBeGreaterThanOrEqual(1);
    expect(replayResult.projectionRows).toBeGreaterThanOrEqual(1);

    // Canonical business tables must remain completely untouched by disposable replay
    const [ticketsAfter, customersAfter] = await Promise.all([
      prisma.ticket.count(),
      prisma.customer.count(),
    ]);
    expect(ticketsAfter).toBe(ticketsBefore);
    expect(customersAfter).toBe(customersBefore);
  });
});
