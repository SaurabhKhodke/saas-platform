import amqplib from 'amqplib';
import { RABBITMQ_TOPOLOGY } from '@opspulse/event-contracts';
import { getConfig } from '../../config/env.js';

const ALL_MANAGED_QUEUES: string[] = [
  RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT,
  RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER,
  RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
  RABBITMQ_TOPOLOGY.QUEUES.NOTIFICATION_DISPATCH,
  RABBITMQ_TOPOLOGY.DLQS.TICKET_ASSIGNMENT,
  RABBITMQ_TOPOLOGY.DLQS.WORKFLOW_TRIGGER,
  RABBITMQ_TOPOLOGY.DLQS.TICKET_AUDIT,
  RABBITMQ_TOPOLOGY.DLQS.NOTIFICATION_DISPATCH,
];

export async function checkRabbitMqHealth(): Promise<{
  ok: boolean;
  latencyMs: number;
}> {
  const config = getConfig();
  const startedAt = performance.now();
  try {
    const conn = await amqplib.connect(config.RABBITMQ_URL, { timeout: 1500 });
    await conn.close().catch(() => undefined);
    return {
      ok: true,
      latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  } catch {
    return {
      ok: false,
      latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  }
}

interface ManagementQueueRow {
  name: string;
  messages_ready?: number;
  messages_unacknowledged?: number;
  messages?: number;
  consumers?: number;
  state?: string;
}

export async function getRabbitMqQueueStats(): Promise<{
  status: 'available' | 'unavailable';
  queues: Array<{
    name: string;
    isDlq: boolean;
    messagesReady: number;
    messagesUnacknowledged: number;
    messagesTotal: number;
    consumers: number;
    state: string;
  }>;
}> {
  const config = getConfig();
  const authHeader = Buffer.from(
    `${config.RABBITMQ_USER}:${config.RABBITMQ_PASSWORD}`,
    'utf8',
  ).toString('base64');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1800);

  try {
    const response = await fetch(`${config.RABBITMQ_MANAGEMENT_URL}/api/queues/%2F`, {
      headers: { Authorization: `Basic ${authHeader}` },
      signal: controller.signal,
    });
    if (!response.ok) {
      return { status: 'unavailable', queues: [] };
    }
    const rows = (await response.json()) as ManagementQueueRow[];
    const byName = new Map(rows.map((r) => [r.name, r]));

    return {
      status: 'available',
      queues: ALL_MANAGED_QUEUES.map((name) => {
        const match = byName.get(name);
        return {
          name,
          isDlq: name.endsWith('.dlq'),
          messagesReady: match?.messages_ready ?? 0,
          messagesUnacknowledged: match?.messages_unacknowledged ?? 0,
          messagesTotal: match?.messages ?? 0,
          consumers: match?.consumers ?? 0,
          state: match?.state ?? 'not_declared',
        };
      }),
    };
  } catch {
    return { status: 'unavailable', queues: [] };
  } finally {
    clearTimeout(timeout);
  }
}
