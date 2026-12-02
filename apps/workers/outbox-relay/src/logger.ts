import pino from 'pino';
import { getOutboxConfig } from './env.js';

const config = getOutboxConfig();

export const relayLogger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  base: {
    service: 'opspulse-outbox-relay',
    environment: config.DEPLOY_ENVIRONMENT,
  },
  redact: {
    paths: ['password', 'token', 'secret', '*.password', '*.token'],
    censor: '[REDACTED]',
  },
});
