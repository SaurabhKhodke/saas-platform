#!/usr/bin/env node

// Smoke test script against deployed OpsPulse web gateway or API base URL.
// Exits non-zero if any health probe, SPA load, or optional auth/deployment check fails.

const baseUrl = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
const checkWeb = process.env.SMOKE_CHECK_WEB !== 'false';
const adminEmail = process.env.SMOKE_ADMIN_EMAIL || '';
const adminPassword = process.env.SMOKE_ADMIN_PASSWORD || '';
const recordDeployment = process.env.SMOKE_RECORD_DEPLOYMENT === 'true';

async function mustOk(url, init = {}, label = url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`${label} failed with HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  console.log(`[smoke] Target base URL: ${baseUrl}`);

  if (checkWeb) {
    const nginxHealth = await mustOk(`${baseUrl}/nginx-health`, {}, 'GET /nginx-health');
    console.log(`[smoke] /nginx-health -> ${nginxHealth.status}`);

    const spa = await mustOk(`${baseUrl}/`, {}, 'GET / (SPA)');
    if (!spa.text.includes('id="root"')) {
      throw new Error('SPA HTML response did not contain expected root mount element.');
    }
    console.log(`[smoke] SPA HTML -> ${spa.status} OK`);
  }

  const live = await mustOk(`${baseUrl}/health/live`, {}, 'GET /health/live');
  console.log(`[smoke] /health/live -> ${live.status}`);

  const ready = await mustOk(`${baseUrl}/health/ready`, {}, 'GET /health/ready');
  const readyJson = JSON.parse(ready.text);
  if (readyJson.status !== 'ready') {
    throw new Error(`/health/ready reported non-ready status: ${ready.text}`);
  }
  console.log(
    `[smoke] /health/ready -> ${readyJson.status} (db=${readyJson.checks?.database}, redis=${readyJson.checks?.redis})`,
  );

  if (adminEmail && adminPassword) {
    const loginRes = await mustOk(
      `${baseUrl}/api/v1/auth/login`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: adminEmail, password: adminPassword }),
      },
      'POST /api/v1/auth/login',
    );
    const token = JSON.parse(loginRes.text).data.accessToken;
    if (!token) throw new Error('Smoke login succeeded without returning accessToken');

    const depRes = await mustOk(
      `${baseUrl}/api/v1/platform/deployments`,
      { headers: { Authorization: `Bearer ${token}` } },
      'GET /api/v1/platform/deployments',
    );
    const depData = JSON.parse(depRes.text).data;
    console.log(
      `[smoke] Platform deployments -> env=${depData.current?.environment}, tag=${depData.current?.imageTag}`,
    );

    if (recordDeployment && process.env.IMAGE_TAG && process.env.IMAGE_TAG.toLowerCase() !== 'latest') {
      await mustOk(
        `${baseUrl}/api/v1/platform/deployments`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            environment: depData.current?.environment || process.env.DEPLOY_ENVIRONMENT || 'staging',
            commitSha: process.env.GIT_COMMIT_SHA || 'smoke-verified',
            imageRegistry: process.env.OCI_REGISTRY || 'local',
            imageTag: process.env.IMAGE_TAG,
            imageDigest: process.env.IMAGE_DIGEST || null,
            status: process.env.DEPLOY_STATUS || 'SUCCEEDED',
            deployedBy: process.env.DEPLOYED_BY || 'deploy-script',
            smokeTestPassed: true,
            notes: process.env.DEPLOY_NOTES || 'Automated post-deploy health & smoke check passed.',
            healthSummary: { ready: readyJson.checks },
          }),
        },
        'POST /api/v1/platform/deployments',
      );
      console.log('[smoke] Recorded deployment metadata in PostgreSQL');
    }
  }

  console.log('[smoke] ALL SMOKE CHECKS PASSED');
}

main().catch((err) => {
  console.error('[smoke] FAILED:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
