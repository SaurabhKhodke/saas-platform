import { execSync, spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnvConfig, resolveAllowedSimulationTargetUrl } from '@opspulse/config';
import { executeSimulationRun } from './engine.js';
import { disconnectDatabase, prisma } from './prisma.js';
import { assertAllowedRequestUrl } from './safety.js';
import { computeTargetRpsAtElapsed, pickWeightedKey } from './traffic-profiles.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

const TEST_API_PORT = 4199;
const TEST_API_BASE_URL = `http://127.0.0.1:${TEST_API_PORT}`;

async function waitForHealth(url: string, timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health/live`);
      if (res.ok) return;
    } catch {
      // Wait for startup
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Test API server at ${url} did not become ready within ${timeoutMs}ms`);
}

describe('Phase 4: Customer Simulation Engine', () => {
  let apiProcess: ChildProcess | null = null;
  let platformAdminId = '';

  const testConfig = parseEnvConfig({
    ...process.env,
    NODE_ENV: 'test',
    DEPLOY_ENVIRONMENT: 'local',
    SIMULATION_ENABLED: 'true',
    SIMULATION_GLOBAL_KILL_SWITCH: 'false',
    API_BASE_URL: TEST_API_BASE_URL,
  });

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

    const platformAdmin = await prisma.user.findUniqueOrThrow({
      where: { email: 'platform.admin@opspulse.local' },
      select: { id: true },
    });
    platformAdminId = platformAdmin.id;

    apiProcess = spawn('./node_modules/.bin/tsx', ['apps/api/src/server.ts'], {
      cwd: repoRoot,
      stdio: 'pipe',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DEPLOY_ENVIRONMENT: 'local',
        PORT: String(TEST_API_PORT),
        API_BASE_URL: TEST_API_BASE_URL,
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL,
        REDIS_URL: process.env.TEST_REDIS_URL ?? process.env.REDIS_URL,
        SIMULATION_ENABLED: 'true',
      },
    });

    await waitForHealth(TEST_API_BASE_URL);
  });

  afterAll(async () => {
    if (apiProcess && apiProcess.exitCode === null) {
      apiProcess.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (apiProcess && apiProcess.exitCode === null) {
            apiProcess.kill('SIGKILL');
          }
          resolve();
        }, 4000);
        apiProcess?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    await disconnectDatabase();
  });

  describe('Safety Guards & Traffic Profiles', () => {
    it('blocks production target, external hosts, and cross-origin request URLs', () => {
      const prodCfg = parseEnvConfig({
        ...process.env,
        DEPLOY_ENVIRONMENT: 'production',
        SIMULATION_ENABLED: 'true',
      });
      expect(() => resolveAllowedSimulationTargetUrl(prodCfg)).toThrow(/production/i);

      const externalCfg = parseEnvConfig({
        ...process.env,
        DEPLOY_ENVIRONMENT: 'local',
        SIMULATION_ENABLED: 'true',
        API_BASE_URL: 'https://thirdparty.example.com',
      });
      expect(() => resolveAllowedSimulationTargetUrl(externalCfg)).toThrow(/SIMULATION_ALLOWED_HOSTS/);

      expect(() =>
        assertAllowedRequestUrl(
          'http://127.0.0.1:4199',
          'https://attacker.example.com/steal',
          ['localhost', '127.0.0.1'],
        ),
      ).toThrow(/cross-origin/i);
    });

    it('computes bounded RPS rates for all traffic profiles and weighted selections', () => {
      expect(
        computeTargetRpsAtElapsed({
          profile: 'STEADY',
          targetRps: 20,
          rampUpSeconds: 0,
          durationSeconds: 20,
          elapsedSeconds: 5,
        }),
      ).toBe(20);

      expect(
        computeTargetRpsAtElapsed({
          profile: 'RAMP_UP',
          targetRps: 50,
          rampUpSeconds: 10,
          durationSeconds: 20,
          elapsedSeconds: 0,
        }),
      ).toBe(10);

      expect(
        computeTargetRpsAtElapsed({
          profile: 'SPIKE',
          targetRps: 40,
          rampUpSeconds: 0,
          durationSeconds: 10,
          elapsedSeconds: 5,
        }),
      ).toBe(40);

      expect(
        computeTargetRpsAtElapsed({
          profile: 'SOAK',
          targetRps: 40,
          rampUpSeconds: 0,
          durationSeconds: 20,
          elapsedSeconds: 10,
        }),
      ).toBe(30);

      expect(
        pickWeightedKey({ ticket_lifecycle: 100, read_heavy_crm: 0 }, 'read_heavy_crm', () => 0.5),
      ).toBe('ticket_lifecycle');
    });
  });

  describe('Real Multi-Step HTTP Simulation & Cancellation', () => {
    it('executes ticket_lifecycle & retry journeys through live HTTP API and persists correlated telemetry', async () => {
      const run = await prisma.simulationRun.create({
        data: {
          initiatedByUserId: platformAdminId,
          environment: 'local',
          name: 'Simulator Integration Test Run',
          scenario: 'ticket_lifecycle',
          status: 'QUEUED',
          trafficProfile: 'RAMP_UP',
          virtualUsers: 3,
          targetRps: 8,
          rampUpSeconds: 2,
          durationSeconds: 5,
          personaMix: {
            normal_customer: 20,
            active_customer: 40,
            high_volume_customer: 0,
            retry_prone_client: 40,
            enterprise_tenant: 0,
            read_heavy_customer: 0,
          },
          config: {
            tenantCount: 1,
            customerCount: 4,
            scenarioMix: {
              ticket_lifecycle: 100,
              customer_onboarding: 0,
              read_heavy_crm: 0,
              support_burst: 0,
              notification_workload: 0,
              sla_workload: 0,
              mixed_production: 0,
            },
          },
          isSeededDemo: false,
        },
      });

      const status = await executeSimulationRun({
        runId: run.id,
        config: testConfig,
      });

      expect(status).toBe('COMPLETED');

      const completed = await prisma.simulationRun.findUniqueOrThrow({
        where: { id: run.id },
        include: { requests: true },
      });

      expect(completed.status).toBe('COMPLETED');
      expect(completed.attemptedCount).toBeGreaterThan(0);
      expect(completed.succeededCount).toBeGreaterThan(0);
      expect(completed.failedCount).toBe(0);
      expect(completed.endedAt).not.toBeNull();
      expect(completed.requests.length).toBeGreaterThan(0);

      const sample = completed.requests[0]!;
      expect(sample.requestId).toBeTruthy();
      expect(sample.correlationId).toMatch(/^sim-/);
      expect(sample.traceId).toMatch(/^[0-9a-f]{32}$/);

      // Verify synthetic tenant ticket & correlated outbox event were created via real API logic
      const correlatedOutbox = await prisma.outboxEvent.findFirst({
        where: { correlationId: { startsWith: `sim-${run.id.slice(0, 8)}` } },
      });
      expect(correlatedOutbox).not.toBeNull();
    });

    it('cancels cleanly when aborted mid-run without leaving orphaned state', async () => {
      const run = await prisma.simulationRun.create({
        data: {
          initiatedByUserId: platformAdminId,
          environment: 'local',
          name: 'Simulator Mid-Run Stop Test',
          scenario: 'read_heavy_crm',
          status: 'QUEUED',
          trafficProfile: 'STEADY',
          virtualUsers: 2,
          targetRps: 6,
          rampUpSeconds: 0,
          durationSeconds: 15,
          personaMix: {
            normal_customer: 0,
            active_customer: 0,
            high_volume_customer: 0,
            retry_prone_client: 0,
            enterprise_tenant: 0,
            read_heavy_customer: 100,
          },
          config: {
            tenantCount: 1,
            customerCount: 2,
            scenarioMix: {
              ticket_lifecycle: 0,
              customer_onboarding: 0,
              read_heavy_crm: 100,
              support_burst: 0,
              notification_workload: 0,
              sla_workload: 0,
              mixed_production: 0,
            },
          },
          isSeededDemo: false,
        },
      });

      const stopTimer = setTimeout(() => {
        void (async () => {
          await prisma.simulationRun.update({
            where: { id: run.id },
            data: { status: 'STOPPING', stopReason: 'Aborted by test harness' },
          });
        })();
      }, 1800);

      try {
        const status = await executeSimulationRun({
          runId: run.id,
          config: testConfig,
        });
        expect(status).toBe('CANCELLED');
      } finally {
        clearTimeout(stopTimer);
      }

      const stopped = await prisma.simulationRun.findUniqueOrThrow({ where: { id: run.id } });
      expect(stopped.status).toBe('CANCELLED');
      expect(stopped.stopReason).toBe('Aborted by test harness');
      expect(stopped.endedAt).not.toBeNull();
    });
  });
});
