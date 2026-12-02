import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { resetConfigForTests } from '../config/env.js';
import { disconnectRedis } from '../infrastructure/cache/redis.js';
import { disconnectDatabase, prisma } from '../infrastructure/database/prisma.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'OpsPulse!Dev2026';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 7: Deployments Metadata & Release Audit API', () => {
  const originalDeployEnv = process.env.DEPLOY_ENVIRONMENT;
  const originalImageTag = process.env.IMAGE_TAG;
  const originalCommitSha = process.env.GIT_COMMIT_SHA;

  let app = createApp();
  let platformToken = '';
  let acmeAdminToken = '';

  beforeAll(async () => {
    process.env.DEPLOY_ENVIRONMENT = 'local';
    process.env.IMAGE_TAG = 'sha-test1234';
    process.env.GIT_COMMIT_SHA = 'test1234abcdef';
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
    process.env.IMAGE_TAG = originalImageTag;
    process.env.GIT_COMMIT_SHA = originalCommitSha;
    resetConfigForTests();
    await disconnectRedis();
    await disconnectDatabase();
  });

  it('denies tenant users access to platform deployment metadata endpoints', async () => {
    const getForbidden = await request(app)
      .get('/api/v1/platform/deployments')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(getForbidden.status).toBe(403);

    const postForbidden = await request(app)
      .post('/api/v1/platform/deployments')
      .set('Authorization', `Bearer ${acmeAdminToken}`)
      .send({ commitSha: 'abcd1234', imageTag: 'sha-abcd1234' });
    expect(postForbidden.status).toBe(403);
  });

  it('returns active release metadata, rejects mutable latest tags, and records audited releases', async () => {
    const listRes = await request(app)
      .get('/api/v1/platform/deployments')
      .set('Authorization', `Bearer ${platformToken}`);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.current.imageTag).toBe('sha-test1234');
    expect(listRes.body.data.current.commitSha).toBe('test1234abcdef');
    expect(listRes.body.data.branches).toEqual({
      integrationBranch: 'development',
      releaseBranch: 'master',
    });
    expect(listRes.body.data.history.length).toBeGreaterThanOrEqual(1);

    // Reject mutable ':latest' tag cleanly
    const latestRes = await request(app)
      .post('/api/v1/platform/deployments')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        environment: 'staging',
        commitSha: 'abcd1234ef56',
        imageTag: 'latest',
      });
    expect(latestRes.status).toBe(400);

    // Record valid pinned SHA release
    const createRes = await request(app)
      .post('/api/v1/platform/deployments')
      .set('Authorization', `Bearer ${platformToken}`)
      .send({
        environment: 'staging',
        commitSha: 'abcd1234ef56',
        imageRegistry: 'iad.ocir.io/tenancy/opspulse',
        imageTag: 'sha-abcd1234ef56',
        imageDigest: 'sha256:0123456789abcdef',
        status: 'SUCCEEDED',
        smokeTestPassed: true,
        notes: 'Phase 7 release audit integration check',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.imageTag).toBe('sha-abcd1234ef56');

    const audit = await prisma.auditLog.findFirst({
      where: {
        action: 'platform.deployment_recorded',
        resourceId: createRes.body.data.id,
      },
    });
    expect(audit).not.toBeNull();
  });
});
