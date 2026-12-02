import { Queue, type Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { BULLMQ_QUEUES } from '@opspulse/event-contracts';
import {
  faultRuntime,
  initTracing,
  shutdownTracing,
  startWorkerMetricsServer,
} from '@opspulse/telemetry';
import { getWorkerConfig } from './env.js';
import { workerLogger } from './logger.js';
import { prisma } from './prisma.js';
import { createNotificationsWorker } from './workers/notifications.worker.js';
import { createSlaTimersWorker } from './workers/sla-timers.worker.js';

function parseRedisConnection(redisUrl: string) {
  const parsed = new URL(redisUrl);
  const dbText = parsed.pathname.replace(/^\//, '');
  const db = dbText.length > 0 && /^\d+$/.test(dbText) ? Number(dbText) : 0;
  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db,
    maxRetriesPerRequest: null as null,
  };
}

async function main(): Promise<void> {
  const config = getWorkerConfig();
  initTracing({
    serviceName: 'opspulse-worker-bullmq',
    environment: config.DEPLOY_ENVIRONMENT,
    otelEnabled: config.OTEL_ENABLED,
    otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const metricsServer = startWorkerMetricsServer({
    port: config.WORKER_METRICS_PORT ?? 9401,
    serviceName: 'opspulse-worker-bullmq',
  });
  const connection = parseRedisConnection(config.REDIS_URL);

  const heartbeatRedis = new Redis({
    host: connection.host,
    port: connection.port,
    password: connection.password,
    db: connection.db,
    maxRetriesPerRequest: 2,
  });

  heartbeatRedis.on('error', (err) => {
    workerLogger.warn({ err: err.message }, 'Heartbeat Redis error');
  });

  const publishHeartbeat = async () => {
    try {
      await heartbeatRedis.set(
        'opspulse:worker:bullmq:heartbeat',
        JSON.stringify({
          timestamp: new Date().toISOString(),
          queues: [BULLMQ_QUEUES.NOTIFICATIONS, BULLMQ_QUEUES.SLA_TIMERS],
        }),
        'EX',
        30,
      );
    } catch {
      // Heartbeat is best-effort
    }
  };

  const notificationsWorker: Worker = createNotificationsWorker(connection, heartbeatRedis);
  const slaTimersWorker: Worker = createSlaTimersWorker(connection, heartbeatRedis);
  const notificationsQueue = new Queue(BULLMQ_QUEUES.NOTIFICATIONS, {
    prefix: config.BULLMQ_PREFIX,
    connection,
  });
  const slaTimersQueue = new Queue(BULLMQ_QUEUES.SLA_TIMERS, {
    prefix: config.BULLMQ_PREFIX,
    connection,
  });
  notificationsQueue.on('error', () => undefined);
  slaTimersQueue.on('error', () => undefined);

  let notifPaused = false;
  let slaPaused = false;
  let transitionChain: Promise<void> = Promise.resolve();

  const stopFaultWatcher = faultRuntime.startWatcher({
    redisUrl: config.REDIS_URL,
    onChange: (activeFaults) => {
      const pauseFault = activeFaults.find((f) => f.experimentKey === 'bullmq_worker_paused');
      const queueScope = String(pauseFault?.parameters.queue ?? 'all');
      const pauseNotif = Boolean(pauseFault && (queueScope === 'all' || queueScope === 'notifications'));
      const pauseSla = Boolean(pauseFault && (queueScope === 'all' || queueScope === 'sla-timers'));

      transitionChain = transitionChain
        .then(async () => {
          if (pauseNotif && !notifPaused) {
            workerLogger.warn({ queue: BULLMQ_QUEUES.NOTIFICATIONS }, 'Fault experiment pausing BullMQ notifications worker');
            await notificationsQueue.pause().catch(() => undefined);
            if (!notificationsWorker.isPaused()) {
              void notificationsWorker.pause(true);
            }
            notifPaused = true;
          } else if (!pauseNotif && notifPaused) {
            workerLogger.info({ queue: BULLMQ_QUEUES.NOTIFICATIONS }, 'Fault experiment cleared; resuming BullMQ notifications worker');
            await notificationsQueue.resume().catch(() => undefined);
            if (notificationsWorker.isPaused()) {
              notificationsWorker.resume();
            }
            notifPaused = false;
          }

          if (pauseSla && !slaPaused) {
            workerLogger.warn({ queue: BULLMQ_QUEUES.SLA_TIMERS }, 'Fault experiment pausing BullMQ SLA timers worker');
            await slaTimersQueue.pause().catch(() => undefined);
            if (!slaTimersWorker.isPaused()) {
              void slaTimersWorker.pause(true);
            }
            slaPaused = true;
          } else if (!pauseSla && slaPaused) {
            workerLogger.info({ queue: BULLMQ_QUEUES.SLA_TIMERS }, 'Fault experiment cleared; resuming BullMQ SLA timers worker');
            await slaTimersQueue.resume().catch(() => undefined);
            if (slaTimersWorker.isPaused()) {
              slaTimersWorker.resume();
            }
            slaPaused = false;
          }
        })
        .catch((err) => {
          workerLogger.warn({ err }, 'BullMQ fault pause/resume transition warning');
        });
    },
  });

  await publishHeartbeat();
  const heartbeatInterval = setInterval(() => void publishHeartbeat(), 10_000);

  workerLogger.info(
    {
      queues: [BULLMQ_QUEUES.NOTIFICATIONS, BULLMQ_QUEUES.SLA_TIMERS],
      concurrency: config.BULLMQ_WORKER_CONCURRENCY,
    },
    'OpsPulse BullMQ worker process started',
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    workerLogger.info({ signal }, 'Shutting down BullMQ workers gracefully...');
    clearInterval(heartbeatInterval);
    await stopFaultWatcher();
    await transitionChain.catch(() => undefined);

    await Promise.all([
      notificationsWorker.close(),
      slaTimersWorker.close(),
      notificationsQueue.close().catch(() => undefined),
      slaTimersQueue.close().catch(() => undefined),
    ]);
    metricsServer?.close();
    await shutdownTracing();
    await heartbeatRedis.del('opspulse:worker:bullmq:heartbeat').catch(() => undefined);
    await heartbeatRedis.quit().catch(() => undefined);
    await prisma.$disconnect();
    workerLogger.info('BullMQ worker shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main();
