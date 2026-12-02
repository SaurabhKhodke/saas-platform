import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { redactSensitiveFields } from '@opspulse/config';
import {
  REDIS_VISUALIZER_KEYS,
  type VisualizerEvent,
  type VisualizerEventStatus,
  type VisualizerEventTechnology,
} from '@opspulse/shared-types';
import type { Redis } from 'ioredis';

const localVisualizerBuffer: VisualizerEvent[] = [];
const localVisualizerEmitter = new EventEmitter();
localVisualizerEmitter.setMaxListeners(50);

let localSubSequence = 0;

export function nextVisualizerSequence(): number {
  localSubSequence = (localSubSequence + 1) % 1000;
  return Date.now() * 1000 + localSubSequence;
}

export function isVisualizerEnabled(): boolean {
  const envFlag = process.env.VISUALIZER_ENABLED;
  if (envFlag === 'false') return false;
  if (envFlag === 'true') return true;
  const deployEnv = (process.env.DEPLOY_ENVIRONMENT ?? 'local').toLowerCase();
  return deployEnv !== 'production';
}

export function subscribeLocalVisualizerEvents(
  listener: (event: VisualizerEvent) => void,
): () => void {
  localVisualizerEmitter.on('visualizer_event', listener);
  return () => {
    localVisualizerEmitter.off('visualizer_event', listener);
  };
}

function sanitizeMetadata(raw: Record<string, unknown>): Record<string, unknown> {
  const redacted = redactSensitiveFields(raw);
  const compact: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(redacted)) {
    if (typeof value === 'string') {
      compact[key] = value.length > 200 ? `${value.slice(0, 197)}...` : value;
    } else if (Array.isArray(value)) {
      compact[key] = value.slice(0, 12);
    } else if (value !== undefined) {
      compact[key] = value;
    }
  }
  return compact;
}

function pushLocalVisualizerBuffer(event: VisualizerEvent): void {
  localVisualizerBuffer.unshift(event);
  if (localVisualizerBuffer.length > REDIS_VISUALIZER_KEYS.MAX_RECENT_EVENTS) {
    localVisualizerBuffer.length = REDIS_VISUALIZER_KEYS.MAX_RECENT_EVENTS;
  }
  localVisualizerEmitter.emit('visualizer_event', event);
}

function enqueueRedisVisualizerWrite(
  pipeline: ReturnType<Redis['pipeline']>,
  event: VisualizerEvent,
): void {
  const serialized = JSON.stringify(event);
  const techKey = `${REDIS_VISUALIZER_KEYS.RECENT_BY_TECH_PREFIX}${event.technology}`;
  pipeline.lpush(REDIS_VISUALIZER_KEYS.RECENT_EVENTS, serialized);
  pipeline.lpush(techKey, serialized);
  pipeline.ltrim(techKey, 0, REDIS_VISUALIZER_KEYS.MAX_PER_TECH_EVENTS - 1);
  pipeline.publish(REDIS_VISUALIZER_KEYS.LIVE_CHANNEL, serialized);
}

export interface PublishVisualizerInput {
  eventId?: string;
  traceId: string;
  correlationId: string;
  technology: VisualizerEventTechnology;
  eventType: string;
  timestamp?: string;
  environment?: string;
  source: string;
  destination: string;
  edgeId?: string;
  operationId: string;
  status: VisualizerEventStatus;
  durationMs?: number;
  label?: string;
  metadata?: Record<string, unknown>;
}

export function buildVisualizerEvent(input: PublishVisualizerInput): VisualizerEvent {
  return {
    eventId: input.eventId ?? randomUUID(),
    sequence: nextVisualizerSequence(),
    traceId: input.traceId,
    correlationId: input.correlationId,
    technology: input.technology,
    eventType: input.eventType,
    timestamp: input.timestamp ?? new Date().toISOString(),
    environment: input.environment ?? process.env.DEPLOY_ENVIRONMENT ?? 'local',
    source: input.source,
    destination: input.destination,
    ...(input.edgeId ? { edgeId: input.edgeId } : {}),
    operationId: input.operationId,
    status: input.status,
    ...(typeof input.durationMs === 'number' ? { durationMs: input.durationMs } : {}),
    ...(input.label ? { label: input.label } : {}),
    metadata: sanitizeMetadata(input.metadata ?? {}),
  };
}

export async function publishVisualizerEvent(
  input: PublishVisualizerInput | VisualizerEvent,
  redis?: Redis | null,
): Promise<VisualizerEvent | null> {
  if (!isVisualizerEnabled()) {
    return null;
  }

  const event: VisualizerEvent =
    'sequence' in input && typeof input.sequence === 'number'
      ? {
          ...input,
          metadata: sanitizeMetadata(input.metadata ?? {}),
        }
      : buildVisualizerEvent(input);

  pushLocalVisualizerBuffer(event);

  if (!redis || redis.status !== 'ready') {
    return event;
  }

  try {
    const pipeline = redis.pipeline();
    enqueueRedisVisualizerWrite(pipeline, event);
    pipeline.ltrim(
      REDIS_VISUALIZER_KEYS.RECENT_EVENTS,
      0,
      REDIS_VISUALIZER_KEYS.MAX_RECENT_EVENTS - 1,
    );
    await pipeline.exec();
  } catch {
    // Best-effort non-blocking visualizer emission
  }

  return event;
}

export async function publishVisualizerBatch(
  inputs: readonly PublishVisualizerInput[],
  redis?: Redis | null,
): Promise<VisualizerEvent[]> {
  if (!isVisualizerEnabled() || inputs.length === 0) {
    return [];
  }

  const events = inputs.map((item) => buildVisualizerEvent(item));
  for (const event of events) {
    pushLocalVisualizerBuffer(event);
  }

  if (!redis || redis.status !== 'ready') {
    return events;
  }

  try {
    const pipeline = redis.pipeline();
    for (const event of events) {
      enqueueRedisVisualizerWrite(pipeline, event);
    }
    pipeline.ltrim(
      REDIS_VISUALIZER_KEYS.RECENT_EVENTS,
      0,
      REDIS_VISUALIZER_KEYS.MAX_RECENT_EVENTS - 1,
    );
    await pipeline.exec();
  } catch {
    // Non-blocking
  }

  return events;
}

export async function readRecentVisualizerEvents(
  redis?: Redis | null,
  limit = 200,
  technology?: string,
): Promise<VisualizerEvent[]> {
  const normTech = technology?.trim().toLowerCase();
  const specificTech =
    normTech && normTech !== 'all' && normTech !== 'unified' ? normTech : undefined;

  if (redis && redis.status === 'ready') {
    try {
      const parseRawList = (rawList: string[]): VisualizerEvent[] => {
        const parsed: VisualizerEvent[] = [];
        for (const row of rawList) {
          try {
            parsed.push(JSON.parse(row) as VisualizerEvent);
          } catch {
            // Skip malformed entry
          }
        }
        return parsed;
      };

      if (specificTech) {
        const techRaw = await redis.lrange(
          `${REDIS_VISUALIZER_KEYS.RECENT_BY_TECH_PREFIX}${specificTech}`,
          0,
          Math.max(0, limit - 1),
        );
        if (techRaw.length > 0) {
          return parseRawList(techRaw).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
        }
      } else {
        const perTechQuota = Math.min(25, Math.max(8, Math.floor(limit / 7)));
        const globalQuota = Math.max(20, limit - perTechQuota * 5);
        const [globalRaw, redisRaw, pgRaw, rmqRaw, kafkaRaw, bullRaw] = await Promise.all([
          redis.lrange(REDIS_VISUALIZER_KEYS.RECENT_EVENTS, 0, globalQuota - 1),
          redis.lrange(`${REDIS_VISUALIZER_KEYS.RECENT_BY_TECH_PREFIX}redis`, 0, perTechQuota - 1),
          redis.lrange(`${REDIS_VISUALIZER_KEYS.RECENT_BY_TECH_PREFIX}postgres`, 0, perTechQuota - 1),
          redis.lrange(`${REDIS_VISUALIZER_KEYS.RECENT_BY_TECH_PREFIX}rabbitmq`, 0, perTechQuota - 1),
          redis.lrange(`${REDIS_VISUALIZER_KEYS.RECENT_BY_TECH_PREFIX}kafka`, 0, perTechQuota - 1),
          redis.lrange(`${REDIS_VISUALIZER_KEYS.RECENT_BY_TECH_PREFIX}bullmq`, 0, perTechQuota - 1),
        ]);

        const byId = new Map<string, VisualizerEvent>();
        for (const ev of parseRawList([
          ...redisRaw,
          ...pgRaw,
          ...rmqRaw,
          ...kafkaRaw,
          ...bullRaw,
          ...globalRaw,
        ])) {
          byId.set(ev.eventId, ev);
        }

        if (byId.size > 0) {
          return [...byId.values()].sort(
            (a, b) => (a.sequence ?? 0) - (b.sequence ?? 0),
          );
        }
      }
    } catch {
      // Fallback to in-process ring buffer
    }
  }

  const localFiltered = specificTech
    ? localVisualizerBuffer.filter((ev) => ev.technology === specificTech)
    : localVisualizerBuffer;

  return [...localFiltered]
    .slice(0, limit)
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
}

export function clearLocalVisualizerBufferForTests(): void {
  localVisualizerBuffer.length = 0;
}
