import pino from 'pino';
import { getRabbitMqWorkerConfig } from './env.js';

const config = getRabbitMqWorkerConfig();

export const rmqLogger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  base: {
    service: 'opspulse-consumer-rabbitmq',
    environment: config.DEPLOY_ENVIRONMENT,
  },
  redact: {
    paths: ['password', 'token', 'secret', '*.password', '*.token'],
    censor: '[REDACTED]',
  },
});
