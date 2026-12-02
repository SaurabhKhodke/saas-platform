import rateLimit from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import type { ApiErrorResponse } from '@opspulse/shared-types';
import { getConfig } from '../config/env.js';
import { ensureCacheRedisConnected } from '../infrastructure/cache/redis.js';

const config = getConfig();

const redisStore = new RedisStore({
  prefix: 'opspulse:rl:login:',
  sendCommand: async (command: string, ...args: string[]): Promise<RedisReply> => {
    const client = await ensureCacheRedisConnected();
    if (!client) {
      throw new Error('Redis rate-limit store unavailable');
    }
    return client.call(command, ...args) as Promise<RedisReply>;
  },
});

export const loginRateLimiter = rateLimit({
  windowMs: config.RATE_LIMIT_LOGIN_WINDOW_MS,
  limit: config.NODE_ENV === 'test' ? 500 : config.RATE_LIMIT_LOGIN_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: redisStore,
  passOnStoreError: true,
  handler: (_req, res) => {
    const requestId = (res.locals.requestId as string | undefined) ?? 'unknown';
    const payload: ApiErrorResponse = {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many authentication attempts. Please wait and try again.',
        requestId,
      },
    };
    res.status(429).json(payload);
  },
});
