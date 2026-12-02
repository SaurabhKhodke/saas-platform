import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { TelemetrySpanStage, TelemetryTraceStageEvent } from '@opspulse/shared-types';
import {
  getActiveTraceId,
  getActiveTraceparent,
  getServiceMetrics,
  initTracing,
  LokiLogShipper,
  normalizeRouteTemplate,
  publishLiveTelemetryEvent,
  publishVisualizerBatch,
  shutdownTracing,
  startHttpServerSpan,
  type PublishVisualizerInput,
} from '@opspulse/telemetry';
import { getConfig } from '../../config/env.js';
import { ensureCacheRedisConnected } from '../cache/redis.js';

interface TelemetryAsyncContext {
  stages: TelemetrySpanStage[];
  requestId: string;
  correlationId: string;
  traceId: string;
}

const stageStorage = new AsyncLocalStorage<TelemetryAsyncContext>();

let lokiShipper: LokiLogShipper | null = null;
let initialized = false;

export const apiMetrics = getServiceMetrics('opspulse-api');

export function ensureApiTelemetryInitialized(): void {
  if (initialized) return;
  initialized = true;

  const config = getConfig();
  initTracing({
    serviceName: config.OTEL_SERVICE_NAME || 'opspulse-api',
    environment: config.DEPLOY_ENVIRONMENT,
    otelEnabled: config.OTEL_ENABLED,
    otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });

  if (config.LOKI_URL && config.NODE_ENV !== 'test') {
    lokiShipper = new LokiLogShipper({
      lokiBaseUrl: config.LOKI_URL,
      serviceName: config.OTEL_SERVICE_NAME || 'opspulse-api',
      environment: config.DEPLOY_ENVIRONMENT,
    });
  }
}

export async function shutdownApiTelemetry(): Promise<void> {
  if (lokiShipper) {
    await lokiShipper.close().catch(() => undefined);
    lokiShipper = null;
  }
  await shutdownTracing();
}

export function recordActiveRequestStage(stage: TelemetrySpanStage): void {
  const store = stageStorage.getStore();
  if (!store) return;
  if (store.stages.length < 30) {
    store.stages.push(stage);
  }
}

export function getTelemetryTraceContext(): {
  traceId: string | undefined;
  traceparent: string | undefined;
} {
  return {
    traceId: getActiveTraceId() ?? stageStorage.getStore()?.traceId,
    traceparent: getActiveTraceparent(),
  };
}

export function getTelemetryCorrelationContext(): {
  traceId: string;
  requestId: string;
  correlationId: string;
} {
  const store = stageStorage.getStore();
  const requestId = store?.requestId ?? randomUUID();
  return {
    traceId: getActiveTraceId() ?? store?.traceId ?? randomBytes(16).toString('hex'),
    requestId,
    correlationId: store?.correlationId ?? requestId,
  };
}

function getTenantSafeRef(req: Request): string | undefined {
  if (!req.auth) return undefined;
  if (req.auth.tenantId) return `tid:${req.auth.tenantId.slice(0, 8)}`;
  return req.auth.scope === 'PLATFORM' ? 'platform' : undefined;
}

export function telemetryMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  ensureApiTelemetryInitialized();

  // Do not pollute request telemetry or Live Traffic UI with scrapes, liveness probes, or SSE connections
  if (
    req.path === '/metrics' ||
    req.path === '/health/live' ||
    req.path.endsWith('/telemetry/stream') ||
    req.path.endsWith('/visualizer/stream') ||
    req.path.endsWith('/visualizer/state')
  ) {
    next();
    return;
  }

  const startedAt = performance.now();
  const startedIso = new Date().toISOString();
  const initialTemplate = normalizeRouteTemplate(req.originalUrl || req.path);
  const httpSpan = startHttpServerSpan({
    method: req.method,
    initialRoute: initialTemplate,
    headers: req.headers as Record<string, unknown>,
    serviceName: 'opspulse-api',
  });

  const traceId = httpSpan.traceId;
  const reqId = (res.locals.requestId as string | undefined) ?? randomUUID();
  const corrId = (res.locals.correlationId as string | undefined) ?? reqId;
  res.locals.traceId = traceId;
  res.setHeader('X-Trace-Id', traceId);

  apiMetrics.incrementActiveRequest();

  let finished = false;
  const finalizeTelemetry = () => {
    if (finished) return;
    finished = true;
    apiMetrics.decrementActiveRequest();

    const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
    const routePath =
      req.route && typeof (req.route as { path?: unknown }).path === 'string'
        ? `${req.baseUrl}${(req.route as { path: string }).path}`
        : req.originalUrl || req.path;
    const routeTemplate = normalizeRouteTemplate(routePath);
    const statusCode = res.statusCode || 500;
    const outcome: TelemetryTraceStageEvent['outcome'] =
      statusCode >= 400 ? 'ERROR' : 'SUCCESS';

    httpSpan.finish({ routeTemplate, statusCode });

    apiMetrics.recordHttpRequest({
      method: req.method,
      routeTemplate,
      statusCode,
      durationMs,
    });

    const requestId = (res.locals.requestId as string | undefined) ?? reqId;
    const correlationId = (res.locals.correlationId as string | undefined) ?? corrId;
    const simulationRunId = res.locals.simulationRunId as string | undefined;
    const stages = stageStorage.getStore()?.stages ?? [];

    const httpRootStage: TelemetrySpanStage = {
      stage: 'api.http',
      component: 'api',
      operation: `${req.method} ${routeTemplate}`,
      durationMs: Math.round(durationMs * 10) / 10,
      status: statusCode >= 400 ? 'error' : 'ok',
      startedAt: startedIso,
      safeDetail: `HTTP ${statusCode}`,
    };

    const telemetryEvent: TelemetryTraceStageEvent = {
      id: randomUUID(),
      traceId,
      requestId,
      correlationId,
      ...(simulationRunId ? { simulationRunId } : {}),
      timestamp: startedIso,
      component: 'api',
      stage: 'api.http',
      method: req.method,
      routeTemplate,
      tenantRef: getTenantSafeRef(req),
      statusCode,
      outcome,
      durationMs: Math.round(durationMs * 10) / 10,
      ...(statusCode >= 400
        ? {
            errorCategory:
              statusCode === 429
                ? 'RATE_LIMITED'
                : statusCode >= 500
                  ? 'SERVER_ERROR'
                  : 'CLIENT_ERROR',
            safeErrorSummary: `HTTP ${statusCode} on ${routeTemplate}`,
          }
        : {}),
      spans: [httpRootStage, ...stages],
    };

    if (lokiShipper) {
      lokiShipper.enqueue({
        level: statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info',
        message: `${req.method} ${routeTemplate} -> ${statusCode}`,
        fields: {
          requestId,
          correlationId,
          traceId,
          ...(simulationRunId ? { simulationRunId } : {}),
          method: req.method,
          routeTemplate,
          statusCode,
          durationMs,
        },
      });
    }

    void ensureCacheRedisConnected().then((redis) => {
      const apiVisualizerEvents: PublishVisualizerInput[] = [];
      if (
        !routeTemplate.includes('/platform/visualizer') &&
        !routeTemplate.includes('/platform/infrastructure') &&
        !routeTemplate.includes('/platform/queues') &&
        !routeTemplate.includes('/platform/analytics')
      ) {
        const operationId = requestId;
        const visStatus = statusCode >= 400 ? 'error' : 'success';
        const summaryLabel = `${req.method} ${routeTemplate}`;
        apiVisualizerEvents.push(
          {
            traceId,
            correlationId,
            technology: 'api',
            eventType: 'api.request_received',
            timestamp: startedIso,
            source: 'client',
            destination: 'api-server',
            operationId,
            status: 'processing',
            label: summaryLabel,
            metadata: {
              method: req.method,
              routeTemplate,
              tenantRef: getTenantSafeRef(req) ?? 'anonymous',
            },
          },
          {
            traceId,
            correlationId,
            technology: 'api',
            eventType: statusCode >= 400 ? 'api.request_failed' : 'api.response_sent',
            source: 'api-server',
            destination: 'client',
            operationId,
            status: visStatus,
            durationMs: Math.round(durationMs * 10) / 10,
            label: `${summaryLabel} -> ${statusCode}`,
            metadata: {
              method: req.method,
              routeTemplate,
              statusCode,
              tenantRef: getTenantSafeRef(req) ?? 'anonymous',
            },
          },
        );
      }

      return Promise.all([
        publishLiveTelemetryEvent(telemetryEvent, redis),
        publishVisualizerBatch(apiVisualizerEvents, redis),
      ]);
    });
  };

  res.once('finish', finalizeTelemetry);
  res.once('close', finalizeTelemetry);

  httpSpan.runWithSpanContext(() => {
    stageStorage.run(
      {
        stages: [],
        requestId: reqId,
        correlationId: corrId,
        traceId,
      },
      () => {
        next();
      },
    );
  });
}
