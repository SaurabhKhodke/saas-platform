import { randomBytes } from 'node:crypto';
import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Context,
  type Span,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  setGlobalErrorHandler,
  W3CTraceContextPropagator,
} from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  TracerProvider,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';

let activeProvider: TracerProvider | null = null;
let initializedServiceName = 'opspulse-service';
let telemetryInitialized = false;

export interface InitTracingOptions {
  serviceName: string;
  environment?: string;
  otelEnabled?: boolean;
  otlpEndpoint?: string;
}

export function initTracing(options: InitTracingOptions): void {
  if (telemetryInitialized) {
    return;
  }
  telemetryInitialized = true;
  initializedServiceName = options.serviceName;

  setGlobalErrorHandler(() => {
    // Prevent unhandled rejections if OTel Collector container is not started locally
  });

  const contextManager = new AsyncLocalStorageContextManager();
  contextManager.enable();
  context.setGlobalContextManager(contextManager);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());

  const spanProcessors: SpanProcessor[] = [];
  if (options.otelEnabled && options.otlpEndpoint) {
    const cleanBase = options.otlpEndpoint.replace(/\/+$/, '');
    const exporter = new OTLPTraceExporter({
      url: `${cleanBase}/v1/traces`,
      timeoutMillis: 2500,
    });
    spanProcessors.push(
      new BatchSpanProcessor({
        exporter,
        scheduledDelayMillis: 1000,
        maxQueueSize: 512,
        maxExportBatchSize: 128,
        exportTimeoutMillis: 2500,
      }),
    );
  }

  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: options.serviceName,
      'deployment.environment.name': options.environment ?? 'local',
    }),
    spanProcessors,
  });

  trace.setGlobalTracerProvider(provider);
  activeProvider = provider;
}

export async function shutdownTracing(): Promise<void> {
  if (!activeProvider) return;
  const provider = activeProvider;
  activeProvider = null;
  telemetryInitialized = false;

  await Promise.race([
    provider.shutdown().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 2000)),
  ]);
}

export function getTracer(scopeName = initializedServiceName) {
  return trace.getTracer(scopeName, '0.1.0');
}

export function getActiveTraceId(): string | undefined {
  const span = trace.getActiveSpan();
  const traceId = span?.spanContext().traceId;
  return traceId && !/^0+$/.test(traceId) ? traceId : undefined;
}

export function getActiveTraceparent(): string | undefined {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent;
}

export function createTraceparentHeader(
  traceId?: string,
  spanId?: string,
): string {
  const tid =
    traceId && /^[0-9a-f]{32}$/i.test(traceId)
      ? traceId.toLowerCase()
      : randomBytes(16).toString('hex');
  const sid =
    spanId && /^[0-9a-f]{16}$/i.test(spanId)
      ? spanId.toLowerCase()
      : randomBytes(8).toString('hex');
  return `00-${tid}-${sid}-01`;
}

export function injectTraceHeaders(
  headers: Record<string, string> = {},
): Record<string, string> {
  propagation.inject(context.active(), headers);
  return headers;
}

export function extractContextFromHeaders(
  headers: Record<string, unknown>,
  baseContext: Context = context.active(),
): Context {
  const normalized: Record<string, string> = {};
  for (const [key, val] of Object.entries(headers)) {
    if (typeof val === 'string') {
      normalized[key.toLowerCase()] = val;
    } else if (Buffer.isBuffer(val)) {
      normalized[key.toLowerCase()] = val.toString('utf8');
    } else if (Array.isArray(val) && typeof val[0] === 'string') {
      normalized[key.toLowerCase()] = val[0];
    }
  }
  return propagation.extract(baseContext, normalized);
}

export interface HttpSpanController {
  traceId: string;
  runWithSpanContext: (fn: () => void) => void;
  finish: (params: { routeTemplate: string; statusCode: number }) => void;
}

export function startHttpServerSpan(params: {
  method: string;
  initialRoute: string;
  headers: Record<string, unknown>;
  serviceName?: string;
}): HttpSpanController {
  const tracer = getTracer(params.serviceName ?? initializedServiceName);
  const parentCtx = extractContextFromHeaders(params.headers);
  const span = tracer.startSpan(
    `HTTP ${params.method} ${params.initialRoute}`,
    {
      kind: SpanKind.SERVER,
      attributes: {
        'http.request.method': params.method,
        'url.path': params.initialRoute,
      },
    },
    parentCtx,
  );
  const activeCtx = trace.setSpan(parentCtx, span);
  const traceId = span.spanContext().traceId;

  return {
    traceId,
    runWithSpanContext: (fn) => context.with(activeCtx, fn),
    finish: ({ routeTemplate, statusCode }) => {
      span.updateName(`HTTP ${params.method} ${routeTemplate}`);
      span.setAttribute('http.route', routeTemplate);
      span.setAttribute('http.response.status_code', statusCode);
      if (statusCode >= 500 || statusCode === 0) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${statusCode}` });
      } else {
        span.setStatus({ code: SpanStatusCode.OK });
      }
      span.end();
    },
  };
}

export interface WithSpanOptions {
  kind?: SpanKind;
  attributes?: Attributes;
  parentContext?: Context;
}

export async function withSpan<T>(
  name: string,
  options: WithSpanOptions,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  const tracer = getTracer();
  const parentCtx = options.parentContext ?? context.active();

  return tracer.startActiveSpan(
    name,
    {
      kind: options.kind ?? SpanKind.INTERNAL,
      attributes: options.attributes,
    },
    parentCtx,
    async (span) => {
      try {
        const result = await fn(span);
        span.setStatus({ code: SpanStatusCode.OK });
        return result;
      } catch (err) {
        const safeMessage =
          err instanceof Error ? err.message.slice(0, 240) : 'Span operation failed';
        span.setStatus({ code: SpanStatusCode.ERROR, message: safeMessage });
        span.recordException(err instanceof Error ? err : new Error(safeMessage));
        throw err;
      } finally {
        span.end();
      }
    },
  );
}
