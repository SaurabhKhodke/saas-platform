import { PrismaClient } from '@prisma/client';
import { getSimulatorConfig } from './env.js';

const config = getSimulatorConfig();

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: config.DATABASE_URL,
    },
  },
});

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
