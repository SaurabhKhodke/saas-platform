import { PrismaClient } from '@prisma/client';
import { getKafkaWorkerConfig } from './env.js';

const config = getKafkaWorkerConfig();

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: config.DATABASE_URL,
    },
  },
  log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});
