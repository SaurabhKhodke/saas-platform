import { execSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { disconnectRedis } from '../infrastructure/cache/redis.js';
import { disconnectDatabase, prisma } from '../infrastructure/database/prisma.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'OpsPulse!Dev2026';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('Phase 5: OpenTelemetry Tracing, Prometheus Metrics, SSE Stream & System Analytics', () => {
  const app = createApp();
  let platformToken = '';
  let acmeAdminToken = '';
  let acmeCustomerId = '';
  let acmeTicketId = '';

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
    const [cust, ticket] = await Promise.all([
      prisma.customer.findFirstOrThrow({ where: { tenantId: acme.id } }),
      prisma.ticket.findFirstOrThrow({ where: { tenantId: acme.id } }),
    ]);
    acmeCustomerId = cust.id;
    acmeTicketId = ticket.id;
  });

  afterAll(async () => {
    await disconnectRedis();
    await disconnectDatabase();
  });

  it('exposes bounded-cardinality Prometheus metrics without raw UUIDs in labels', async () => {
    const getTicketRes = await request(app)
      .get(`/api/v1/tickets/${acmeTicketId}`)
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(getTicketRes.status).toBe(200);

    const custRes = await request(app)
      .get(`/api/v1/customers/${acmeCustomerId}`)
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(custRes.status).toBe(200);

    const metricsRes = await request(app).get('/metrics');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.text).toContain('opspulse_http_requests_total');
    expect(metricsRes.text).toContain('opspulse_http_request_duration_ms_bucket');
    expect(metricsRes.text).toContain('opspulse_db_queries_total');
    expect(metricsRes.text).toContain('nodejs_heap_size_used_bytes');
    expect(metricsRes.text).not.toContain(acmeTicketId);
    expect(metricsRes.text).not.toContain(acmeCustomerId);
  });

  it('continues W3C traceparent through API -> PostgreSQL -> OutboxEvent and exposes correlated live trace detail', async () => {
    const incomingTraceId = randomBytes(16).toString('hex');
    const incomingSpanId = randomBytes(8).toString('hex');
    const incomingTraceparent = `00-${incomingTraceId}-${incomingSpanId}-01`;
    const corrId = `obs-corr-${randomUUID().slice(0, 8)}`;

    const createRes = await request(app)
      .post('/api/v1/tickets')
      .set('Authorization', `Bearer ${acmeAdminToken}`)
      .set('traceparent', incomingTraceparent)
      .set('X-Correlation-Id', corrId)
      .send({
        customerId: acmeCustomerId,
        subject: 'Phase 5 Distributed Trace Propagation Check',
        description: 'Ensures W3C traceparent flows through API middleware to outbox envelope.',
        priority: 'HIGH',
        category: 'Observability',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.headers['x-trace-id']).toBe(incomingTraceId);

    const outbox = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: createRes.body.data.id as string },
    });
    expect(outbox.correlationId).toBe(corrId);
    expect(outbox.causationId).toContain(incomingTraceId);
    const envelope = outbox.payload as { traceparent?: string };
    expect(envelope.traceparent).toContain(incomingTraceId);

    // Wait briefly for fire-and-forget live telemetry buffer publish
    await new Promise((r) => setTimeout(r, 150));

    const tracesRes = await request(app)
      .get('/api/v1/platform/telemetry/traces')
      .set('Authorization', `Bearer ${platformToken}`);
    expect(tracesRes.status).toBe(200);

    const traces = tracesRes.body.data.traces as Array<{
      traceId: string;
      correlationId: string;
      routeTemplate: string;
      stages: Array<{ component: string }>;
    }>;
    const matched = traces.find((t) => t.traceId === incomingTraceId);
    expect(matched).toBeDefined();
    expect(matched?.correlationId).toBe(corrId);
    expect(matched?.routeTemplate).toBe('/api/v1/tickets');
    expect(matched?.stages.some((s) => s.component === 'postgres')).toBe(true);
    expect(JSON.stringify(matched)).not.toContain('Bearer ');
    expect(JSON.stringify(matched)).not.toContain(DEMO_PASSWORD);
  });

  it('enforces Super Admin RBAC and serves live SSE stream + measured System Analytics', async () => {
    const forbiddenAnalytics = await request(app)
      .get('/api/v1/platform/analytics')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(forbiddenAnalytics.status).toBe(403);

    const forbiddenStream = await request(app)
      .get('/api/v1/platform/telemetry/stream')
      .set('Authorization', `Bearer ${acmeAdminToken}`);
    expect(forbiddenStream.status).toBe(403);

    const analyticsRes = await request(app)
      .get('/api/v1/platform/analytics')
      .set('Authorization', `Bearer ${platformToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.api.totalRequestsRecorded).toBeGreaterThan(0);
    expect(analyticsRes.body.data.nodeRuntime.heapUsedBytes).toBeGreaterThan(0);
    expect(analyticsRes.body.data.business.totalTenants).toBeGreaterThan(0);

    // Verify SSE handshake + initial event payload over real HTTP socket
    const server = app.listen(0);
    try {
      const port = (server.address() as AddressInfo).port;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/platform/telemetry/stream`, {
        headers: { Authorization: `Bearer ${platformToken}` },
        signal: controller.signal,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let text = '';
      while (!text.includes('\n\n')) {
        const nextChunk = await reader.read();
        if (nextChunk.done) break;
        text += decoder.decode(nextChunk.value, { stream: true });
      }
      text += decoder.decode();
      expect(text).toContain('event: init');
      expect(text).toContain('apiMetrics');
      clearTimeout(timer);
      controller.abort();
      await reader.cancel().catch(() => undefined);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
