import type { PrismaClient } from '@prisma/client';
import { Kafka } from 'kafkajs';
import { ALL_KAFKA_TOPICS } from '@opspulse/event-contracts';
import {
  KAFKA_ANALYTICS_CONSUMER_NAME,
  processKafkaDomainEvent,
} from './projection-handler.js';

export async function ensureKafkaTopicsExist(brokers: string[]): Promise<void> {
  const kafka = new Kafka({
    clientId: 'opspulse-kafka-admin',
    brokers,
    connectionTimeout: 3000,
    requestTimeout: 5000,
  });
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = await admin.listTopics();
    const missing = ALL_KAFKA_TOPICS.filter((topic) => !existing.includes(topic));
    if (missing.length > 0) {
      await admin.createTopics({
        waitForLeaders: true,
        topics: missing.map((topic) => ({
          topic,
          numPartitions: 3,
          replicationFactor: 1,
        })),
      });
    }
  } finally {
    await admin.disconnect().catch(() => undefined);
  }
}

/**
 * Rebuilds the disposable analytics_event_projections read model from retained
 * Kafka events without modifying or corrupting canonical business tables.
 */
export async function replayKafkaAnalyticsProjection(params: {
  prisma: PrismaClient;
  brokers: string[];
  topics?: readonly string[];
}): Promise<{ replayedEvents: number; projectionRows: number }> {
  const topics = [...(params.topics ?? ALL_KAFKA_TOPICS)];
  const kafka = new Kafka({
    clientId: `opspulse-kafka-replay-${Date.now()}`,
    brokers: params.brokers,
    connectionTimeout: 4000,
    requestTimeout: 6000,
  });

  // Reset only the disposable projection + its inbox records
  await params.prisma.$transaction([
    params.prisma.analyticsEventProjection.deleteMany({}),
    params.prisma.inboxProcessedMessage.deleteMany({
      where: { consumerName: KAFKA_ANALYTICS_CONSUMER_NAME },
    }),
  ]);

  const admin = kafka.admin();
  await admin.connect();
  const targetPartitions = new Map<string, Map<number, bigint>>();
  let totalExpectedMessages = 0;

  try {
    const existingTopics = await admin.listTopics();
    for (const topic of topics) {
      if (!existingTopics.includes(topic)) continue;
      const offsets = await admin.fetchTopicOffsets(topic);
      const partMap = new Map<number, bigint>();
      for (const p of offsets) {
        const high = BigInt(p.high);
        const low = BigInt(p.low);
        if (high > low) {
          partMap.set(p.partition, high - 1n);
          totalExpectedMessages += Number(high - low);
        }
      }
      if (partMap.size > 0) {
        targetPartitions.set(topic, partMap);
      }
    }
  } finally {
    await admin.disconnect().catch(() => undefined);
  }

  if (totalExpectedMessages === 0) {
    return { replayedEvents: 0, projectionRows: 0 };
  }

  const consumer = kafka.consumer({
    groupId: `opspulse-analytics-replay-${Date.now()}`,
    maxWaitTimeInMs: 500,
  });

  await consumer.connect();
  for (const topic of targetPartitions.keys()) {
    await consumer.subscribe({ topic, fromBeginning: true });
  }

  let replayedEvents = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        if (err) reject(err);
        else resolve();
      };

      const timeoutId = setTimeout(() => finish(), 12_000);

      void consumer
        .run({
          eachMessage: async ({ topic, partition, message }) => {
            const rawValue = message.value ? message.value.toString('utf8') : null;
            const res = await processKafkaDomainEvent({
              prisma: params.prisma,
              rawValue,
            });
            if (res === 'PROJECTED') {
              replayedEvents += 1;
            }

            const topicMap = targetPartitions.get(topic);
            const targetOffset = topicMap?.get(partition);
            if (targetOffset !== undefined && BigInt(message.offset) >= targetOffset) {
              topicMap!.delete(partition);
              if (topicMap!.size === 0) {
                targetPartitions.delete(topic);
              }
              if (targetPartitions.size === 0) {
                finish();
              }
            }
          },
        })
        .catch((err) => finish(err instanceof Error ? err : new Error('Replay failed')));
    });
  } finally {
    await consumer.disconnect().catch(() => undefined);
  }

  const projectionRows = await params.prisma.analyticsEventProjection.count();
  return { replayedEvents, projectionRows };
}
