import { PrismaClient } from '@prisma/client';
import { getRabbitMqWorkerConfig } from './env.js';

const config = getRabbitMqWorkerConfig();

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: config.DATABASE_URL,
    },
  },
  log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});
