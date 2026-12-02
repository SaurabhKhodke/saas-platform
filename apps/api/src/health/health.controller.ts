import type { Request, Response } from 'express';
import { getConfig } from '../config/env.js';
import { checkRedisHealth } from '../infrastructure/cache/redis.js';
import { checkDatabaseHealth } from '../infrastructure/database/prisma.js';

export const healthController = {
  async overview(_req: Request, res: Response): Promise<void> {
    const config = getConfig();
    const [db, redis] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth(),
    ]);

    const statusCode = db.ok ? 200 : 503;
    const overallStatus = !db.ok ? 'unhealthy' : redis.ok ? 'healthy' : 'degraded';

    res.status(statusCode).json({
      status: overallStatus,
      service: 'opspulse-api',
      environment: config.DEPLOY_ENVIRONMENT,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      dependencies: {
        postgres: {
          status: db.ok ? 'up' : 'down',
          latencyMs: db.latencyMs,
        },
        redis: {
          status: redis.ok ? 'up' : 'down',
          latencyMs: redis.latencyMs,
        },
      },
      requestId: res.locals.requestId,
    });
  },

  live(_req: Request, res: Response): void {
    res.status(200).json({
      status: 'alive',
      service: 'opspulse-api',
      timestamp: new Date().toISOString(),
      requestId: res.locals.requestId,
    });
  },

  async ready(_req: Request, res: Response): Promise<void> {
    const [db, redis] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth(),
    ]);
    const statusCode = db.ok ? 200 : 503;

    res.status(statusCode).json({
      status: db.ok ? 'ready' : 'not_ready',
      service: 'opspulse-api',
      timestamp: new Date().toISOString(),
      checks: {
        database: db.ok ? 'ok' : 'failed',
        latencyMs: db.latencyMs,
        redis: redis.ok ? 'ok' : 'degraded',
        redisLatencyMs: redis.latencyMs,
      },
      requestId: res.locals.requestId,
    });
  },
};
