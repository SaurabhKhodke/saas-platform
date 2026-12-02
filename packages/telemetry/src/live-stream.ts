import { EventEmitter } from 'node:events';
import { redactSensitiveFields } from '@opspulse/config';
import {
  REDIS_TELEMETRY_KEYS,
  type TelemetrySpanStage,
  type TelemetryTraceStageEvent,
} from '@opspulse/shared-types';
import type { Redis } from 'ioredis';

const localRecentBuffer: TelemetryTraceStageEvent[] = [];
const localEmitter = new EventEmitter();
localEmitter.setMaxListeners(50);

export function subscribeLocalTelemetryEvents(
  listener: (event: TelemetryTraceStageEvent) => void,
): () => void {
  localEmitter.on('trace', listener);
  return () => {
    localEmitter.off('trace', listener);
  };
}

function pushLocalBuffer(event: TelemetryTraceStageEvent): void {
  localRecentBuffer.unshift(event);
  if (localRecentBuffer.length > REDIS_TELEMETRY_KEYS.MAX_RECENT_EVENTS) {
    localRecentBuffer.length = REDIS_TELEMETRY_KEYS.MAX_RECENT_EVENTS;
  }
  localEmitter.emit('trace', event);
}

export async function publishLiveTelemetryEvent(
  event: TelemetryTraceStageEvent,
  redis?: Redis | null,
): Promise<void> {
  const sanitized = redactSensitiveFields(event);
  pushLocalBuffer(sanitized);

  if (!redis || redis.status !== 'ready') {
    return;
  }

  const serialized = JSON.stringify(sanitized);
  try {
    await Promise.all([
      redis.lpush(REDIS_TELEMETRY_KEYS.RECENT_TRACES, serialized),
      redis.ltrim(
        REDIS_TELEMETRY_KEYS.RECENT_TRACES,
        0,
        REDIS_TELEMETRY_KEYS.MAX_RECENT_EVENTS - 1,
      ),
      redis.publish(REDIS_TELEMETRY_KEYS.LIVE_CHANNEL, serialized),
    ]);
  } catch {
    // Non-blocking: live telemetry never crashes business workflows
  }
}

export async function readRecentLiveTelemetryEvents(
  redis?: Redis | null,
  limit = 160,
): Promise<TelemetryTraceStageEvent[]> {
  if (redis && redis.status === 'ready') {
    try {
      const rawList = await redis.lrange(
        REDIS_TELEMETRY_KEYS.RECENT_TRACES,
        0,
        Math.max(0, limit - 1),
      );
      if (rawList.length > 0) {
        const parsed: TelemetryTraceStageEvent[] = [];
        for (const row of rawList) {
          try {
            parsed.push(JSON.parse(row) as TelemetryTraceStageEvent);
          } catch {
            // Skip malformed entry
          }
        }
        return parsed;
      }
    } catch {
      // Fallback to in-process ring buffer below
    }
  }
  return localRecentBuffer.slice(0, limit);
}

export interface CorrelatedTraceFlow {
  traceId: string;
  requestId: string;
  correlationId: string;
  simulationRunId?: string;
  timestamp: string;
  method: string;
  routeTemplate: string;
  tenantRef?: string;
  statusCode: number;
  outcome: 'SUCCESS' | 'ERROR' | 'RETRIED' | 'DEAD_LETTERED';
  totalDurationMs: number;
  retryCount: number;
  brokerOrQueueSummary: string[];
  errorCategory?: string;
  safeErrorSummary?: string;
  stages: TelemetrySpanStage[];
}

export function aggregateCorrelatedTraces(
  events: readonly TelemetryTraceStageEvent[],
): CorrelatedTraceFlow[] {
  const byTrace = new Map<string, TelemetryTraceStageEvent[]>();
  for (const ev of events) {
    const key = ev.traceId || ev.correlationId || ev.requestId;
    const list = byTrace.get(key) ?? [];
    list.push(ev);
    byTrace.set(key, list);
  }

  const summaries: CorrelatedTraceFlow[] = [];
  for (const [traceId, group] of byTrace.entries()) {
    const sorted = [...group].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    );
    const apiRoot = sorted.find((e) => e.component === 'api') ?? sorted[0]!;
    const allStages: TelemetrySpanStage[] = [];
    const brokers = new Set<string>();
    let retryCount = 0;
    let overallOutcome = apiRoot.outcome;
    let errorCategory = apiRoot.errorCategory;
    let safeErrorSummary = apiRoot.safeErrorSummary;

    for (const ev of sorted) {
      if (ev.brokerOrQueue) brokers.add(ev.brokerOrQueue);
      if (typeof ev.retryCount === 'number' && ev.retryCount > retryCount) {
        retryCount = ev.retryCount;
      }
      if (ev.outcome === 'ERROR' || ev.outcome === 'DEAD_LETTERED') {
        overallOutcome = ev.outcome;
        errorCategory = errorCategory ?? ev.errorCategory;
        safeErrorSummary = safeErrorSummary ?? ev.safeErrorSummary;
      }
      if (Array.isArray(ev.spans) && ev.spans.length > 0) {
        allStages.push(...ev.spans);
      } else {
        allStages.push({
          stage: ev.stage,
          component: ev.component,
          operation: ev.routeTemplate ? `${ev.method ?? ''} ${ev.routeTemplate}`.trim() : ev.stage,
          durationMs: ev.durationMs,
          status: ev.outcome === 'ERROR' || ev.outcome === 'DEAD_LETTERED' ? 'error' : 'ok',
          retryCount: ev.retryCount,
          brokerOrQueue: ev.brokerOrQueue,
          startedAt: ev.timestamp,
        });
      }
    }

    const totalDuration = sorted.reduce(
      (max, e) => (e.component === 'api' ? Math.max(max, e.durationMs) : max),
      apiRoot.durationMs,
    );

    summaries.push({
      traceId,
      requestId: apiRoot.requestId,
      correlationId: apiRoot.correlationId,
      simulationRunId: sorted.find((e) => e.simulationRunId)?.simulationRunId,
      timestamp: apiRoot.timestamp,
      method: apiRoot.method ?? 'ASYNC',
      routeTemplate: apiRoot.routeTemplate ?? apiRoot.stage,
      tenantRef: sorted.find((e) => e.tenantRef)?.tenantRef,
      statusCode: apiRoot.statusCode ?? (overallOutcome === 'ERROR' ? 500 : 200),
      outcome: overallOutcome,
      totalDurationMs: totalDuration,
      retryCount,
      brokerOrQueueSummary: [...brokers],
      errorCategory,
      safeErrorSummary,
      stages: allStages,
    });
  }

  return summaries.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
}
