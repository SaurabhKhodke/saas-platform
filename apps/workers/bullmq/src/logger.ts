import pino from 'pino';
import { getWorkerConfig } from './env.js';

const config = getWorkerConfig();

export const workerLogger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  base: {
    service: 'opspulse-worker-bullmq',
    environment: config.DEPLOY_ENVIRONMENT,
  },
  redact: {
    paths: ['password', 'token', 'secret', 'authorization', '*.password', '*.token'],
    censor: '[REDACTED]',
  },
});
