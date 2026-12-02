import { Redis } from 'ioredis';
import {
  initTracing,
  shutdownTracing,
  startWorkerMetricsServer,
} from '@opspulse/telemetry';
import { getOutboxConfig } from './env.js';
import { relayLogger } from './logger.js';
import { prisma } from './prisma.js';
import { createBrokerOutboxDestinations } from './publishers.js';
import { processOutboxBatch } from './relay-processor.js';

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
  const config = getOutboxConfig();
  initTracing({
    serviceName: 'opspulse-worker-outbox-relay',
    environment: config.DEPLOY_ENVIRONMENT,
    otelEnabled: config.OTEL_ENABLED,
    otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const metricsServer = startWorkerMetricsServer({
    port: config.WORKER_METRICS_PORT ?? 9402,
    serviceName: 'opspulse-worker-outbox-relay',
  });
  const destinations = createBrokerOutboxDestinations();
  const redisConn = parseRedisConnection(config.REDIS_URL);
  const heartbeatRedis = new Redis({
    ...redisConn,
    maxRetriesPerRequest: 2,
  });
  heartbeatRedis.on('error', () => undefined);

  const publishHeartbeat = async () => {
    try {
      await heartbeatRedis.set(
        'opspulse:worker:outbox-relay:heartbeat',
        JSON.stringify({
          timestamp: new Date().toISOString(),
          destinations: ['rabbitmq', 'kafka'],
        }),
        'EX',
        30,
      );
    } catch {
      // Best-effort heartbeat
    }
  };

  await publishHeartbeat();
  const heartbeatTimer = setInterval(() => void publishHeartbeat(), 10_000);

  let running = true;
  let polling = false;

  const pollOnce = async () => {
    if (!running || polling) return;
    polling = true;
    try {
      const res = await processOutboxBatch({
        prisma,
        destinations,
        batchSize: config.OUTBOX_BATCH_SIZE,
        maxRetries: config.OUTBOX_MAX_RETRIES,
        telemetryRedis: heartbeatRedis,
      });
      if (res.polled > 0) {
        relayLogger.info(res, 'Processed outbox batch');
      }
    } catch (err) {
      relayLogger.error({ err }, 'Outbox relay poll cycle failed');
    } finally {
      polling = false;
    }
  };

  await pollOnce();
  const pollTimer = setInterval(() => void pollOnce(), config.OUTBOX_POLL_INTERVAL_MS);

  relayLogger.info(
    { pollIntervalMs: config.OUTBOX_POLL_INTERVAL_MS, maxRetries: config.OUTBOX_MAX_RETRIES },
    'OpsPulse Outbox Relay worker started',
  );

  const shutdown = async (signal: string) => {
    if (!running) return;
    running = false;
    relayLogger.info({ signal }, 'Shutting down Outbox Relay gracefully...');
    clearInterval(pollTimer);
    clearInterval(heartbeatTimer);

    // Wait briefly if a poll cycle is in-flight
    for (let i = 0; i < 20 && polling; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }

    await destinations.close();
    metricsServer?.close();
    await shutdownTracing();
    await heartbeatRedis.del('opspulse:worker:outbox-relay:heartbeat').catch(() => undefined);
    await heartbeatRedis.quit().catch(() => undefined);
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main();
