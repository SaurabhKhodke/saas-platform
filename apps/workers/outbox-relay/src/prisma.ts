import { PrismaClient } from '@prisma/client';
import { getOutboxConfig } from './env.js';

const config = getOutboxConfig();

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: config.DATABASE_URL,
    },
  },
  log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});
