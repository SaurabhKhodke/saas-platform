import amqplib from 'amqplib';
import { Redis } from 'ioredis';
import { RABBITMQ_TOPOLOGY } from '@opspulse/event-contracts';
import {
  faultRuntime,
  initTracing,
  shutdownTracing,
  startWorkerMetricsServer,
} from '@opspulse/telemetry';
import { getRabbitMqWorkerConfig } from './env.js';
import { handleRabbitMqMessage, type RabbitMqQueueName } from './handlers.js';
import { rmqLogger } from './logger.js';
import { prisma } from './prisma.js';
import { ensureRabbitMqTopology } from './topology.js';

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
  const config = getRabbitMqWorkerConfig();
  initTracing({
    serviceName: 'opspulse-consumer-rabbitmq',
    environment: config.DEPLOY_ENVIRONMENT,
    otelEnabled: config.OTEL_ENABLED,
    otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const metricsServer = startWorkerMetricsServer({
    port: config.WORKER_METRICS_PORT ?? 9403,
    serviceName: 'opspulse-consumer-rabbitmq',
  });

  const heartbeatRedis = new Redis({
    ...parseRedisConnection(config.REDIS_URL),
    maxRetriesPerRequest: 2,
  });
  heartbeatRedis.on('error', () => undefined);

  const conn = await amqplib.connect(config.RABBITMQ_URL, { timeout: 5000 });
  const channel = await conn.createChannel();
  await channel.prefetch(10);
  await ensureRabbitMqTopology(channel);

  const queues: RabbitMqQueueName[] = [
    RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT,
    RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER,
    RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
    RABBITMQ_TOPOLOGY.QUEUES.NOTIFICATION_DISPATCH,
  ];

  let shuttingDown = false;
  const consumerTags: string[] = [];
  const attachConsumers = async () => {
    for (const queueName of queues) {
      const res = await channel.consume(
        queueName,
        (msg) => {
          if (!msg) return;
          void handleRabbitMqMessage({
            prisma,
            channel,
            queueName,
            message: msg,
            telemetryRedis: heartbeatRedis,
          });
        },
        { noAck: false },
      );
      consumerTags.push(res.consumerTag);
    }
  };

  await attachConsumers();

  let pausedByFault = false;
  let transitionChain: Promise<void> = Promise.resolve();
  const stopFaultWatcher = faultRuntime.startWatcher({
    redisUrl: config.REDIS_URL,
    onChange: (activeFaults) => {
      const shouldPause = activeFaults.some(
        (f) => f.experimentKey === 'rabbitmq_consumer_paused',
      );
      transitionChain = transitionChain
        .then(async () => {
          if (shuttingDown) return;
          if (shouldPause && !pausedByFault) {
            rmqLogger.warn('Fault experiment pausing RabbitMQ operational consumers');
            for (const tag of consumerTags.splice(0, consumerTags.length)) {
              await channel.cancel(tag).catch(() => undefined);
            }
            pausedByFault = true;
          } else if (!shouldPause && pausedByFault) {
            rmqLogger.info('Fault experiment cleared; resuming RabbitMQ operational consumers');
            await attachConsumers();
            pausedByFault = false;
          }
        })
        .catch((err) => {
          rmqLogger.warn({ err }, 'RabbitMQ fault pause/resume transition warning');
        });
    },
  });

  const publishHeartbeat = async () => {
    try {
      await heartbeatRedis.set(
        'opspulse:worker:rabbitmq:heartbeat',
        JSON.stringify({
          timestamp: new Date().toISOString(),
          queues,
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

  rmqLogger.info({ queues }, 'OpsPulse RabbitMQ operational consumers started');

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    rmqLogger.info({ signal }, 'Shutting down RabbitMQ consumers gracefully...');
    clearInterval(hbTimer);
    await stopFaultWatcher();
    await transitionChain.catch(() => undefined);

    for (const tag of consumerTags) {
      await channel.cancel(tag).catch(() => undefined);
    }
    await channel.close().catch(() => undefined);
    await conn.close().catch(() => undefined);
    metricsServer?.close();
    await shutdownTracing();
    await heartbeatRedis.del('opspulse:worker:rabbitmq:heartbeat').catch(() => undefined);
    await heartbeatRedis.quit().catch(() => undefined);
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main();
