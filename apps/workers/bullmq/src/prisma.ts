import { PrismaClient } from '@prisma/client';
import { getWorkerConfig } from './env.js';

const config = getWorkerConfig();

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: config.DATABASE_URL,
    },
  },
  log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});
