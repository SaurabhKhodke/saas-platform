import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAULT_ACTIVE_STATUSES, REDIS_FAULT_KEYS } from '@opspulse/shared-types';
import { faultRuntime } from '@opspulse/telemetry';
import { createApp } from '../app.js';
import { resetConfigForTests } from '../config/env.js';
import { disconnectRedis, ensureCacheRedisConnected } from '../infrastructure/cache/redis.js';
import { disconnectDatabase, prisma } from '../infrastructure/database/prisma.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'OpsPulse!Dev2026';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 6: Fault Injection & Resilience Laboratory', () => {
  const originalFaultEnabled = process.env.FAULT_INJECTION_ENABLED;
  const originalDeployEnv = process.env.DEPLOY_ENVIRONMENT;
  const originalKillSwitch = process.env.FAULT_INJECTION_GLOBAL_KILL_SWITCH;

  let app = createApp();
  let platformToken = '';
  let acmeAdminToken = '';
  let acmeCustomerId = '';

  async function cleanRuntimeFaults() {
    faultRuntime.resetForTests();
    await prisma.faultExperimentRun.updateMany({
      where: { status: { in: [...FAULT_ACTIVE_STATUSES] } },
      data: {
        status: 'COMPLETED',
        abortReason: 'Cleaned up in Phase 6 test harness',
        endedAt: new Date(),
      },
    });
    const redis = await ensureCacheRedisConnected().catch(() => null);
    if (redis) {
      await redis.del(REDIS_FAULT_KEYS.ACTIVE_STATE).catch(() => undefined);
      await redis.del(REDIS_FAULT_KEYS.KILL_SWITCH).catch(() => undefined);
    }
  }

  beforeAll(async () => {
    process.env.FAULT_INJECTION_ENABLED = 'true';
    process.env.DEPLOY_ENVIRONMENT = 'local';
    process.env.FAULT_INJECTION_GLOBAL_KILL_SWITCH = 'false';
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

    await cleanRuntimeFaults();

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
    await cleanRuntimeFaults();
    process.env.FAULT_INJECTION_ENABLED = originalFaultEnabled;
    process.env.DEPLOY_ENVIRONMENT = originalDeployEnv;
    process.env.FAULT_INJECTION_GLOBAL_KILL_SWITCH = originalKillSwitch;
    resetConfigForTests();
    await disconnectRedis();
    await disconnectDatabase();
  });

  it('rejects unauthenticated and non-platform tenant users from Fault Injection endpoints', async () => {
    const unauth = await request(app).get('/api/v1/platform/fault-experiments/catalog');
    expect(unauth.status).toBe(401);

    const tenantCatalog = await request(app)
      .get('/api/v1/platform/fault-experiments/catalog')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(tenantCatalog.status).toBe(403);

    const tenantStart = await request(app)
      .post('/api/v1/platform/fault-experiments/redis_cache_unavailable/start')
      .set('Authorization', `Bearer ${acmeAdminToken}`)
      .send({ durationSeconds: 15 });
    expect(tenantStart.status).toBe(403);

    const tenantKs = await request(app)
      .post('/api/v1/platform/fault-experiments/kill-switch')
      .set('Authorization', `Bearer ${acmeAdminToken}`)
      .send({ active: true });
    expect(tenantKs.status).toBe(403);
  });

  it('enforces disabled-by-default gate, strict production block, and parameter/duration caps', async () => {
    // 1. Disabled in configuration
    process.env.FAULT_INJECTION_ENABLED = 'false';
    process.env.DEPLOY_ENVIRONMENT = 'local';
    resetConfigForTests();

    const disabledRes = await request(app)
      .post('/api/v1/platform/fault-experiments/redis_cache_unavailable/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 20 });
    expect(disabledRes.status).toBe(403);
    expect(disabledRes.body.error.code).toBe('FAULT_INJECTION_NOT_ALLOWED');

    // 2. Strictly blocked in production even if FAULT_INJECTION_ENABLED=true
    process.env.FAULT_INJECTION_ENABLED = 'true';
    process.env.DEPLOY_ENVIRONMENT = 'production';
    resetConfigForTests();

    const prodCatalog = await request(app)
      .get('/api/v1/platform/fault-experiments/catalog')
      .set('Authorization', `Bearer ${platformToken}`);
    expect(prodCatalog.status).toBe(200);
    expect(prodCatalog.body.data.config.allowed).toBe(false);

    const prodStart = await request(app)
      .post('/api/v1/platform/fault-experiments/redis_cache_unavailable/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 20 });
    expect(prodStart.status).toBe(403);
    expect(prodStart.body.error.code).toBe('FAULT_INJECTION_NOT_ALLOWED');

    // Restore non-prod local gate
    process.env.DEPLOY_ENVIRONMENT = 'local';
    process.env.FAULT_INJECTION_ENABLED = 'true';
    resetConfigForTests();

    // 3. Unknown experiment key & duration/parameter caps
    const unknownRes = await request(app)
      .post('/api/v1/platform/fault-experiments/arbitrary_command/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 15 });
    expect(unknownRes.status).toBe(400);

    const tooLongRes = await request(app)
      .post('/api/v1/platform/fault-experiments/artificial_api_latency/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 240 }); // catalog max is 120s
    expect(tooLongRes.status).toBe(400);

    const unsafeDelayRes = await request(app)
      .post('/api/v1/platform/fault-experiments/artificial_api_latency/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 15, parameters: { delayMs: 25000 } });
    expect(unsafeDelayRes.status).toBe(400);

    // Rejected gate attempts were audited
    const rejectedAudit = await prisma.auditLog.findFirst({
      where: { action: 'fault.experiment_rejected' },
      orderBy: { createdAt: 'desc' },
    });
    expect(rejectedAudit).not.toBeNull();
  });

  it('runs artificial_api_latency and redis_cache_unavailable, preserves health/control routes, audits start/stop, and verifies recovery', async () => {
    await cleanRuntimeFaults();

    // 1. Start artificial_api_latency (bounded 120ms on tickets routes)
    const latencyStart = await request(app)
      .post('/api/v1/platform/fault-experiments/artificial_api_latency/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        durationSeconds: 30,
        parameters: { delayMs: 120, routeScope: 'tickets' },
      });

    expect(latencyStart.status).toBe(201);
    const latencyRunId = latencyStart.body.data.id as string;
    expect(latencyStart.body.data.status).toBe('RUNNING');
    expect(faultRuntime.getActiveFault('artificial_api_latency')).not.toBeNull();

    // Ticket route reflects fault injection header & latency
    const t0 = performance.now();
    const ticketListRes = await request(app)
      .get('/api/v1/tickets')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    const elapsedMs = performance.now() - t0;
    expect(ticketListRes.status).toBe(200);
    expect(ticketListRes.headers['x-opspulse-fault-injected']).toBe('artificial_api_latency');
    expect(elapsedMs).toBeGreaterThanOrEqual(100);

    // Health and fault-control endpoints are never delayed/blocked
    const healthRes = await request(app).get('/health/live');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['x-opspulse-fault-injected']).toBeUndefined();

    // Stop latency experiment
    const stopRes = await request(app)
      .post(`/api/v1/platform/fault-experiments/${latencyRunId}/stop`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ reason: 'Phase 6 latency verification complete' });
    expect(stopRes.status).toBe(200);
    expect(stopRes.body.data.status).toBe('COMPLETED');
    expect(faultRuntime.getActiveFault('artificial_api_latency')).toBeNull();

    // Subsequent ticket request has zero injected fault header
    const afterStopTickets = await request(app)
      .get('/api/v1/tickets')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(afterStopTickets.status).toBe(200);
    expect(afterStopTickets.headers['x-opspulse-fault-injected']).toBeUndefined();

    // Verify recovery endpoint
    const verifyRes = await request(app)
      .post(`/api/v1/platform/fault-experiments/runs/${latencyRunId}/verify`)
      .set('Authorization', `Bearer ${platformToken}`);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.resultSummary.recoveryCheck.passed).toBe(true);

    // 2. Start redis_cache_unavailable -> customer CRM continues falling back cleanly to PostgreSQL
    const cacheStart = await request(app)
      .post('/api/v1/platform/fault-experiments/redis_cache_unavailable/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 20, parameters: { mode: 'short_circuit' } });
    expect(cacheStart.status).toBe(201);
    const cacheRunId = cacheStart.body.data.id as string;

    const customerRes = await request(app)
      .get(`/api/v1/customers/${acmeCustomerId}`)
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(customerRes.status).toBe(200);
    expect(customerRes.body.data.id).toBe(acmeCustomerId);

    const metricsRes = await request(app).get('/metrics');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.text).toContain('opspulse_cache_operations_total{outcome="fallback"');
    expect(metricsRes.text).toContain('opspulse_fault_injections_total{experiment="redis_cache_unavailable"');

    const cacheStop = await request(app)
      .post(`/api/v1/platform/fault-experiments/${cacheRunId}/stop`)
      .set('Authorization', `Bearer ${platformToken}`)
      .send({});
    expect(cacheStop.status).toBe(200);
    expect(cacheStop.body.data.resultSummary.recoveryCheck.deltas.cacheErrors).toBeGreaterThanOrEqual(1);

    // Check run detail & audit records
    const detailRes = await request(app)
      .get(`/api/v1/platform/fault-experiments/runs/${latencyRunId}`)
      .set('Authorization', `Bearer ${platformToken}`);
    expect(detailRes.status).toBe(200);
    const auditActions = (detailRes.body.data.audits as Array<{ action: string }>).map((a) => a.action);
    expect(auditActions).toContain('fault.experiment_started');
    expect(auditActions).toContain('fault.experiment_stopped');
    expect(auditActions).toContain('fault.experiment_verified');
  });

  it('handles automatic expiry and emergency kill switch cleanly', async () => {
    await cleanRuntimeFaults();

    // 1. Automatic expiry test
    const startExp = await request(app)
      .post('/api/v1/platform/fault-experiments/db_query_delay/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 10, parameters: { delayMs: 80 } });
    expect(startExp.status).toBe(201);
    const expRunId = startExp.body.data.id as string;

    // Simulate elapsed expiry deadline in DB and verify sweeper transitions RUNNING -> EXPIRED
    await prisma.faultExperimentRun.update({
      where: { id: expRunId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const runCheck = await request(app)
      .get(`/api/v1/platform/fault-experiments/runs/${expRunId}`)
      .set('Authorization', `Bearer ${platformToken}`);
    expect(runCheck.status).toBe(200);
    expect(runCheck.body.data.run.status).toBe('EXPIRED');
    expect(faultRuntime.getActiveFault('db_query_delay')).toBeNull();

    // 2. Emergency kill switch terminates active run and locks new starts until cleared
    const startKs = await request(app)
      .post('/api/v1/platform/fault-experiments/notification_provider_degraded/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 30, parameters: { failureRatePercent: 50 } });
    expect(startKs.status).toBe(201);

    const activateKs = await request(app)
      .post('/api/v1/platform/fault-experiments/kill-switch')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ active: true, reason: 'Phase 6 emergency lock verification' });
    expect(activateKs.status).toBe(200);
    expect(activateKs.body.data.killSwitch.active).toBe(true);
    expect(activateKs.body.data.stoppedActiveRuns).toBeGreaterThanOrEqual(1);
    expect(faultRuntime.getActiveFaults()).toHaveLength(0);

    const blockedStart = await request(app)
      .post('/api/v1/platform/fault-experiments/redis_cache_unavailable/start')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ durationSeconds: 15 });
    expect(blockedStart.status).toBe(403);
    expect(blockedStart.body.error.code).toBe('FAULT_INJECTION_KILL_SWITCH_ACTIVE');

    const clearKs = await request(app)
      .post('/api/v1/platform/fault-experiments/kill-switch')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({ active: false, reason: 'Lock verification cleared' });
    expect(clearKs.status).toBe(200);
    expect(clearKs.body.data.killSwitch.active).toBe(false);
  });
});
