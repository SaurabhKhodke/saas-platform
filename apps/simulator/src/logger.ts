import pino from 'pino';
import { getSimulatorConfig } from './env.js';

const config = getSimulatorConfig();

export const simulatorLogger = pino({
  level: config.LOG_LEVEL,
  base: { service: 'opspulse-simulator', env: config.DEPLOY_ENVIRONMENT },
  redact: {
    paths: ['*.password', '*.token', '*.authorization', '*.cookie'],
    censor: '[REDACTED]',
  },
});
