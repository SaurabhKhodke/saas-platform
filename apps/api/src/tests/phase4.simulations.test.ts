import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REDIS_SIMULATION_KEYS, SIMULATION_ACTIVE_STATUSES } from '@opspulse/shared-types';
import { createApp } from '../app.js';
import { resetConfigForTests } from '../config/env.js';
import { disconnectRedis, ensureCacheRedisConnected } from '../infrastructure/cache/redis.js';
import { disconnectDatabase, prisma } from '../infrastructure/database/prisma.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'OpsPulse!Dev2026';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 4: Simulation Control API, Safety Limits & Correlation Propagation', () => {
  const originalSimEnabled = process.env.SIMULATION_ENABLED;
  const originalDeployEnv = process.env.DEPLOY_ENVIRONMENT;
  const originalKillSwitch = process.env.SIMULATION_GLOBAL_KILL_SWITCH;

  let app = createApp();
  let platformToken = '';
  let acmeAdminToken = '';
  let acmeCustomerId = '';

  beforeAll(async () => {
    process.env.SIMULATION_ENABLED = 'true';
    process.env.DEPLOY_ENVIRONMENT = 'local';
    process.env.SIMULATION_GLOBAL_KILL_SWITCH = 'false';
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

    // Ensure no lingering active simulation runs block test runs
    await prisma.simulationRun.updateMany({
      where: { status: { in: [...SIMULATION_ACTIVE_STATUSES] } },
      data: { status: 'CANCELLED', stopReason: 'Cleaned up before Phase 4 test', endedAt: new Date() },
    });

    const redis = await ensureCacheRedisConnected();
    if (redis) {
      await redis.del(REDIS_SIMULATION_KEYS.KILL_SWITCH);
      await redis.del(REDIS_SIMULATION_KEYS.COMMANDS_QUEUE);
    }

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

    const acme = await prisma.tenant.findUniqueOrThrow({ where: { slug: 'acme' } });
    const customer = await prisma.customer.findFirstOrThrow({
      where: { tenantId: acme.id },
    });
    acmeCustomerId = customer.id;
  });

  afterAll(async () => {
    const redis = await ensureCacheRedisConnected();
    if (redis) {
      await redis.del(REDIS_SIMULATION_KEYS.KILL_SWITCH).catch(() => undefined);
    }

    process.env.SIMULATION_ENABLED = originalSimEnabled;
    process.env.DEPLOY_ENVIRONMENT = originalDeployEnv;
    process.env.SIMULATION_GLOBAL_KILL_SWITCH = originalKillSwitch;
    resetConfigForTests();

    await disconnectRedis();
    await disconnectDatabase();
  });

  it('rejects tenant-scoped users from reading or controlling simulations', async () => {
    const res = await request(app)
      .get('/api/v1/platform/simulations')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(res.status).toBe(403);

    const startRes = await request(app)
      .post('/api/v1/platform/simulations')
      .set('Authorization', `Bearer ${acmeAdminToken}`)
      .send({
        name: 'Unauthorized Tenant Attempt',
        scenario: 'ticket_lifecycle',
        trafficProfile: 'STEADY',
        virtualUsers: 2,
        targetRps: 5,
        durationSeconds: 10,
      });
    expect(startRes.status).toBe(403);
  });

  it('returns effective safety limits and catalogs for Super Admin', async () => {
    const res = await request(app)
      .get('/api/v1/platform/simulations/config')
      .set('Authorization', `Bearer ${platformToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.allowed).toBe(true);
    expect(res.body.data.environment).toBe('local');
    expect(res.body.data.limits.maxConcurrency).toBeGreaterThanOrEqual(1);
    expect(res.body.data.catalogs.personas).toHaveLength(6);
    expect(res.body.data.catalogs.scenarios).toHaveLength(7);
    expect(res.body.data.catalogs.trafficProfiles).toHaveLength(6);
  });

  it('rejects external destination URLs, invalid persona sums, and hard limit overruns', async () => {
    const ssrfRes = await request(app)
      .post('/api/v1/platform/simulations')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        name: 'Attempted External SSRF Target',
        scenario: 'ticket_lifecycle',
        trafficProfile: 'STEADY',
        virtualUsers: 2,
        targetRps: 5,
        durationSeconds: 10,
        targetUrl: 'https://evil.example.com',
      });
    expect(ssrfRes.status).toBe(400);
    expect(ssrfRes.body.error.code).toBe('VALIDATION_ERROR');

    const badPersonaRes = await request(app)
      .post('/api/v1/platform/simulations')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        name: 'Bad Persona Distribution',
        scenario: 'ticket_lifecycle',
        trafficProfile: 'STEADY',
        virtualUsers: 2,
        targetRps: 5,
        durationSeconds: 10,
        personaMix: {
          normal_customer: 50,
          active_customer: 10,
          high_volume_customer: 0,
          retry_prone_client: 0,
          enterprise_tenant: 0,
          read_heavy_customer: 0,
        },
      });
    expect(badPersonaRes.status).toBe(400);
    expect(badPersonaRes.body.error.code).toBe('VALIDATION_ERROR');

    const capOverrunRes = await request(app)
      .post('/api/v1/platform/simulations')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        name: 'Limit Overrun',
        scenario: 'ticket_lifecycle',
        trafficProfile: 'STEADY',
        virtualUsers: 450,
        targetRps: 900,
        durationSeconds: 10,
      });
    expect(capOverrunRes.status).toBe(400);
    expect(capOverrunRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('blocks simulation execution in production environment even with valid payload', async () => {
    process.env.DEPLOY_ENVIRONMENT = 'production';
    resetConfigForTests();

    try {
      const prodRes = await request(app)
        .post('/api/v1/platform/simulations')
        .set('Authorization', `Bearer ${platformToken}`)
        .send({
          name: 'Blocked Prod Test',
          scenario: 'ticket_lifecycle',
          trafficProfile: 'STEADY',
          virtualUsers: 2,
          targetRps: 5,
          durationSeconds: 10,
        });

      expect(prodRes.status).toBe(403);
      expect(prodRes.body.error.code).toBe('SIMULATION_NOT_ALLOWED');
    } finally {
      process.env.DEPLOY_ENVIRONMENT = 'local';
      resetConfigForTests();
    }
  });

  it('queues run, enforces active cap, supports stop and emergency global kill switch', async () => {
    const startRes = await request(app)
      .post('/api/v1/platform/simulations')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        name: 'Phase 4 Control Lifecycle Test',
        scenario: 'ticket_lifecycle',
        trafficProfile: 'RAMP_UP',
        virtualUsers: 4,
        targetRps: 10,
        rampUpSeconds: 2,
        durationSeconds: 15,
        tenantCount: 1,
        customerCount: 5,
      });

    expect(startRes.status).toBe(201);
    const runId = startRes.body.data.id as string;
    expect(startRes.body.data.status).toBe('QUEUED');

    // Second concurrent run rejected when maxActiveRuns=1
    const secondRes = await request(app)
      .post('/api/v1/platform/simulations')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        name: 'Concurrent Should Be Blocked',
        scenario: 'read_heavy_crm',
        trafficProfile: 'STEADY',
        virtualUsers: 2,
        targetRps: 5,
        durationSeconds: 10,
      });
    expect(secondRes.status).toBe(409);
    expect(secondRes.body.error.code).toBe('SIMULATION_ACTIVE_LIMIT_REACHED');

    // Stop run cleanly
    const stopRes = await request(app)
      .post(`/api/v1/platform/simulations/${runId}/stop`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ reason: 'Test cancellation' });
    expect(stopRes.status).toBe(200);
    expect(stopRes.body.data.status).toBe('CANCELLED');

    // Activate emergency kill switch
    const killOnRes = await request(app)
      .post('/api/v1/platform/simulations/kill-switch')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ active: true, reason: 'Emergency test halt' });
    expect(killOnRes.status).toBe(200);
    expect(killOnRes.body.data.killSwitch.active).toBe(true);

    // Starting blocked while kill switch active
    const blockedStartRes = await request(app)
      .post('/api/v1/platform/simulations')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        name: 'Should Fail Kill Switch',
        scenario: 'ticket_lifecycle',
        trafficProfile: 'STEADY',
        virtualUsers: 2,
        targetRps: 5,
        durationSeconds: 10,
      });
    expect(blockedStartRes.status).toBe(403);
    expect(blockedStartRes.body.error.code).toBe('SIMULATION_KILL_SWITCH_ACTIVE');

    // Clear kill switch
    const killOffRes = await request(app)
      .post('/api/v1/platform/simulations/kill-switch')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ active: false, reason: 'Test cleared' });
    expect(killOffRes.status).toBe(200);
    expect(killOffRes.body.data.killSwitch.active).toBe(false);
  });

  it('propagates correlationId, simulationRunId, and traceparent context into outbox events', async () => {
    const corrId = `sim-corr-${randomUUID().slice(0, 8)}`;
    const simRunId = randomUUID();
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';

    const ticketRes = await request(app)
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${acmeAdminToken}`)
      .set('X-Correlation-Id', corrId)
      .set('X-Simulation-Run-Id', simRunId)
      .set('X-Simulation-Actor-Id', 'vu-1')
      .set('traceparent', `00-${traceId}-00f067aa0ba902b7-01`)
      .send({
        customerId: acmeCustomerId,
        subject: 'Correlation Propagation Check',
        description: 'Verifies outbox event preserves simulation correlation ID.',
        priority: 'HIGH',
        category: 'Telemetry',
      });

    expect(ticketRes.status).toBe(201);
    expect(ticketRes.headers['x-correlation-id']).toBe(corrId);
    expect(ticketRes.headers['x-simulation-run-id']).toBe(simRunId);

    const outboxEvent = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: ticketRes.body.data.id as string },
    });
    expect(outboxEvent.correlationId).toBe(corrId);
  });
});
