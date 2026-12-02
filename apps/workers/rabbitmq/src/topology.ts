import type { Channel } from 'amqplib';
import { RABBITMQ_TOPOLOGY } from '@opspulse/event-contracts';

export async function ensureRabbitMqTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS, 'topic', {
    durable: true,
  });
  await channel.assertExchange(RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS, 'direct', {
    durable: true,
  });
  await channel.assertExchange(RABBITMQ_TOPOLOGY.EXCHANGES.DLX, 'direct', {
    durable: true,
  });

  const queueSpecs = [
    {
      queue: RABBITMQ_TOPOLOGY.QUEUES.TICKET_ASSIGNMENT,
      dlq: RABBITMQ_TOPOLOGY.DLQS.TICKET_ASSIGNMENT,
      exchange: RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
      routingKey: 'ticket.created',
    },
    {
      queue: RABBITMQ_TOPOLOGY.QUEUES.WORKFLOW_TRIGGER,
      dlq: RABBITMQ_TOPOLOGY.DLQS.WORKFLOW_TRIGGER,
      exchange: RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
      routingKey: 'ticket.#',
    },
    {
      queue: RABBITMQ_TOPOLOGY.QUEUES.TICKET_AUDIT,
      dlq: RABBITMQ_TOPOLOGY.DLQS.TICKET_AUDIT,
      exchange: RABBITMQ_TOPOLOGY.EXCHANGES.DOMAIN_EVENTS,
      routingKey: '#',
    },
    {
      queue: RABBITMQ_TOPOLOGY.QUEUES.NOTIFICATION_DISPATCH,
      dlq: RABBITMQ_TOPOLOGY.DLQS.NOTIFICATION_DISPATCH,
      exchange: RABBITMQ_TOPOLOGY.EXCHANGES.COMMANDS,
      routingKey: RABBITMQ_TOPOLOGY.ROUTING_KEYS.NOTIFICATION_SEND,
    },
  ];

  for (const spec of queueSpecs) {
    await channel.assertQueue(spec.dlq, { durable: true });
    await channel.bindQueue(spec.dlq, RABBITMQ_TOPOLOGY.EXCHANGES.DLX, spec.dlq);

    await channel.assertQueue(spec.queue, {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': RABBITMQ_TOPOLOGY.EXCHANGES.DLX,
        'x-dead-letter-routing-key': spec.dlq,
      },
    });
    await channel.bindQueue(spec.queue, spec.exchange, spec.routingKey);
  }
}
