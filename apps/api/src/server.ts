import type { Server } from 'node:http';
import { faultRuntime } from '@opspulse/telemetry';
import { createApp } from './app.js';
import { logger } from './common/logger.js';
import { getConfig } from './config/env.js';
import { disconnectRedis } from './infrastructure/cache/redis.js';
import {
  checkDatabaseHealth,
  disconnectDatabase,
} from './infrastructure/database/prisma.js';
import { closeBullMqQueues } from './infrastructure/jobs/queue-client.js';
import { shutdownApiTelemetry } from './infrastructure/telemetry/telemetry.js';
import { faultExperimentsService } from './modules/fault-experiments/fault-experiments.service.js';

async function waitForDatabaseStartup(maxAttempts = 10, delayMs = 2000): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const health = await checkDatabaseHealth();
    if (health.ok) {
      logger.info({ latencyMs: health.latencyMs }, 'PostgreSQL connection verified');
      return;
    }
    logger.warn(
      { attempt, maxAttempts },
      'PostgreSQL not yet ready; retrying startup check',
    );
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  logger.warn('Starting HTTP server while PostgreSQL is unavailable; /health/ready will report 503 until connected');
}

async function bootstrap(): Promise<void> {
  const config = getConfig();
  await waitForDatabaseStartup();

  const app = createApp();
  faultExperimentsService.startExpiryMonitor();
  const stopFaultWatcher = faultRuntime.startWatcher({ redisUrl: config.REDIS_URL });
  const server: Server = app.listen(config.PORT, () => {
    logger.info(
      {
        port: config.PORT,
        environment: config.DEPLOY_ENVIRONMENT,
      },
      `OpsPulse API listening on http://localhost:${config.PORT}`,
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'Graceful shutdown initiated');

    server.close(async (closeErr) => {
      if (closeErr) {
        logger.error({ err: closeErr }, 'Error closing HTTP server');
      }
      faultExperimentsService.stopExpiryMonitor();
      await stopFaultWatcher();
      await closeBullMqQueues();
      await disconnectRedis();
      await disconnectDatabase();
      await shutdownApiTelemetry();
      logger.info('Database and Redis connections closed; exiting');
      process.exit(closeErr ? 1 : 0);
    });

    setTimeout(() => {
      logger.error('Forced shutdown after grace timeout');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
