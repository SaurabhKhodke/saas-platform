import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { resetConfigForTests } from '../config/env.js';
import { disconnectRedis, ensureCacheRedisConnected } from '../infrastructure/cache/redis.js';
import { disconnectDatabase } from '../infrastructure/database/prisma.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'OpsPulse!Dev2026';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 8: Live Infrastructure Flow Visualizer API, RBAC & Real Redis Probes', () => {
  const originalDeployEnv = process.env.DEPLOY_ENVIRONMENT;
  const originalVisEnabled = process.env.VISUALIZER_ENABLED;

  let app = createApp();
  let platformToken = '';
  let acmeAdminToken = '';

  beforeAll(async () => {
    process.env.DEPLOY_ENVIRONMENT = 'local';
    process.env.VISUALIZER_ENABLED = 'true';
    resetConfigForTests();
    app = createApp();

    execSync('./node_modules/.bin/tsx prisma/seed.ts', {
      cwd: repoRoot,
      stdio: 'pipe',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL,
      },
    });

    const [platRes, acmeRes] = await Promise.all([
      request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'platform.admin@opspulse.local', password: DEMO_PASSWORD }),
      request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@acme.opspulse.local', password: DEMO_PASSWORD }),
    ]);

    platformToken = platRes.body.data.accessToken as string;
    acmeAdminToken = acmeRes.body.data.accessToken as string;
  });

  afterAll(async () => {
    process.env.DEPLOY_ENVIRONMENT = originalDeployEnv;
    process.env.VISUALIZER_ENABLED = originalVisEnabled;
    resetConfigForTests();
    await disconnectRedis();
    await disconnectDatabase();
  });

  it('denies tenant users access to all visualizer state, stream, and probe endpoints', async () => {
    const stateRes = await request(app)
      .get('/api/v1/platform/visualizer/state')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(stateRes.status).toBe(403);

    const streamRes = await request(app)
      .get('/api/v1/platform/visualizer/stream')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(streamRes.status).toBe(403);

    const probeRes = await request(app)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${acmeAdminToken}`)
      .send({ action: 'redis_cache_lookup' });
    expect(probeRes.status).toBe(403);
  });

  it('captures genuine Redis cache miss -> SET EX -> cache hit -> DEL events and returns topology state', async () => {
    const redis = await ensureCacheRedisConnected();
    if (redis) {
      await redis.del('opspulse:cache:visualizer:probe:vitest-check');
    }

    // 1. First lookup -> real Cache MISS + SET EX
    const missRes = await request(app)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        action: 'redis_cache_lookup',
        keySuffix: 'vitest-check',
        ttlSeconds: 30,
      });
    expect(missRes.status).toBe(200);
    expect(missRes.body.data.cacheHit).toBe(false);

    // 2. Second lookup -> real Cache HIT
    const hitRes = await request(app)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        action: 'redis_cache_lookup',
        keySuffix: 'vitest-check',
        ttlSeconds: 30,
      });
    expect(hitRes.status).toBe(200);
    expect(hitRes.body.data.cacheHit).toBe(true);

    // 3. Real Redis INCR/HSET/LPUSH/TTL probe
    const opsRes = await request(app)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        action: 'redis_ops_lab',
        keySuffix: 'vitest-ops',
        ttlSeconds: 30,
      });
    expect(opsRes.status).toBe(200);
    expect(Number(opsRes.body.data.counterValue)).toBeGreaterThanOrEqual(1);

    // 4. Real DEL invalidation
    const delRes = await request(app)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        action: 'redis_cache_invalidate',
        keySuffix: 'vitest-check',
      });
    expect(delRes.status).toBe(200);
    expect(delRes.body.data.invalidated).toBe(true);

    // 5. Inspect snapshot and verify correlated real Redis visualizer events
    const stateRes = await request(app)
      .get('/api/v1/platform/visualizer/state?technology=redis&limit=100')
      .set('Authorization', `Bearer ${platformToken}`);

    expect(stateRes.status).toBe(200);
    const { snapshot, events } = stateRes.body.data;
    expect(snapshot.redis.status).toBe('available');
    expect(snapshot.postgres.maxConnections).toBeGreaterThan(0);
    expect(snapshot.apiMetrics).toBeDefined();
    expect(snapshot.rabbitmq.exchanges.length).toBeGreaterThanOrEqual(3);
    expect(snapshot.bullmq.queues.length).toBe(2);
    expect(snapshot.instrumentationLimitations.redis).toBeTruthy();
    expect(snapshot.instrumentationLimitations.postgres).toBeTruthy();

    const eventTypes = events.map((e: { eventType: string }) => e.eventType);
    expect(eventTypes).toContain('redis.cache_miss');
    expect(eventTypes).toContain('redis.command_set');
    expect(eventTypes).toContain('redis.cache_hit');
    expect(eventTypes).toContain('redis.command_del');
    expect(eventTypes).toContain('redis.command_incr');
  });

  it('executes real PostgreSQL indexed, slow-query, and BullMQ learning probes with Super Admin auth', async () => {
    const pgFastRes = await request(app)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ action: 'postgres_indexed_lookup' });
    expect(pgFastRes.status).toBe(200);
    expect(pgFastRes.body.data.action).toBe('postgres_indexed_lookup');
    expect(typeof pgFastRes.body.data.durationMs).toBe('number');

    const pgSlowRes = await request(app)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ action: 'postgres_slow_query', delayMs: 80 });
    expect(pgSlowRes.status).toBe(200);
    expect(pgSlowRes.body.data.action).toBe('postgres_slow_query');
    expect(Number(pgSlowRes.body.data.durationMs)).toBeGreaterThanOrEqual(60);

    const bullRes = await request(app)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ action: 'bullmq_demo_job', delayMs: 1500, count: 1 });
    expect(bullRes.status).toBe(200);
    expect(bullRes.body.data.queue).toBe('sla-timers');
    expect(Array.isArray(bullRes.body.data.jobIds)).toBe(true);
    expect(bullRes.body.data.jobIds.length).toBe(1);
  });

  it('blocks interactive probes in production environment', async () => {
    process.env.DEPLOY_ENVIRONMENT = 'production';
    resetConfigForTests();
    const prodApp = createApp();

    const res = await request(prodApp)
      .post('/api/v1/platform/visualizer/probe')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ action: 'redis_cache_lookup' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('VISUALIZER_PROBE_BLOCKED');

    process.env.DEPLOY_ENVIRONMENT = 'local';
    resetConfigForTests();
  });
});
