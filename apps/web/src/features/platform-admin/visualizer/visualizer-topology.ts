import type {
  VisualizerEvent,
  VisualizerEventStatus,
  VisualizerTechnology,
} from '@opspulse/shared-types';

export interface VisualizerTopologySnapshot {
  timestamp: string;
  environment: string;
  visualizerEnabled: boolean;
  probeSafety: { allowed: boolean; reason: string | null };
  activeSimulations: number;
  activeFaults: Array<{
    runId: string;
    experimentKey: string;
    targetComponent: string;
    expiresAt: string;
  }>;
  outbox: { pending: number; published: number; failed: number };
  redis: {
    status: 'available' | 'unavailable';
    latencyMs: number;
    usedMemoryBytes: number;
    connectedClients: number;
    dbSize: number;
    cacheStats: {
      hits: number;
      misses: number;
      errors: number;
      invalidations: number;
    };
    sampleKeys: Array<{ key: string; ttlSeconds: number }>;
  };
  bullmq: {
    workerConcurrency: number;
    prefix: string;
    queues: Array<{
      name: string;
      status: 'available' | 'unavailable';
      isPaused: boolean;
      counts: {
        waiting: number;
        active: number;
        delayed: number;
        completed: number;
        failed: number;
      };
    }>;
  };
  rabbitmq: {
    status: 'available' | 'unavailable';
    prefetch: number;
    exchanges: Array<{
      name: string;
      type: string;
      bindings: Array<{ pattern: string; queue: string }>;
    }>;
    queues: Array<{
      name: string;
      isDlq: boolean;
      messagesReady: number;
      messagesUnacknowledged: number;
      messagesTotal: number;
      consumers: number;
      state: string;
    }>;
  };
  kafka: {
    status: 'available' | 'unavailable';
    consumerGroup: string;
    groupState: string;
    members: Array<{
      memberId: string;
      clientId: string;
      clientHost: string;
    }>;
    topics: Array<{
      name: string;
      partitions: Array<{
        partition: number;
        low: string;
        high: string;
        committedOffset: string;
        lag: number;
        leader: number;
        replicas: number[];
        isr: number[];
      }>;
    }>;
  };
  instrumentationLimitations: Record<
    Exclude<VisualizerTechnology, 'unified'>,
    string
  >;
}

export interface TopologyNodeDef {
  id: string;
  label: string;
  sublabel: string;
  kind:
    | 'client'
    | 'service'
    | 'cache'
    | 'database'
    | 'exchange'
    | 'queue'
    | 'dlq'
    | 'consumer'
    | 'broker'
    | 'partition'
    | 'state'
    | 'worker';
  x: number;
  y: number;
  width?: number;
  height?: number;
  configSummary?: Record<string, string | number | boolean>;
}

export interface TopologyEdgeDef {
  id: string;
  from: string;
  to: string;
  label?: string;
  bidirectional?: boolean;
  dashed?: boolean;
}

export interface TopologyGraphDef {
  technology: VisualizerTechnology;
  title: string;
  subtitle: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
  nodes: TopologyNodeDef[];
  edges: TopologyEdgeDef[];
}

export const TECHNOLOGY_TABS: ReadonlyArray<{
  id: VisualizerTechnology;
  label: string;
  shortDesc: string;
}> = [
  { id: 'unified', label: 'Unified Flow', shortDesc: 'End-to-end correlated trace across all layers' },
  { id: 'redis', label: 'Redis', shortDesc: 'Cache-aside GET hit/miss, SET EX, DEL & TTL' },
  { id: 'rabbitmq', label: 'RabbitMQ', shortDesc: 'Exchanges, topic/direct bindings, queues, ACK & DLQ' },
  { id: 'kafka', label: 'Apache Kafka', shortDesc: 'Topics, 3 partitions, consumer group & offsets' },
  { id: 'bullmq', label: 'BullMQ', shortDesc: 'Redis-backed job waiting, active, retry & complete' },
];

export const TOPOLOGY_GRAPHS: Record<VisualizerTechnology, TopologyGraphDef> = {
  unified: {
    technology: 'unified',
    title: 'Unified Backend Architecture',
    subtitle: 'Correlated real-time flow linked by traceId & correlationId',
    viewBoxWidth: 1120,
    viewBoxHeight: 540,
    nodes: [
      { id: 'u:client', label: 'Client / Simulator', sublabel: 'HTTP Tenant & Synthetic Traffic', kind: 'client', x: 30, y: 225, width: 148 },
      { id: 'u:api', label: 'OpsPulse API', sublabel: 'Express + Zod + Prisma', kind: 'service', x: 230, y: 225, width: 150 },
      { id: 'u:redis', label: 'Redis (:6379)', sublabel: 'Cache-Aside + BullMQ Store', kind: 'cache', x: 445, y: 75, width: 165 },
      { id: 'u:postgres', label: 'PostgreSQL + Outbox', sublabel: 'Canonical DB & outbox_events', kind: 'database', x: 445, y: 375, width: 165 },
      { id: 'u:bullmq', label: 'BullMQ Workers', sublabel: 'notifications & sla-timers', kind: 'worker', x: 680, y: 75, width: 168 },
      { id: 'u:outbox', label: 'Outbox Relay', sublabel: 'Polls & Fans Out Events', kind: 'service', x: 680, y: 375, width: 168 },
      { id: 'u:rabbitmq', label: 'RabbitMQ Broker', sublabel: 'Exchanges, 4 Queues & DLQ', kind: 'broker', x: 915, y: 235, width: 170 },
      { id: 'u:kafka', label: 'Kafka + Projections', sublabel: '3-Partition Topics -> PG', kind: 'partition', x: 915, y: 400, width: 170 },
    ],
    edges: [
      { id: 'u:client->u:api', from: 'u:client', to: 'u:api', label: 'HTTP / REST', bidirectional: true },
      { id: 'u:api->u:redis', from: 'u:api', to: 'u:redis', label: 'GET / SET EX', bidirectional: true },
      { id: 'u:api->u:postgres', from: 'u:api', to: 'u:postgres', label: 'ACID Write + Outbox' },
      { id: 'u:redis->u:bullmq', from: 'u:redis', to: 'u:bullmq', label: 'Job Enqueue -> Worker', bidirectional: true },
      { id: 'u:postgres->u:outbox', from: 'u:postgres', to: 'u:outbox', label: 'Outbox Poll' },
      { id: 'u:outbox->u:rabbitmq', from: 'u:outbox', to: 'u:rabbitmq', label: 'AMQP Confirm', bidirectional: true },
      { id: 'u:outbox->u:kafka', from: 'u:outbox', to: 'u:kafka', label: 'Kafka acks=-1 -> Commit', bidirectional: true },
    ],
  },
  redis: {
    technology: 'redis',
    title: 'Redis Cache & Keyspace Flow',
    subtitle: 'Live ioredis GET hit/miss, SET EX, DEL, INCR/Hash/List & TTL lifecycle',
    viewBoxWidth: 1060,
    viewBoxHeight: 460,
    nodes: [
      { id: 'app', label: 'Application Service', sublabel: 'cacheService / API / Probes', kind: 'service', x: 40, y: 185, width: 175 },
      { id: 'redis-client', label: 'ioredis Client', sublabel: 'enableOfflineQueue: false', kind: 'client', x: 295, y: 185, width: 170 },
      { id: 'redis-server', label: 'Redis Server (:6379)', sublabel: 'Single-threaded command engine', kind: 'cache', x: 550, y: 185, width: 185 },
      { id: 'redis-keyspace', label: 'Keyspace & TTL Store', sublabel: 'opspulse:cache:* keys & EX', kind: 'database', x: 825, y: 100, width: 195 },
      { id: 'redis-pubsub', label: 'Pub/Sub Channels', sublabel: 'telemetry / fault / visualizer', kind: 'broker', x: 825, y: 285, width: 195 },
    ],
    edges: [
      { id: 'app->redis-client', from: 'app', to: 'redis-client', label: 'Cache Request', bidirectional: true },
      { id: 'redis-client->redis-server', from: 'redis-client', to: 'redis-server', label: 'RESP Command', bidirectional: true },
      { id: 'redis-server->redis-keyspace', from: 'redis-server', to: 'redis-keyspace', label: 'Lookup / SET EX / DEL', bidirectional: true },
      { id: 'redis-keyspace->app', from: 'redis-keyspace', to: 'app', label: 'Response (Hit / Miss)', dashed: true },
      { id: 'redis-server->redis-pubsub', from: 'redis-server', to: 'redis-pubsub', label: 'PUBLISH' },
      { id: 'redis-pubsub->app', from: 'redis-pubsub', to: 'app', label: 'Subscriber Event', dashed: true },
    ],
  },
  rabbitmq: {
    technology: 'rabbitmq',
    title: 'RabbitMQ Exchange, Bindings, Queues & Competing Consumers',
    subtitle: 'AMQP routing evaluation, prefetch=10 delivery, manual ACK, requeue & *.dlq',
    viewBoxWidth: 1120,
    viewBoxHeight: 580,
    nodes: [
      { id: 'rmq-producer', label: 'Outbox / Command Producer', sublabel: 'ConfirmChannel publisher', kind: 'service', x: 25, y: 215, width: 180 },
      { id: 'exchange:opspulse.domain.events', label: 'opspulse.domain.events', sublabel: 'Topic Exchange (durable)', kind: 'exchange', x: 265, y: 145, width: 195 },
      { id: 'exchange:opspulse.commands', label: 'opspulse.commands', sublabel: 'Direct Exchange (durable)', kind: 'exchange', x: 265, y: 315, width: 195 },
      { id: 'exchange:opspulse.dlx', label: 'opspulse.dlx', sublabel: 'Dead-Letter Exchange (direct)', kind: 'dlq', x: 265, y: 455, width: 195 },
      { id: 'queue:ticket.assignment', label: 'ticket.assignment', sublabel: 'binding: ticket.created', kind: 'queue', x: 545, y: 45, width: 190 },
      { id: 'queue:workflow.trigger', label: 'workflow.trigger', sublabel: 'binding: ticket.#', kind: 'queue', x: 545, y: 155, width: 190 },
      { id: 'queue:ticket.audit', label: 'ticket.audit', sublabel: 'binding: #', kind: 'queue', x: 545, y: 265, width: 190 },
      { id: 'queue:notification.dispatch', label: 'notification.dispatch', sublabel: 'binding: notification.send', kind: 'queue', x: 545, y: 375, width: 190 },
      { id: 'dlq:operational', label: '*.dlq Dead-Letter Queues', sublabel: 'Exhausted / Poison Messages', kind: 'dlq', x: 545, y: 480, width: 190 },
      { id: 'consumer:ticket.assignment', label: 'Consumer: assignment', sublabel: 'noAck=false | prefetch=10', kind: 'consumer', x: 855, y: 45, width: 215 },
      { id: 'consumer:workflow.trigger', label: 'Consumer: workflow', sublabel: 'noAck=false | prefetch=10', kind: 'consumer', x: 855, y: 155, width: 215 },
      { id: 'consumer:ticket.audit', label: 'Consumer: audit', sublabel: 'noAck=false | prefetch=10', kind: 'consumer', x: 855, y: 265, width: 215 },
      { id: 'consumer:notification.dispatch', label: 'Consumer: notification', sublabel: 'noAck=false | prefetch=10', kind: 'consumer', x: 855, y: 375, width: 215 },
    ],
    edges: [
      { id: 'rmq-p->dom', from: 'rmq-producer', to: 'exchange:opspulse.domain.events', label: 'Publish', bidirectional: true },
      { id: 'rmq-p->cmd', from: 'rmq-producer', to: 'exchange:opspulse.commands', label: 'Mandatory Direct', bidirectional: true },
      { id: 'dom->assign', from: 'exchange:opspulse.domain.events', to: 'queue:ticket.assignment', label: 'ticket.created' },
      { id: 'dom->wf', from: 'exchange:opspulse.domain.events', to: 'queue:workflow.trigger', label: 'ticket.#' },
      { id: 'dom->audit', from: 'exchange:opspulse.domain.events', to: 'queue:ticket.audit', label: '#' },
      { id: 'cmd->notif', from: 'exchange:opspulse.commands', to: 'queue:notification.dispatch', label: 'notification.send' },
      { id: 'q->c:assign', from: 'queue:ticket.assignment', to: 'consumer:ticket.assignment', label: 'Deliver / ACK', bidirectional: true },
      { id: 'q->c:wf', from: 'queue:workflow.trigger', to: 'consumer:workflow.trigger', label: 'Deliver / ACK', bidirectional: true },
      { id: 'q->c:audit', from: 'queue:ticket.audit', to: 'consumer:ticket.audit', label: 'Deliver / ACK', bidirectional: true },
      { id: 'q->c:notif', from: 'queue:notification.dispatch', to: 'consumer:notification.dispatch', label: 'Deliver / ACK', bidirectional: true },
      { id: 'c->dlx', from: 'consumer:ticket.audit', to: 'exchange:opspulse.dlx', label: 'NACK requeue=false', dashed: true },
      { id: 'dlx->dlq', from: 'exchange:opspulse.dlx', to: 'dlq:operational', label: '*.dlq route' },
    ],
  },
  kafka: {
    technology: 'kafka',
    title: 'Apache Kafka Partitions, Consumer Groups & Offsets',
    subtitle: 'Keyed partitioning (aggregateId), 3 partitions per topic, manual offset commit',
    viewBoxWidth: 1120,
    viewBoxHeight: 590,
    nodes: [
      { id: 'kafka-producer', label: 'Outbox Kafka Producer', sublabel: 'acks=-1 | key=aggregateId', kind: 'service', x: 25, y: 255, width: 175 },
      { id: 'kafka-broker', label: 'Kafka Broker (KRaft)', sublabel: 'Partitioner & Append Log', kind: 'broker', x: 250, y: 255, width: 165 },
      { id: 'partition:opspulse.ticket-events.v1:0', label: 'ticket-events [P0]', sublabel: 'Leader 0 | ISR [0]', kind: 'partition', x: 480, y: 35, width: 190 },
      { id: 'partition:opspulse.ticket-events.v1:1', label: 'ticket-events [P1]', sublabel: 'Leader 0 | ISR [0]', kind: 'partition', x: 480, y: 120, width: 190 },
      { id: 'partition:opspulse.ticket-events.v1:2', label: 'ticket-events [P2]', sublabel: 'Leader 0 | ISR [0]', kind: 'partition', x: 480, y: 205, width: 190 },
      { id: 'partition:opspulse.customer-events.v1:0', label: 'customer-events [P0]', sublabel: 'Leader 0 | ISR [0]', kind: 'partition', x: 480, y: 325, width: 190 },
      { id: 'partition:opspulse.customer-events.v1:1', label: 'customer-events [P1]', sublabel: 'Leader 0 | ISR [0]', kind: 'partition', x: 480, y: 410, width: 190 },
      { id: 'partition:opspulse.customer-events.v1:2', label: 'customer-events [P2]', sublabel: 'Leader 0 | ISR [0]', kind: 'partition', x: 480, y: 495, width: 190 },
      { id: 'kafka-consumer-group', label: 'Consumer Group', sublabel: 'opspulse-analytics-projection-v1', kind: 'consumer', x: 745, y: 165, width: 205 },
      { id: 'kafka-consumer-0', label: 'Consumer Instance', sublabel: 'autoCommit=false | inbox dedupe', kind: 'worker', x: 745, y: 360, width: 205 },
      { id: 'kafka-projection', label: 'Analytics Read Model', sublabel: 'analytics_event_projections', kind: 'database', x: 965, y: 260, width: 135 },
    ],
    edges: [
      { id: 'kp->kb', from: 'kafka-producer', to: 'kafka-broker', label: 'ProduceBatch' },
      { id: 'kb->tp0', from: 'kafka-broker', to: 'partition:opspulse.ticket-events.v1:0' },
      { id: 'kb->tp1', from: 'kafka-broker', to: 'partition:opspulse.ticket-events.v1:1' },
      { id: 'kb->tp2', from: 'kafka-broker', to: 'partition:opspulse.ticket-events.v1:2' },
      { id: 'kb->cp0', from: 'kafka-broker', to: 'partition:opspulse.customer-events.v1:0' },
      { id: 'kb->cp1', from: 'kafka-broker', to: 'partition:opspulse.customer-events.v1:1' },
      { id: 'kb->cp2', from: 'kafka-broker', to: 'partition:opspulse.customer-events.v1:2' },
      { id: 'tp0->cg', from: 'partition:opspulse.ticket-events.v1:0', to: 'kafka-consumer-group', bidirectional: true },
      { id: 'tp1->cg', from: 'partition:opspulse.ticket-events.v1:1', to: 'kafka-consumer-group', bidirectional: true },
      { id: 'tp2->cg', from: 'partition:opspulse.ticket-events.v1:2', to: 'kafka-consumer-group', bidirectional: true },
      { id: 'cp0->cg', from: 'partition:opspulse.customer-events.v1:0', to: 'kafka-consumer-group', bidirectional: true },
      { id: 'cp1->cg', from: 'partition:opspulse.customer-events.v1:1', to: 'kafka-consumer-group', bidirectional: true },
      { id: 'cp2->cg', from: 'partition:opspulse.customer-events.v1:2', to: 'kafka-consumer-group', bidirectional: true },
      { id: 'cg->c0', from: 'kafka-consumer-group', to: 'kafka-consumer-0', label: 'Partition Assign' },
      { id: 'c0->proj', from: 'kafka-consumer-0', to: 'kafka-projection', label: 'Upsert + Inbox' },
      { id: 'c0->commit', from: 'kafka-consumer-0', to: 'partition:opspulse.ticket-events.v1:0', label: 'commitOffsets()', dashed: true },
    ],
  },
  bullmq: {
    technology: 'bullmq',
    title: 'BullMQ Background Job Lifecycle',
    subtitle: 'Queue enqueue -> Redis persistence -> Waiting / Delayed -> Active -> Worker -> Completed / Retry',
    viewBoxWidth: 1120,
    viewBoxHeight: 540,
    nodes: [
      { id: 'bullmq-producer', label: 'API Producer', sublabel: 'enqueueNotification / SlaTimer', kind: 'service', x: 25, y: 225, width: 160 },
      { id: 'bullmq-queue:notifications', label: 'Queue: notifications', sublabel: 'attempts=4 | exp backoff 1s', kind: 'queue', x: 235, y: 120, width: 175 },
      { id: 'bullmq-queue:sla-timers', label: 'Queue: sla-timers', sublabel: 'delayed WARNING / BREACH', kind: 'queue', x: 235, y: 330, width: 175 },
      { id: 'bullmq-redis', label: 'Redis Job Store', sublabel: 'Streams + Hash + ZSET', kind: 'cache', x: 465, y: 225, width: 165 },
      { id: 'bullmq-state:waiting', label: 'State: Waiting', sublabel: 'Ready for pickup', kind: 'state', x: 685, y: 105, width: 155 },
      { id: 'bullmq-state:delayed', label: 'State: Delayed', sublabel: 'Scheduled ZSET timer', kind: 'state', x: 685, y: 350, width: 155 },
      { id: 'bullmq-state:active', label: 'State: Active', sublabel: 'Locked by worker token', kind: 'state', x: 880, y: 225, width: 155 },
      { id: 'bullmq-worker', label: 'BullMQ Worker Pool', sublabel: 'concurrency=5 | dev-sink', kind: 'worker', x: 685, y: 225, width: 155 },
      { id: 'bullmq-state:completed', label: 'State: Completed', sublabel: 'keep last 200 (24h)', kind: 'state', x: 900, y: 65, width: 170 },
      { id: 'bullmq-state:retry', label: 'State: Retry Backoff', sublabel: 'Exponential backoff', kind: 'state', x: 900, y: 350, width: 170 },
      { id: 'bullmq-state:failed', label: 'State: Failed', sublabel: 'Retries exhausted', kind: 'dlq', x: 900, y: 445, width: 170 },
    ],
    edges: [
      { id: 'bp->qn', from: 'bullmq-producer', to: 'bullmq-queue:notifications', label: 'Add' },
      { id: 'bp->qs', from: 'bullmq-producer', to: 'bullmq-queue:sla-timers', label: 'Add Delayed' },
      { id: 'qn->br', from: 'bullmq-queue:notifications', to: 'bullmq-redis' },
      { id: 'qs->br', from: 'bullmq-queue:sla-timers', to: 'bullmq-redis' },
      { id: 'br->wait', from: 'bullmq-redis', to: 'bullmq-state:waiting', label: 'Wait' },
      { id: 'br->delay', from: 'bullmq-redis', to: 'bullmq-state:delayed', label: 'Schedule' },
      { id: 'wait->act', from: 'bullmq-state:waiting', to: 'bullmq-state:active', label: 'Lock', bidirectional: true },
      { id: 'delay->act', from: 'bullmq-state:delayed', to: 'bullmq-state:active', label: 'Due' },
      { id: 'act->wrk', from: 'bullmq-state:active', to: 'bullmq-worker', label: 'Process' },
      { id: 'wrk->done', from: 'bullmq-worker', to: 'bullmq-state:completed', label: 'Complete' },
      { id: 'wrk->ret', from: 'bullmq-worker', to: 'bullmq-state:retry', label: 'Retry', dashed: true },
      { id: 'wrk->fail', from: 'bullmq-worker', to: 'bullmq-state:failed', label: 'Fail', dashed: true },
    ],
  },
};

const NODE_MAP_CACHE = new Map<VisualizerTechnology, Set<string>>();

function hasNode(tech: VisualizerTechnology, nodeId: string): boolean {
  let set = NODE_MAP_CACHE.get(tech);
  if (!set) {
    set = new Set(TOPOLOGY_GRAPHS[tech].nodes.map((n) => n.id));
    NODE_MAP_CACHE.set(tech, set);
  }
  return set.has(nodeId);
}

/**
 * Maps any backend VisualizerEvent's `source` and `destination` onto node IDs in
 * the active visualization mode (essential for Unified view).
 */
export function resolveNodesForMode(
  event: VisualizerEvent,
  mode: VisualizerTechnology,
): { source: string; destination: string } | null {
  if (mode === 'unified') {
    const mapUnified = (node: string): string => {
      if (node === 'client') return 'u:client';
      if (node === 'api-server' || node === 'app') return 'u:api';
      if (node === 'postgres' || node === 'postgres-outbox') return 'u:postgres';
      if (node === 'outbox-relay') return 'u:outbox';
      if (node.startsWith('redis')) return 'u:redis';
      if (node.startsWith('bullmq')) return 'u:bullmq';
      if (
        node.startsWith('rmq') ||
        node.startsWith('exchange:') ||
        node.startsWith('queue:') ||
        node.startsWith('consumer:') ||
        node.startsWith('dlq:')
      ) {
        return 'u:rabbitmq';
      }
      if (node.startsWith('kafka') || node.startsWith('partition:')) {
        return 'u:kafka';
      }
      return 'u:api';
    };

    const s = mapUnified(event.source);
    const d = mapUnified(event.destination);
    return { source: s, destination: d };
  }

  if (event.technology !== mode) {
    return null;
  }

  if (hasNode(mode, event.source) && hasNode(mode, event.destination)) {
    return { source: event.source, destination: event.destination };
  }

  return null;
}

export function getStatusVisualColor(status: VisualizerEventStatus): {
  stroke: string;
  fill: string;
  badgeClass: string;
  label: string;
} {
  switch (status) {
    case 'hit':
    case 'success':
      return {
        stroke: '#10b981',
        fill: '#ecfdf5',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        label: status.toUpperCase(),
      };
    case 'miss':
    case 'unrouted':
    case 'expired':
    case 'evicted':
      return {
        stroke: '#f59e0b',
        fill: '#fffbeb',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
        label: status.toUpperCase(),
      };
    case 'retrying':
    case 'pending':
      return {
        stroke: '#f97316',
        fill: '#fff7ed',
        badgeClass: 'bg-orange-100 text-orange-800 border-orange-200',
        label: status.toUpperCase(),
      };
    case 'error':
    case 'dead_lettered':
      return {
        stroke: '#ef4444',
        fill: '#fef2f2',
        badgeClass: 'bg-red-100 text-red-800 border-red-200',
        label: status === 'dead_lettered' ? 'DLQ' : 'ERROR',
      };
    case 'processing':
    default:
      return {
        stroke: '#6366f1',
        fill: '#eef2ff',
        badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
        label: 'ACTIVE',
      };
  }
}
