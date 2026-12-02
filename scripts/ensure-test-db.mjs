import { execSync } from 'node:child_process';
import { config as loadDotenv } from 'dotenv';
import { PrismaClient } from '@prisma/client';

loadDotenv();

const devDatabaseUrl = process.env.DATABASE_URL;
const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!devDatabaseUrl || !testDatabaseUrl) {
  console.error('DATABASE_URL and TEST_DATABASE_URL must be configured to run API tests.');
  process.exit(1);
}

const parsedTestUrl = new URL(testDatabaseUrl);
const testDbName = parsedTestUrl.pathname.replace(/^\//, '');

if (!/^[a-zA-Z0-9_]+$/.test(testDbName)) {
  console.error(`Unsafe test database name: ${testDbName}`);
  process.exit(1);
}

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: devDatabaseUrl,
    },
  },
});

try {
  const existing = await prisma.$queryRawUnsafe(
    `SELECT 1 AS exists_flag FROM pg_database WHERE datname = $1`,
    testDbName,
  );
  if (!Array.isArray(existing) || existing.length === 0) {
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${testDbName}"`);
    console.log(`Created test database "${testDbName}".`);
  }
} finally {
  await prisma.$disconnect();
}

execSync('./node_modules/.bin/prisma migrate deploy --schema=prisma/schema.prisma', {
  stdio: 'inherit',
  env: {
    ...process.env,
    DATABASE_URL: testDatabaseUrl,
  },
});
