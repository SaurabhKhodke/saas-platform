import { trace } from '@opentelemetry/api';
import { describe, expect, it } from 'vitest';
import { faultRuntime } from './fault-runtime.js';
import { aggregateCorrelatedTraces } from './live-stream.js';
import { normalizeRouteTemplate, OpsPulseMetrics } from './metrics.js';
import {
  createTraceparentHeader,
  extractContextFromHeaders,
  initTracing,
  withSpan,
} from './tracing.js';

describe('@opspulse/telemetry', () => {
  it('normalizes UUIDs and numeric IDs to bounded route templates and prevents Prometheus high-cardinality labels', async () => {
    const metrics = new OpsPulseMetrics('opspulse-test');
    try {
      expect(
        normalizeRouteTemplate('/api/v1/tickets/550e8400-e29b-41d4-a716-446655440000/comments?foo=bar'),
      ).toBe('/api/v1/tickets/:id/comments');
      expect(normalizeRouteTemplate('/api/v1/customers/42/activity')).toBe(
        '/api/v1/customers/:id/activity',
      );

      metrics.recordHttpRequest({
        method: 'GET',
        routeTemplate: '/api/v1/tickets/550e8400-e29b-41d4-a716-446655440000',
        statusCode: 200,
        durationMs: 14,
      });

      const promOutput = await metrics.renderPrometheusMetrics();
      expect(promOutput).toContain('route="/api/v1/tickets/:id"');
      expect(promOutput).not.toContain('550e8400-e29b-41d4-a716-446655440000');

      const snapshot = metrics.getMeasuredApiSnapshot(60);
      expect(snapshot.windowRequestCount).toBe(1);
      expect(snapshot.latencyMs.p95).toBe(14);
    } finally {
      metrics.close();
    }
  });

  it('continues W3C traceparent context cleanly across async boundaries and correlates stages', async () => {
    initTracing({
      serviceName: 'opspulse-test',
      environment: 'test',
      otelEnabled: false,
    });

    const incomingTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const incomingTp = createTraceparentHeader(incomingTraceId);
    const parentCtx = extractContextFromHeaders({ traceparent: incomingTp });

    let childTraceId = '';
    await withSpan('test.http_handler', { parentContext: parentCtx }, async () => {
      const span = trace.getActiveSpan();
      childTraceId = span?.spanContext().traceId ?? '';
    });

    expect(childTraceId).toBe(incomingTraceId);

    const correlated = aggregateCorrelatedTraces([
      {
        id: '1',
        traceId: incomingTraceId,
        requestId: 'req-1',
        correlationId: 'corr-1',
        timestamp: '2026-11-30T12:00:00.000Z',
        component: 'api',
        stage: 'api.http',
        method: 'POST',
        routeTemplate: '/api/v1/tickets',
        statusCode: 201,
        outcome: 'SUCCESS',
        durationMs: 22,
      },
      {
        id: '2',
        traceId: incomingTraceId,
        requestId: 'req-1',
        correlationId: 'corr-1',
        timestamp: '2026-11-30T12:00:00.120Z',
        component: 'rabbitmq',
        stage: 'consumer.rabbitmq',
        brokerOrQueue: 'ticket.assignment',
        outcome: 'SUCCESS',
        durationMs: 6,
      },
    ]);

    expect(correlated).toHaveLength(1);
    expect(correlated[0]!.traceId).toBe(incomingTraceId);
    expect(correlated[0]!.brokerOrQueueSummary).toContain('ticket.assignment');
    expect(correlated[0]!.stages).toHaveLength(2);
  });

  it('enforces environment gate, auto-expiry, and kill switch on faultRuntime', async () => {
    const prevEnv = process.env.DEPLOY_ENVIRONMENT;
    const prevEnabled = process.env.FAULT_INJECTION_ENABLED;
    const prevKs = process.env.FAULT_INJECTION_GLOBAL_KILL_SWITCH;

    try {
      faultRuntime.resetForTests();
      process.env.DEPLOY_ENVIRONMENT = 'local';
      process.env.FAULT_INJECTION_ENABLED = 'true';
      process.env.FAULT_INJECTION_GLOBAL_KILL_SWITCH = 'false';

      await faultRuntime.activateFault({
        runId: '11111111-1111-4111-8111-111111111111',
        experimentKey: 'redis_cache_unavailable',
        environment: 'local',
        targetComponent: 'redis-cache',
        parameters: { mode: 'short_circuit' },
        startedAt: new Date(Date.now() - 1000).toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      expect(faultRuntime.getActiveFault('redis_cache_unavailable')?.targetComponent).toBe('redis-cache');

      // Production gate must neutralize faults immediately
      process.env.DEPLOY_ENVIRONMENT = 'production';
      expect(faultRuntime.getActiveFault('redis_cache_unavailable')).toBeNull();
      process.env.DEPLOY_ENVIRONMENT = 'local';

      // Expired faults self-prune cleanly
      await faultRuntime.activateFault({
        runId: '22222222-2222-4222-8222-222222222222',
        experimentKey: 'artificial_api_latency',
        environment: 'local',
        targetComponent: 'api-http',
        parameters: { delayMs: 250 },
        startedAt: new Date(Date.now() - 10_000).toISOString(),
        expiresAt: new Date(Date.now() - 500).toISOString(),
      });
      expect(faultRuntime.getActiveFault('artificial_api_latency')).toBeNull();

      // Kill switch clears all active faults
      await faultRuntime.setKillSwitch(true, 'Emergency stop test');
      expect(faultRuntime.getActiveFaults()).toHaveLength(0);
    } finally {
      faultRuntime.resetForTests();
      process.env.DEPLOY_ENVIRONMENT = prevEnv;
      process.env.FAULT_INJECTION_ENABLED = prevEnabled;
      process.env.FAULT_INJECTION_GLOBAL_KILL_SWITCH = prevKs;
    }
  });
});
