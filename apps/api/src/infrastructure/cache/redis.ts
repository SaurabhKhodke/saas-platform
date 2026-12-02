import { Redis, type RedisOptions } from 'ioredis';
import { REDIS_SIMULATION_KEYS } from '@opspulse/shared-types';
import { logger } from '../../common/logger.js';
import { getConfig } from '../../config/env.js';

export interface ParsedRedisConfig {
  host: string;
  port: number;
  password?: string;
  db: number;
}

export function parseRedisUrl(redisUrl: string): ParsedRedisConfig {
  const parsed = new URL(redisUrl);
  const dbText = parsed.pathname.replace(/^\//, '');
  const db = dbText.length > 0 && /^\d+$/.test(dbText) ? Number(dbText) : 0;

  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db,
  };
}

let cacheRedisClient: Redis | null = null;
let lastRedisErrorLogAt = 0;

function logRedisWarning(message: string, err?: unknown): void {
  const now = Date.now();
  if (now - lastRedisErrorLogAt > 10_000) {
    lastRedisErrorLogAt = now;
    logger.warn({ err }, message);
  }
}

export function getCacheRedis(): Redis {
  if (cacheRedisClient) {
    return cacheRedisClient;
  }

  const config = getConfig();
  const parsed = parseRedisUrl(config.REDIS_URL);

  const options: RedisOptions = {
    host: parsed.host,
    port: parsed.port,
    password: parsed.password,
    db: parsed.db,
    lazyConnect: true,
    enableOfflineQueue: false,
    connectTimeout: 1500,
    commandTimeout: 1200,
    maxRetriesPerRequest: 1,
    retryStrategy: (times: number) => Math.min(times * 500, 5000),
  };

  const client = new Redis(options);
  client.on('error', (err) => {
    logRedisWarning('Redis cache client connection error (falling back to PostgreSQL)', err);
  });

  cacheRedisClient = client;
  return client;
}

export async function ensureCacheRedisConnected(): Promise<Redis | null> {
  const client = getCacheRedis();
  if (client.status === 'ready') {
    return client;
  }
  if (client.status === 'end') {
    return null;
  }
  try {
    if (client.status === 'wait') {
      await client.connect();
    } else if (client.status === 'connecting' || client.status === 'connect') {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Redis connect timeout')), 1200);
        client.once('ready', () => {
          clearTimeout(timeout);
          resolve();
        });
        client.once('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        });
      });
    }
    const currentStatus: string = client.status;
    return currentStatus === 'ready' || currentStatus === 'connect' ? client : null;
  } catch (err) {
    logRedisWarning('Unable to connect to Redis cache', err);
    return null;
  }
}

export async function checkRedisHealth(): Promise<{
  ok: boolean;
  latencyMs: number;
  usedMemoryBytes?: number;
  connectedClients?: number;
}> {
  const startedAt = performance.now();
  try {
    const client = await ensureCacheRedisConnected();
    if (!client) {
      return {
        ok: false,
        latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
      };
    }

    const pong = await client.ping();
    const latencyMs = Math.round((performance.now() - startedAt) * 100) / 100;
    if (pong !== 'PONG') {
      return { ok: false, latencyMs };
    }

    const [memInfo, clientInfo] = await Promise.all([
      client.info('memory').catch(() => ''),
      client.info('clients').catch(() => ''),
    ]);

    const memMatch = /used_memory:(\d+)/.exec(memInfo);
    const clientsMatch = /connected_clients:(\d+)/.exec(clientInfo);

    return {
      ok: true,
      latencyMs,
      ...(memMatch ? { usedMemoryBytes: Number(memMatch[1]) } : {}),
      ...(clientsMatch ? { connectedClients: Number(clientsMatch[1]) } : {}),
    };
  } catch {
    return {
      ok: false,
      latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  }
}

export async function readWorkerHeartbeat(redisKey: string): Promise<{
  status: 'up' | 'down';
  lastSeenAt: string | null;
  queues: string[];
}> {
  try {
    const client = await ensureCacheRedisConnected();
    if (!client) {
      return { status: 'down', lastSeenAt: null, queues: [] };
    }
    const raw = await client.get(redisKey);
    if (!raw) {
      return { status: 'down', lastSeenAt: null, queues: [] };
    }
    const parsed = JSON.parse(raw) as {
      timestamp?: string;
      queues?: string[];
      topics?: string[];
      destinations?: string[];
    };
    const items = parsed.queues ?? parsed.topics ?? parsed.destinations ?? [];
    return {
      status: 'up',
      lastSeenAt: parsed.timestamp ?? null,
      queues: Array.isArray(items) ? items : [],
    };
  } catch {
    return { status: 'down', lastSeenAt: null, queues: [] };
  }
}

export function getBullMqWorkerHeartbeat() {
  return readWorkerHeartbeat('opspulse:worker:bullmq:heartbeat');
}

export function getOutboxRelayHeartbeat() {
  return readWorkerHeartbeat('opspulse:worker:outbox-relay:heartbeat');
}

export function getRabbitMqConsumerHeartbeat() {
  return readWorkerHeartbeat('opspulse:worker:rabbitmq:heartbeat');
}

export function getKafkaConsumerHeartbeat() {
  return readWorkerHeartbeat('opspulse:worker:kafka:heartbeat');
}

export function getSimulatorHeartbeat() {
  return readWorkerHeartbeat(REDIS_SIMULATION_KEYS.HEARTBEAT);
}

export async function disconnectRedis(): Promise<void> {
  if (cacheRedisClient) {
    const client = cacheRedisClient;
    cacheRedisClient = null;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }
}

export function resetCacheRedisForTests(): void {
  if (cacheRedisClient) {
    cacheRedisClient.disconnect();
    cacheRedisClient = null;
  }
}
