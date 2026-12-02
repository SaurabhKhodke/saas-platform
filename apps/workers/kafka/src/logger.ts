import pino from 'pino';
import { getKafkaWorkerConfig } from './env.js';

const config = getKafkaWorkerConfig();

export const kafkaLogger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  base: {
    service: 'opspulse-consumer-kafka',
    environment: config.DEPLOY_ENVIRONMENT,
  },
  redact: {
    paths: ['password', 'token', 'secret', '*.password', '*.token'],
    censor: '[REDACTED]',
  },
});
