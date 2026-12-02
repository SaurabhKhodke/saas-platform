import { Redis } from 'ioredis';
import { REDIS_SIMULATION_KEYS } from '@opspulse/shared-types';
import {
  initTracing,
  shutdownTracing,
  startWorkerMetricsServer,
} from '@opspulse/telemetry';
import { getSimulatorConfig } from './env.js';
import { executeSimulationRun } from './engine.js';
import { simulatorLogger } from './logger.js';
import { disconnectDatabase, prisma } from './prisma.js';

function createRedisClient(redisUrl: string): Redis {
  const parsed = new URL(redisUrl);
  const dbText = parsed.pathname.replace(/^\//, '');
  const db = dbText.length > 0 && /^\d+$/.test(dbText) ? Number(dbText) : 0;

  return new Redis({
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db,
    maxRetriesPerRequest: 2,
    retryStrategy: (times: number) => Math.min(times * 500, 5000),
  });
}

async function main(): Promise<void> {
  const config = getSimulatorConfig();
  initTracing({
    serviceName: 'opspulse-simulator',
    environment: config.DEPLOY_ENVIRONMENT,
    otelEnabled: config.OTEL_ENABLED,
    otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const metricsServer = startWorkerMetricsServer({
    port: config.WORKER_METRICS_PORT ?? 9405,
    serviceName: 'opspulse-simulator',
  });
  const redis = createRedisClient(config.REDIS_URL);
  const subRedis = createRedisClient(config.REDIS_URL);

  redis.on('error', (err) => {
    simulatorLogger.warn({ err: err.message }, 'Simulator command Redis error');
  });
  subRedis.on('error', (err) => {
    simulatorLogger.warn({ err: err.message }, 'Simulator pubsub Redis error');
  });

  const publishHeartbeat = async () => {
    try {
      await redis.set(
        REDIS_SIMULATION_KEYS.HEARTBEAT,
        JSON.stringify({
          timestamp: new Date().toISOString(),
          queues: ['simulation-control', 'traffic-engine'],
          environment: config.DEPLOY_ENVIRONMENT,
          enabled: config.SIMULATION_ENABLED,
        }),
        'EX',
        30,
      );
    } catch {
      // Heartbeat is best-effort
    }
  };

  let shuttingDown = false;
  let activeRunId: string | null = null;
  let activeAbortController: AbortController | null = null;
  let drainingQueue = false;

  const pickNextRunId = async (): Promise<string | null> => {
    try {
      const queuedMsg = await redis.rpop(REDIS_SIMULATION_KEYS.COMMANDS_QUEUE);
      if (queuedMsg) {
        const parsed = JSON.parse(queuedMsg) as { type?: string; runId?: string };
        if (parsed.type === 'START' && parsed.runId) {
          return parsed.runId;
        }
      }
    } catch {
      // Fallback to PostgreSQL scan below
    }

    const dbQueued = await prisma.simulationRun.findFirst({
      where: { status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return dbQueued?.id ?? null;
  };

  const processAvailableRuns = async (): Promise<void> => {
    if (shuttingDown || drainingQueue) {
      return;
    }
    drainingQueue = true;

    try {
      while (!shuttingDown) {
        const nextRunId = await pickNextRunId();
        if (!nextRunId) {
          break;
        }

        const abortController = new AbortController();
        activeRunId = nextRunId;
        activeAbortController = abortController;

        try {
          await executeSimulationRun({
            runId: nextRunId,
            config,
            redis,
            externalAbortController: abortController,
          });
        } finally {
          activeRunId = null;
          activeAbortController = null;
        }
      }
    } catch (err) {
      simulatorLogger.error(
        { err: err instanceof Error ? err.message : 'Simulator loop error' },
        'Error in simulator queue loop',
      );
    } finally {
      drainingQueue = false;
    }
  };

  await subRedis.subscribe(REDIS_SIMULATION_KEYS.CONTROL_CHANNEL);
  subRedis.on('message', (_channel, rawMessage) => {
    try {
      const msg = JSON.parse(rawMessage) as {
        type?: string;
        runId?: string;
        active?: boolean;
      };
      if (msg.type === 'START') {
        void processAvailableRuns();
      } else if (msg.type === 'STOP' && msg.runId && msg.runId === activeRunId) {
        activeAbortController?.abort();
      } else if (msg.type === 'KILL_SWITCH' && msg.active) {
        activeAbortController?.abort();
      }
    } catch {
      // Ignore malformed pubsub control payloads
    }
  });

  await publishHeartbeat();
  const heartbeatInterval = setInterval(() => void publishHeartbeat(), 10_000);
  const pollInterval = setInterval(
    () => void processAvailableRuns(),
    config.SIMULATION_POLL_INTERVAL_MS,
  );

  simulatorLogger.info(
    {
      environment: config.DEPLOY_ENVIRONMENT,
      enabled: config.SIMULATION_ENABLED,
      maxConcurrency: config.SIMULATION_MAX_CONCURRENCY,
      maxRps: config.SIMULATION_MAX_RPS,
      maxDurationSeconds: config.SIMULATION_MAX_DURATION_SECONDS,
    },
    'OpsPulse Customer Simulation Engine process started',
  );

  void processAvailableRuns();

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    simulatorLogger.info({ signal }, 'Shutting down Customer Simulation Engine gracefully...');
    clearInterval(heartbeatInterval);
    clearInterval(pollInterval);

    if (activeAbortController) {
      activeAbortController.abort();
    }

    const waitDeadline = Date.now() + 4500;
    while (drainingQueue && Date.now() < waitDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    metricsServer?.close();
    await shutdownTracing();
    await redis.del(REDIS_SIMULATION_KEYS.HEARTBEAT).catch(() => undefined);
    await subRedis.unsubscribe().catch(() => undefined);
    await Promise.all([
      redis.quit().catch(() => undefined),
      subRedis.quit().catch(() => undefined),
    ]);
    await disconnectDatabase();
    simulatorLogger.info('Customer Simulation Engine shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main();
