import { Kafka, logLevel } from 'kafkajs';
import {
  ALL_KAFKA_TOPICS,
  domainEventEnvelopeSchema,
} from '@opspulse/event-contracts';
import { getConfig } from '../../config/env.js';
import { prisma } from '../database/prisma.js';

function createAdminKafkaClient(clientId: string) {
  const config = getConfig();
  return new Kafka({
    clientId,
    brokers: config.kafkaBrokerList,
    connectionTimeout: 1800,
    requestTimeout: 2500,
    logLevel: logLevel.NOTHING,
    retry: {
      retries: 1,
      initialRetryTime: 100,
    },
  });
}

export async function checkKafkaHealth(): Promise<{
  ok: boolean;
  latencyMs: number;
  brokersCount?: number;
}> {
  const startedAt = performance.now();
  const kafka = createAdminKafkaClient('opspulse-api-health');
  const admin = kafka.admin();
  try {
    await admin.connect();
    const cluster = await admin.describeCluster();
    return {
      ok: true,
      latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
      brokersCount: cluster.brokers.length,
    };
  } catch {
    return {
      ok: false,
      latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  } finally {
    await admin.disconnect().catch(() => undefined);
  }
}

export async function getKafkaStreamStats(): Promise<{
  status: 'available' | 'unavailable';
  consumerGroup: string;
  topics: Array<{
    name: string;
    partitions: number;
    totalMessages: number;
    committedMessages: number;
    consumerLag: number;
  }>;
}> {
  const config = getConfig();
  const kafka = createAdminKafkaClient('opspulse-api-inspector');
  const admin = kafka.admin();

  try {
    await admin.connect();
    const existingTopics = await admin.listTopics();
    const groupOffsets = await admin
      .fetchOffsets({
        groupId: config.KAFKA_CONSUMER_GROUP,
        topics: [...ALL_KAFKA_TOPICS].filter((t) => existingTopics.includes(t)),
      })
      .catch(() => []);

    const committedMap = new Map<string, Map<number, number>>();
    for (const topicOffset of groupOffsets) {
      const partMap = new Map<number, number>();
      for (const p of topicOffset.partitions) {
        const committed = Number(p.offset);
        partMap.set(p.partition, Number.isFinite(committed) && committed >= 0 ? committed : 0);
      }
      committedMap.set(topicOffset.topic, partMap);
    }

    const topicStats = [];
    for (const topic of ALL_KAFKA_TOPICS) {
      if (!existingTopics.includes(topic)) {
        topicStats.push({
          name: topic,
          partitions: 0,
          totalMessages: 0,
          committedMessages: 0,
          consumerLag: 0,
        });
        continue;
      }

      const offsets = await admin.fetchTopicOffsets(topic);
      const partCommitted = committedMap.get(topic);
      let totalMessages = 0;
      let committedMessages = 0;
      let lag = 0;

      for (const p of offsets) {
        const high = Number(p.high);
        const low = Number(p.low);
        const committed = partCommitted?.get(p.partition) ?? low;
        const effectiveCommitted = Math.max(low, Math.min(committed, high));
        totalMessages += Math.max(0, high - low);
        committedMessages += Math.max(0, effectiveCommitted - low);
        lag += Math.max(0, high - effectiveCommitted);
      }

      topicStats.push({
        name: topic,
        partitions: offsets.length,
        totalMessages,
        committedMessages,
        consumerLag: lag,
      });
    }

    return {
      status: 'available',
      consumerGroup: config.KAFKA_CONSUMER_GROUP,
      topics: topicStats,
    };
  } catch {
    return {
      status: 'unavailable',
      consumerGroup: config.KAFKA_CONSUMER_GROUP,
      topics: [],
    };
  } finally {
    await admin.disconnect().catch(() => undefined);
  }
}

export async function getKafkaVisualizerTopology(): Promise<{
  status: 'available' | 'unavailable';
  consumerGroup: string;
  groupState: string;
  members: Array<{
    memberId: string;
    clientId: string;
    clientHost: string;
    assignedPartitions: Array<{ topic: string; partitions: number[] }>;
  }>;
  topics: Array<{
    name: string;
    partitions: Array<{
      partition: number;
      low: string;
      high: string;
      committedOffset: string;
      lag: number;
      leader: number;
      replicas: number[];
      isr: number[];
    }>;
  }>;
}> {
  const config = getConfig();
  const kafka = createAdminKafkaClient('opspulse-api-visualizer-inspector');
  const admin = kafka.admin();

  try {
    await admin.connect();
    const existingTopics = await admin.listTopics();
    const presentTopics = [...ALL_KAFKA_TOPICS].filter((t) => existingTopics.includes(t));

    const [metadata, groupOffsets, groupDescriptions] = await Promise.all([
      presentTopics.length > 0 ? admin.fetchTopicMetadata({ topics: presentTopics }) : { topics: [] },
      presentTopics.length > 0
        ? admin.fetchOffsets({ groupId: config.KAFKA_CONSUMER_GROUP, topics: presentTopics }).catch(() => [])
        : [],
      admin.describeGroups([config.KAFKA_CONSUMER_GROUP]).catch(() => ({ groups: [] })),
    ]);

    const committedMap = new Map<string, Map<number, string>>();
    for (const t of groupOffsets) {
      const m = new Map<number, string>();
      for (const p of t.partitions) {
        m.set(p.partition, p.offset);
      }
      committedMap.set(t.topic, m);
    }

    const topicResults = await Promise.all(
      presentTopics.map(async (topicName) => {
        const offsets = await admin.fetchTopicOffsets(topicName);
        const topicMeta = metadata.topics.find((t) => t.name === topicName);
        const partCommitted = committedMap.get(topicName);
        return {
          name: topicName,
          partitions: offsets
            .sort((a, b) => a.partition - b.partition)
            .map((p) => {
              const high = Number(p.high);
              const low = Number(p.low);
              const rawCommitted = partCommitted?.get(p.partition);
              const committedNum =
                rawCommitted !== undefined && Number(rawCommitted) >= 0 ? Number(rawCommitted) : low;
              const effectiveCommitted = Math.max(low, Math.min(committedNum, high));
              const partMeta = topicMeta?.partitions.find((pm) => pm.partitionId === p.partition);
              return {
                partition: p.partition,
                low: p.low,
                high: p.high,
                committedOffset: String(effectiveCommitted),
                lag: Math.max(0, high - effectiveCommitted),
                leader: partMeta?.leader ?? 0,
                replicas: partMeta?.replicas ?? [0],
                isr: partMeta?.isr ?? [0],
              };
            }),
        };
      }),
    );

    const groupInfo = groupDescriptions.groups[0];
    const members = (groupInfo?.members ?? []).map((m) => ({
      memberId: m.memberId,
      clientId: m.clientId,
      clientHost: m.clientHost,
      assignedPartitions: [] as Array<{ topic: string; partitions: number[] }>,
    }));

    return {
      status: 'available',
      consumerGroup: config.KAFKA_CONSUMER_GROUP,
      groupState: groupInfo?.state ?? 'Unknown',
      members,
      topics: topicResults,
    };
  } catch {
    return {
      status: 'unavailable',
      consumerGroup: config.KAFKA_CONSUMER_GROUP,
      groupState: 'Unavailable',
      members: [],
      topics: [],
    };
  } finally {
    await admin.disconnect().catch(() => undefined);
  }
}

export async function replayKafkaProjectionReadModel(): Promise<{
  replayedEvents: number;
  projectionRows: number;
}> {
  const consumerName = 'kafka:analytics-projection';
  const kafka = createAdminKafkaClient(`opspulse-api-replay-${Date.now()}`);
  const admin = kafka.admin();

  await prisma.$transaction([
    prisma.analyticsEventProjection.deleteMany({}),
    prisma.inboxProcessedMessage.deleteMany({
      where: { consumerName },
    }),
  ]);

  await admin.connect();
  const targetPartitions = new Map<string, Map<number, bigint>>();
  let expectedCount = 0;

  try {
    const existing = await admin.listTopics();
    for (const topic of ALL_KAFKA_TOPICS) {
      if (!existing.includes(topic)) continue;
      const offsets = await admin.fetchTopicOffsets(topic);
      const partMap = new Map<number, bigint>();
      for (const p of offsets) {
        const high = BigInt(p.high);
        const low = BigInt(p.low);
        if (high > low) {
          partMap.set(p.partition, high - 1n);
          expectedCount += Number(high - low);
        }
      }
      if (partMap.size > 0) {
        targetPartitions.set(topic, partMap);
      }
    }
  } finally {
    await admin.disconnect().catch(() => undefined);
  }

  if (expectedCount === 0) {
    return { replayedEvents: 0, projectionRows: 0 };
  }

  const consumer = kafka.consumer({
    groupId: `opspulse-api-replay-${Date.now()}`,
    maxWaitTimeInMs: 400,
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
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      };
      const timer = setTimeout(() => finish(), 10_000);

      void consumer
        .run({
          eachMessage: async ({ topic, partition, message }) => {
            if (message.value) {
              try {
                const raw = JSON.parse(message.value.toString('utf8')) as unknown;
                const envelope = domainEventEnvelopeSchema.parse(raw);

                await prisma.$transaction(async (tx) => {
                  const exists = await tx.inboxProcessedMessage.findUnique({
                    where: {
                      consumerName_messageId: {
                        consumerName,
                        messageId: envelope.eventId,
                      },
                    },
                  });
                  if (exists) return;

                  await tx.analyticsEventProjection.upsert({
                    where: {
                      tenantId_aggregateType_eventType: {
                        tenantId: envelope.tenantId,
                        aggregateType: envelope.aggregateType,
                        eventType: envelope.eventType,
                      },
                    },
                    update: {
                      eventCount: { increment: 1 },
                      lastEventId: envelope.eventId,
                      lastOccurredAt: new Date(envelope.occurredAt),
                    },
                    create: {
                      tenantId: envelope.tenantId,
                      aggregateType: envelope.aggregateType,
                      eventType: envelope.eventType,
                      eventCount: 1,
                      lastEventId: envelope.eventId,
                      lastOccurredAt: new Date(envelope.occurredAt),
                    },
                  });

                  await tx.inboxProcessedMessage.create({
                    data: {
                      consumerName,
                      messageId: envelope.eventId,
                      eventId: envelope.eventId,
                      tenantId: envelope.tenantId,
                    },
                  });
                  replayedEvents += 1;
                });
              } catch {
                // Skip invalid messages cleanly during replay
              }
            }

            const topicMap = targetPartitions.get(topic);
            const targetOffset = topicMap?.get(partition);
            if (targetOffset !== undefined && BigInt(message.offset) >= targetOffset) {
              topicMap!.delete(partition);
              if (topicMap!.size === 0) targetPartitions.delete(topic);
              if (targetPartitions.size === 0) finish();
            }
          },
        })
        .catch((err) => finish(err instanceof Error ? err : new Error('Replay error')));
    });
  } finally {
    await consumer.disconnect().catch(() => undefined);
  }

  const projectionRows = await prisma.analyticsEventProjection.count();
  return { replayedEvents, projectionRows };
}
