import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { Kafka } from 'kafkajs';
import { ALL_KAFKA_TOPICS } from '@opspulse/event-contracts';
import {
  faultRuntime,
  initTracing,
  publishVisualizerEvent,
  shutdownTracing,
  startWorkerMetricsServer,
} from '@opspulse/telemetry';
import { getKafkaWorkerConfig } from './env.js';
import { kafkaLogger } from './logger.js';
import { prisma } from './prisma.js';
import { processKafkaDomainEvent } from './projection-handler.js';
import { ensureKafkaTopicsExist } from './replay.js';

function parseRedisConnection(redisUrl: string) {
  const parsed = new URL(redisUrl);
  const dbText = parsed.pathname.replace(/^\//, '');
  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db: dbText.length > 0 && /^\d+$/.test(dbText) ? Number(dbText) : 0,
  };
}

async function main(): Promise<void> {
  const config = getKafkaWorkerConfig();
  initTracing({
    serviceName: 'opspulse-consumer-kafka',
    environment: config.DEPLOY_ENVIRONMENT,
    otelEnabled: config.OTEL_ENABLED,
    otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const metricsServer = startWorkerMetricsServer({
    port: config.WORKER_METRICS_PORT ?? 9404,
    serviceName: 'opspulse-consumer-kafka',
  });
  const heartbeatRedis = new Redis({
    ...parseRedisConnection(config.REDIS_URL),
    maxRetriesPerRequest: 2,
  });
  heartbeatRedis.on('error', () => undefined);

  await ensureKafkaTopicsExist(config.kafkaBrokerList);

  const kafka = new Kafka({
    clientId: 'opspulse-kafka-consumer',
    brokers: config.kafkaBrokerList,
    connectionTimeout: 4000,
    requestTimeout: 6000,
  });

  const consumer = kafka.consumer({
    groupId: config.KAFKA_CONSUMER_GROUP,
    sessionTimeout: 15000,
    heartbeatInterval: 3000,
  });

  await consumer.connect();
  for (const topic of ALL_KAFKA_TOPICS) {
    await consumer.subscribe({ topic, fromBeginning: true });
  }

  consumer.on('consumer.rebalancing', (ev) => {
    void publishVisualizerEvent(
      {
        traceId: randomBytes(16).toString('hex'),
        correlationId: `rebalance-${ev.payload.groupId}`,
        technology: 'kafka',
        eventType: 'group.rebalancing',
        source: 'kafka-consumer-group',
        destination: 'kafka-consumer-0',
        operationId: `rebalance:${ev.payload.groupId}`,
        status: 'processing',
        label: `Rebalancing ${ev.payload.groupId}`,
        metadata: {
          groupId: ev.payload.groupId,
          memberId: ev.payload.memberId,
        },
      },
      heartbeatRedis,
    );
  });

  consumer.on('consumer.group_join', (ev) => {
    void publishVisualizerEvent(
      {
        traceId: randomBytes(16).toString('hex'),
        correlationId: `join-${ev.payload.groupId}`,
        technology: 'kafka',
        eventType: 'group.rebalanced',
        source: 'kafka-consumer-group',
        destination: 'kafka-consumer-0',
        operationId: `join:${ev.payload.groupId}`,
        status: 'success',
        label: `Joined group (${ev.payload.isLeader ? 'leader' : 'member'})`,
        metadata: {
          groupId: ev.payload.groupId,
          memberId: ev.payload.memberId,
          leaderId: ev.payload.leaderId,
          memberAssignment: ev.payload.memberAssignment,
        },
      },
      heartbeatRedis,
    );
  });

  await consumer.run({
    autoCommit: false,
    eachMessage: async ({ topic, partition, message }) => {
      const rawValue = message.value ? message.value.toString('utf8') : null;
      const rawTpHeader = message.headers?.traceparent;
      const traceparent = Buffer.isBuffer(rawTpHeader)
        ? rawTpHeader.toString('utf8')
        : typeof rawTpHeader === 'string'
          ? rawTpHeader
          : undefined;
      const tpParts = traceparent?.split('-');
      const traceId =
        tpParts?.[1] && /^[0-9a-f]{32}$/i.test(tpParts[1])
          ? tpParts[1].toLowerCase()
          : randomBytes(16).toString('hex');
      const rawCorrHeader = message.headers?.correlationId;
      const correlationId = Buffer.isBuffer(rawCorrHeader)
        ? rawCorrHeader.toString('utf8')
        : typeof rawCorrHeader === 'string'
          ? rawCorrHeader
          : `${topic}:${partition}:${message.offset}`;

      const result = await processKafkaDomainEvent({
        prisma,
        rawValue,
        topic,
        partition,
        offset: message.offset,
        consumerGroup: config.KAFKA_CONSUMER_GROUP,
        traceparent,
        telemetryRedis: heartbeatRedis,
      });

      const nextOffset = (BigInt(message.offset) + 1n).toString();
      await consumer.commitOffsets([
        {
          topic,
          partition,
          offset: nextOffset,
        },
      ]);

      void publishVisualizerEvent(
        {
          traceId,
          correlationId,
          technology: 'kafka',
          eventType: 'offset.committed',
          source: 'kafka-consumer-0',
          destination: `partition:${topic}:${partition}`,
          operationId: `${topic}:${partition}:${message.offset}`,
          status: 'success',
          label: `Commit P${partition} offset -> ${nextOffset}`,
          metadata: {
            topic,
            partition,
            processedOffset: message.offset,
            committedOffset: nextOffset,
            consumerGroup: config.KAFKA_CONSUMER_GROUP,
          },
        },
        heartbeatRedis,
      );

      kafkaLogger.info(
        { topic, partition, offset: message.offset, result },
        'Processed Kafka domain event',
      );
    },
  });

  let shuttingDown = false;
  let pausedByFault = false;
  const stopFaultWatcher = faultRuntime.startWatcher({
    redisUrl: config.REDIS_URL,
    onChange: (activeFaults) => {
      if (shuttingDown) return;
      const shouldPause = activeFaults.some(
        (f) => f.experimentKey === 'kafka_consumer_paused',
      );
      try {
        if (shouldPause && !pausedByFault) {
          kafkaLogger.warn('Fault experiment pausing Kafka analytics consumer partitions');
          consumer.pause(ALL_KAFKA_TOPICS.map((topic) => ({ topic })));
          pausedByFault = true;
        } else if (!shouldPause && pausedByFault) {
          kafkaLogger.info('Fault experiment cleared; resuming Kafka analytics consumer partitions');
          consumer.resume(ALL_KAFKA_TOPICS.map((topic) => ({ topic })));
          pausedByFault = false;
        }
      } catch (err) {
        kafkaLogger.warn({ err }, 'Kafka consumer pause/resume warning during fault transition');
      }
    },
  });

  const publishHeartbeat = async () => {
    try {
      await heartbeatRedis.set(
        'opspulse:worker:kafka:heartbeat',
        JSON.stringify({
          timestamp: new Date().toISOString(),
          groupId: config.KAFKA_CONSUMER_GROUP,
          topics: ALL_KAFKA_TOPICS,
          paused: pausedByFault,
        }),
        'EX',
        30,
      );
    } catch {
      // Best-effort heartbeat
    }
  };

  await publishHeartbeat();
  const hbTimer = setInterval(() => void publishHeartbeat(), 10_000);

  kafkaLogger.info(
    { groupId: config.KAFKA_CONSUMER_GROUP, topics: ALL_KAFKA_TOPICS },
    'OpsPulse Kafka analytics consumer started',
  );

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    kafkaLogger.info({ signal }, 'Shutting down Kafka consumer gracefully...');
    clearInterval(hbTimer);
    await stopFaultWatcher();

    await consumer.disconnect().catch(() => undefined);
    metricsServer?.close();
    await shutdownTracing();
    await heartbeatRedis.del('opspulse:worker:kafka:heartbeat').catch(() => undefined);
    await heartbeatRedis.quit().catch(() => undefined);
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main();
