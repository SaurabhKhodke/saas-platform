import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { resetConfigForTests } from '../config/env.js';
import {
  getCacheStats,
  resetCacheStatsForTests,
} from '../infrastructure/cache/cache.service.js';
import {
  disconnectRedis,
  ensureCacheRedisConnected,
  resetCacheRedisForTests,
} from '../infrastructure/cache/redis.js';
import { disconnectDatabase, prisma } from '../infrastructure/database/prisma.js';
import { closeBullMqQueues } from '../infrastructure/jobs/queue-client.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'OpsPulse!Dev2026';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 2: Redis Cache, Graceful Outage Fallback, Notifications & Queues', () => {
  const app = createApp();
  let acmeAdminToken = '';
  let acmeAgent1Token = '';
  let superAdminToken = '';
  let acmeCustomerId = '';

  beforeAll(async () => {
    execSync('./node_modules/.bin/tsx prisma/seed.ts', {
      cwd: repoRoot,
      stdio: 'pipe',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL,
      },
    });

    const [adminRes, agentRes, saRes] = await Promise.all([
      request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@acme.opspulse.local', password: DEMO_PASSWORD }),
      request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'agent1@acme.opspulse.local', password: DEMO_PASSWORD }),
      request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'platform.admin@opspulse.local', password: DEMO_PASSWORD }),
    ]);

    acmeAdminToken = adminRes.body.data.accessToken as string;
    acmeAgent1Token = agentRes.body.data.accessToken as string;
    superAdminToken = saRes.body.data.accessToken as string;

    const acme = await prisma.tenant.findUniqueOrThrow({ where: { slug: 'acme' } });
    const cust = await prisma.customer.findFirstOrThrow({ where: { tenantId: acme.id } });
    acmeCustomerId = cust.id;
  });

  afterAll(async () => {
    await closeBullMqQueues();
    await disconnectRedis();
    await disconnectDatabase();
  });

  it('caches dashboard & customer reads in Redis and invalidates on writes', async () => {
    const redis = await ensureCacheRedisConnected();
    expect(redis).not.toBeNull();
    await redis!.flushdb();
    resetCacheStatsForTests();

    const firstDash = await request(app)
      .get('/api/v1/analytics/dashboard')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(firstDash.status).toBe(200);
    const initialTickets = firstDash.body.data.kpis.totalTickets as number;
    expect(getCacheStats().misses).toBeGreaterThanOrEqual(1);

    const secondDash = await request(app)
      .get('/api/v1/analytics/dashboard')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(secondDash.status).toBe(200);
    expect(getCacheStats().hits).toBeGreaterThanOrEqual(1);

    // Creating a ticket must invalidate the cached dashboard
    const createTicket = await request(app)
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${acmeAdminToken}`)
      .send({
        customerId: acmeCustomerId,
        subject: 'Cache invalidation verification ticket',
        description: 'Ensures dashboard cache is invalidated after ticket creation.',
        priority: 'MEDIUM',
      });
    expect(createTicket.status).toBe(201);

    const afterWriteDash = await request(app)
      .get('/api/v1/analytics/dashboard')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(afterWriteDash.status).toBe(200);
    expect(afterWriteDash.body.data.kpis.totalTickets).toBe(initialTickets + 1);
  });

  it('degrades gracefully when Redis is unavailable without breaking reads or ticket creation', async () => {
    const originalRedisUrl = process.env.REDIS_URL;
    const originalTestRedisUrl = process.env.TEST_REDIS_URL;

    process.env.REDIS_URL = 'redis://127.0.0.1:6399/1';
    process.env.TEST_REDIS_URL = 'redis://127.0.0.1:6399/1';
    await closeBullMqQueues();
    resetConfigForTests();
    resetCacheRedisForTests();

    try {
      const healthRes = await request(app).get('/health');
      expect(healthRes.status).toBe(200);
      expect(healthRes.body.status).toBe('degraded');
      expect(healthRes.body.dependencies.postgres.status).toBe('up');
      expect(healthRes.body.dependencies.redis.status).toBe('down');

      const custRes = await request(app)
        .get(`/api/v1/customers/${acmeCustomerId}`)
        .set('Authorization', `Bearer ${acmeAdminToken}`);
      expect(custRes.status).toBe(200);
      expect(custRes.body.data.id).toBe(acmeCustomerId);

      const ticketRes = await request(app)
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${acmeAdminToken}`)
        .send({
          customerId: acmeCustomerId,
          subject: 'Redis outage resilience test',
          description: 'Ticket creation must remain available during Redis outage.',
          priority: 'HIGH',
        });
      expect(ticketRes.status).toBe(201);
    } finally {
      if (originalRedisUrl !== undefined) {
        process.env.REDIS_URL = originalRedisUrl;
      } else {
        delete process.env.REDIS_URL;
      }
      if (originalTestRedisUrl !== undefined) {
        process.env.TEST_REDIS_URL = originalTestRedisUrl;
      } else {
        delete process.env.TEST_REDIS_URL;
      }
      await closeBullMqQueues();
      resetConfigForTests();
      resetCacheRedisForTests();
    }
  });

  it('enforces user isolation on notifications and exposes platform infra & queues to Super Admin only', async () => {
    const agentNotifs = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${acmeAgent1Token}`);
    expect(agentNotifs.status).toBe(200);
    expect(Array.isArray(agentNotifs.body.data)).toBe(true);

    if (agentNotifs.body.data.length > 0) {
      const agentNotifId = agentNotifs.body.data[0].id as string;
      // Admin cannot mark Agent 1's notification as read
      const crossUserRead = await request(app)
        .post(`/api/v1/notifications/${agentNotifId}/read`)
        .set('Authorization', `Bearer ${acmeAdminToken}`);
      expect(crossUserRead.status).toBe(404);

      // Agent 1 can mark own notification as read
      const ownRead = await request(app)
        .post(`/api/v1/notifications/${agentNotifId}/read`)
        .set('Authorization', `Bearer ${acmeAgent1Token}`);
      expect(ownRead.status).toBe(200);
      expect(ownRead.body.data.readAt).toBeTruthy();
    }

    // Tenant admin forbidden from platform infrastructure & queues
    const tenantInfraAttempt = await request(app)
      .get('/api/v1/platform/infrastructure')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(tenantInfraAttempt.status).toBe(403);

    // Super Admin can inspect live infrastructure & BullMQ queues
    const [infraRes, queuesRes] = await Promise.all([
      request(app)
        .get('/api/v1/platform/infrastructure')
        .set('Authorization', `Bearer ${superAdminToken}`),
      request(app)
        .get('/api/v1/platform/queues')
        .set('Authorization', `Bearer ${superAdminToken}`),
    ]);

    expect(infraRes.status).toBe(200);
    expect(infraRes.body.data.dependencies.some((d: { name: string; status: string }) => d.name === 'Redis' && d.status === 'up')).toBe(true);
    expect(queuesRes.status).toBe(200);
    expect(queuesRes.body.data.bullmq.length).toBe(2);

    // Confirm unknown notification UUID returns 404
    const missingRead = await request(app)
      .post(`/api/v1/notifications/${randomUUID()}/read`)
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(missingRead.status).toBe(404);
  });
});
