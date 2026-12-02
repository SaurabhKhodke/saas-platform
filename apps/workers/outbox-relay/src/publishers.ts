import amqplib, { type ChannelModel, type ConfirmChannel } from 'amqplib';
import { Kafka, type Producer } from 'kafkajs';
import {
  ALL_KAFKA_TOPICS,
  getKafkaTopicForAggregate,
  RABBITMQ_TOPOLOGY,
} from '@opspulse/event-contracts';
import { getActiveTraceparent } from '@opspulse/telemetry';
import { getOutboxConfig } from './env.js';
import { relayLogger } from './logger.js';

export interface OutboxPublishRecord {
  id: string;
  tenantId: string | null;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  eventVersion: number;
  payload: unknown;
  correlationId: string | null;
  causationId?: string | null;
}

export function resolveOutboxTraceparent(event: OutboxPublishRecord): string | undefined {
  if (typeof event.causationId === 'string' && event.causationId.includes('-')) {
    return event.causationId;
  }
  const payloadObj =
    typeof event.payload === 'object' && event.payload !== null
      ? (event.payload as { traceparent?: unknown })
      : null;
  if (typeof payloadObj?.traceparent === 'string' && payloadObj.traceparent.includes('-')) {
    return payloadObj.traceparent;
  }
  return getActiveTraceparent();
}

export interface RabbitMqPublishReceipt {
  exchange: string;
  routingKey: string;
  matchedQueues: Array<{ queue: string; bindingKey: string }>;
  durationMs: number;
}

export interface KafkaPublishReceipt {
  topic: string;
  partition: number;
  baseOffset: string;
  key: string;
  durationMs: number;
}

export function matchAmqpTopicBinding(pattern: string, routingKey: string): boolean {
  const patWords = pattern.split('.');
  const keyWords = routingKey.split('.');

  const match = (pi: number, ki: number): boolean => {
    if (pi === patWords.length && ki === keyWords.length) return true;
    const p = patWords[pi];
    if (p === '#') {
      if (pi === patWords.length - 1) return true;
      for (let k = ki; k <= keyWords.length; k++) {
        if (match(pi + 1, k)) return true;
      }
      return false;
    }
    if (pi === patWords.length || ki === keyWords.length) return false;
    if (p === '*' || p === keyWords[ki]) {
      return match(pi + 1, ki + 1);
    }
    return false;
  };

  return match(0, 0);
}

const DOMAIN_EVENT_BINDINGS: ReadonlyArray<{ queue: string; bindingKey: string }> = [
  { queue: RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT, bindingKey: 'ticket.created' },
  { queue: RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER, bindingKey: 'ticket.#' },
  { queue: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT, bindingKey: '#' },
];

export interface OutboxDestinations {
  publishToRabbitMq(event: OutboxPublishRecord): Promise<RabbitMqPublishReceipt | void>;
  publishToKafka(event: OutboxPublishRecord): Promise<KafkaPublishReceipt | void>;
  close(): Promise<void>;
}

export class RabbitMqOutboxPublisher {
  private connection: ChannelModel | null = null;
  private channel: ConfirmChannel | null = null;
  private readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  private async ensureChannel(): Promise<ConfirmChannel> {
    if (this.channel) {
      return this.channel;
    }

    const conn = await amqplib.connect(this.url, { timeout: 3000 });
    conn.on('error', (err) => {
      relayLogger.warn({ err: err.message }, 'RabbitMQ publisher connection error');
      this.channel = null;
      this.connection = null;
    });
    conn.on('close', () => {
      this.channel = null;
      this.connection = null;
    });

    const ch = await conn.createConfirmChannel();
    await ch.assertExchange(RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS, 'topic', {
      durable: true,
    });
    await ch.assertExchange(RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS, 'direct', {
      durable: true,
    });
    await ch.assertExchange(RABBITMQ_TOPOLOGY.EXCHANGES.DLX, 'direct', {
      durable: true,
    });

    ch.on('error', () => {
      this.channel = null;
    });
    ch.on('close', () => {
      this.channel = null;
    });

    this.connection = conn;
    this.channel = ch;
    return ch;
  }

  async publish(event: OutboxPublishRecord): Promise<RabbitMqPublishReceipt> {
    const startedAt = performance.now();
    const ch = await this.ensureChannel();
    const buffer = Buffer.from(JSON.stringify(event.payload), 'utf8');
    const traceparent = resolveOutboxTraceparent(event);

    ch.publish(RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS, event.eventType, buffer, {
      persistent: true,
      contentType: 'application/json',
      messageId: event.id,
      correlationId: event.correlationId ?? event.id,
      headers: {
        'x-event-version': event.eventVersion,
        'x-tenant-id': event.tenantId ?? '',
        ...(traceparent ? { traceparent } : {}),
      },
    });

    await ch.waitForConfirms();
    const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
    const matchedQueues = DOMAIN_EVENT_BINDINGS.filter((b) =>
      matchAmqpTopicBinding(b.bindingKey, event.eventType),
    );
    return {
      exchange: RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
      routingKey: event.eventType,
      matchedQueues,
      durationMs,
    };
  }

  async close(): Promise<void> {
    const ch = this.channel;
    const conn = this.connection;
    this.channel = null;
    this.connection = null;
    if (ch) {
      await ch.close().catch(() => undefined);
    }
    if (conn) {
      await conn.close().catch(() => undefined);
    }
  }
}

export class KafkaOutboxPublisher {
  private readonly kafka: Kafka;
  private producer: Producer | null = null;
  private topicsEnsured = false;

  constructor(brokers: string[], clientId = 'opspulse-outbox-relay') {
    this.kafka = new Kafka({
      clientId,
      brokers,
      connectionTimeout: 3000,
      requestTimeout: 5000,
      retry: {
        retries: 2,
        initialRetryTime: 200,
      },
    });
  }

  private async ensureProducer(): Promise<Producer> {
    if (!this.topicsEnsured) {
      const admin = this.kafka.admin();
      await admin.connect();
      try {
        const existing = await admin.listTopics();
        const missing = ALL_KAFKA_TOPICS.filter((topic) => !existing.includes(topic));
        if (missing.length > 0) {
          await admin.createTopics({
            waitForLeaders: true,
            topics: missing.map((topic) => ({
              topic,
              numPartitions: 3,
              replicationFactor: 1,
            })),
          });
        }
        this.topicsEnsured = true;
      } finally {
        await admin.disconnect().catch(() => undefined);
      }
    }

    if (!this.producer) {
      const producer = this.kafka.producer({
        allowAutoTopicCreation: false,
      });
      await producer.connect();
      this.producer = producer;
    }

    return this.producer;
  }

  async publish(event: OutboxPublishRecord): Promise<KafkaPublishReceipt> {
    const startedAt = performance.now();
    const producer = await this.ensureProducer();
    const topic = getKafkaTopicForAggregate(event.aggregateType);
    const traceparent = resolveOutboxTraceparent(event);

    const metadata = await producer.send({
      topic,
      acks: -1,
      messages: [
        {
          key: event.aggregateId,
          value: JSON.stringify(event.payload),
          headers: {
            eventId: event.id,
            eventType: event.eventType,
            tenantId: event.tenantId ?? '',
            correlationId: event.correlationId ?? event.id,
            ...(traceparent ? { traceparent } : {}),
          },
        },
      ],
    });
    const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
    const first = metadata[0];
    return {
      topic,
      partition: first?.partition ?? 0,
      baseOffset: first?.baseOffset ?? '0',
      key: event.aggregateId,
      durationMs,
    };
  }

  async close(): Promise<void> {
    if (this.producer) {
      const p = this.producer;
      this.producer = null;
      await p.disconnect().catch(() => undefined);
    }
  }
}

export function createBrokerOutboxDestinations(): OutboxDestinations {
  const config = getOutboxConfig();
  const rabbitmq = new RabbitMqOutboxPublisher(config.RABBITMQ_URL);
  const kafka = new KafkaOutboxPublisher(config.kafkaBrokerList);

  return {
    publishToRabbitMq: (event) => rabbitmq.publish(event),
    publishToKafka: (event) => kafka.publish(event),
    async close() {
      await Promise.all([rabbitmq.close(), kafka.close()]);
    },
  };
}
