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
    parameters?: Record<string, unknown>;
    startedAt?: string;
    expiresAt: string;
  }>;
  apiMetrics?: {
    rps1m: number;
    p95Ms: number;
    p50Ms: number;
    errorRatePercent: number;
    dbOperationsTotal: number;
    dbOperationsErrors: number;
  };
  outbox: { pending: number; published: number; failed: number };
  postgres?: {
    status: 'available' | 'unavailable';
    latencyMs: number;
    activeConnections: number;
    idleConnections: number;
    totalConnections: number;
    maxConnections: number;
  };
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
  plainRole: string;
  lane: string;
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
}

export interface TopologyEdgeDef {
  id: string;
  from: string;
  to: string;
  label?: string;
  plainDescription: string;
  bidirectional?: boolean;
  dashed?: boolean;
  curveOffset?: number;
}

export interface TopologyLaneDef {
  label: string;
  x: number;
  width: number;
}

export interface TopologyGraphDef {
  technology: VisualizerTechnology;
  title: string;
  subtitle: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
  lanes: TopologyLaneDef[];
  nodes: TopologyNodeDef[];
  edges: TopologyEdgeDef[];
}

export const TECHNOLOGY_TABS: ReadonlyArray<{
  id: VisualizerTechnology;
  label: string;
  shortDesc: string;
}> = [
  { id: 'unified', label: 'Full Architecture', shortDesc: 'End-to-end correlated flow across all services' },
  { id: 'redis', label: 'Redis', shortDesc: 'In-memory cache GET hit/miss, SET EX, DEL & TTL' },
  { id: 'postgres', label: 'PostgreSQL', shortDesc: 'Relational queries, plans, pools, slow queries & Outbox' },
  { id: 'rabbitmq', label: 'RabbitMQ', shortDesc: 'Exchanges, topic/direct bindings, queues, ACK & DLQ' },
  { id: 'kafka', label: 'Apache Kafka', shortDesc: 'Topics, 3 partitions, consumer groups & offsets' },
  { id: 'bullmq', label: 'BullMQ', shortDesc: 'Background jobs: waiting, delayed, active, retry & complete' },
];

export const TOPOLOGY_GRAPHS: Record<VisualizerTechnology, TopologyGraphDef> = {
  unified: {
    technology: 'unified',
    title: 'Full Production Backend Architecture',
    subtitle: 'Deterministic lanes: Client -> API -> Cache & Database -> Async Brokers -> Workers & Analytics',
    viewBoxWidth: 1220,
    viewBoxHeight: 600,
    lanes: [
      { label: '1. CLIENT', x: 16, width: 175 },
      { label: '2. API SERVICE', x: 215, width: 195 },
      { label: '3. CACHE & DATABASE', x: 445, width: 220 },
      { label: '4. RELAY & JOBS', x: 705, width: 220 },
      { label: '5. BROKERS & STREAM', x: 965, width: 235 },
    ],
    nodes: [
      {
        id: 'u:client',
        label: 'Client / Browser',
        sublabel: 'Tenant Requests & Simulator',
        plainRole: 'Sends API requests (like viewing a customer or submitting a ticket) and receives responses.',
        lane: '1. CLIENT',
        kind: 'client',
        x: 24,
        y: 260,
        width: 160,
        height: 76,
      },
      {
        id: 'u:api',
        label: 'OpsPulse API Server',
        sublabel: 'Express + Auth + Prisma ORM',
        plainRole: 'Validates permissions/input, checks Redis cache, persists to PostgreSQL, and schedules background work.',
        lane: '2. API SERVICE',
        kind: 'service',
        x: 224,
        y: 260,
        width: 178,
        height: 76,
      },
      {
        id: 'u:redis',
        label: 'Redis (:6379)',
        sublabel: 'In-Memory Cache + BullMQ Store',
        plainRole: 'Stores hot reads in RAM for sub-millisecond lookups and backs BullMQ background job queues.',
        lane: '3. CACHE & DATABASE',
        kind: 'cache',
        x: 455,
        y: 80,
        width: 200,
        height: 78,
      },
      {
        id: 'u:postgres',
        label: 'PostgreSQL + Outbox',
        sublabel: 'Canonical ACID DB & outbox_events',
        plainRole: 'Source-of-truth database storing records and an Outbox event row inside the exact same transaction.',
        lane: '3. CACHE & DATABASE',
        kind: 'database',
        x: 455,
        y: 415,
        width: 200,
        height: 78,
      },
      {
        id: 'u:bullmq',
        label: 'BullMQ Workers',
        sublabel: 'notifications & sla-timers',
        plainRole: 'Processes background emails and future SLA timers asynchronously so HTTP responses stay fast.',
        lane: '4. RELAY & JOBS',
        kind: 'worker',
        x: 715,
        y: 80,
        width: 200,
        height: 78,
      },
      {
        id: 'u:outbox',
        label: 'Outbox Relay Worker',
        sublabel: 'Polls DB -> Fans Out Safely',
        plainRole: 'Reliably reads unpublished Outbox rows from PostgreSQL and delivers them to RabbitMQ and Kafka.',
        lane: '4. RELAY & JOBS',
        kind: 'service',
        x: 715,
        y: 415,
        width: 200,
        height: 78,
      },
      {
        id: 'u:rabbitmq',
        label: 'RabbitMQ Broker',
        sublabel: 'Exchanges, 4 Queues & DLQ',
        plainRole: 'Routes operational commands/events to competing workers for auto-assignment, workflows, and audit.',
        lane: '5. BROKERS & STREAM',
        kind: 'broker',
        x: 975,
        y: 255,
        width: 215,
        height: 78,
      },
      {
        id: 'u:kafka',
        label: 'Kafka + Projections',
        sublabel: '3-Partition Topics -> Analytics',
        plainRole: 'Retains ordered domain events in durable partitions so analytics projections can process or replay them.',
        lane: '5. BROKERS & STREAM',
        kind: 'partition',
        x: 975,
        y: 415,
        width: 215,
        height: 78,
      },
    ],
    edges: [
      {
        id: 'u:client->u:api',
        from: 'u:client',
        to: 'u:api',
        label: 'HTTP Request / Response',
        plainDescription: 'Client sends an HTTP REST call to the API and waits for a synchronous HTTP status response.',
        bidirectional: true,
      },
      {
        id: 'u:api->u:redis',
        from: 'u:api',
        to: 'u:redis',
        label: 'Cache Lookup / SET EX',
        plainDescription: 'API checks Redis RAM first on reads (cache-aside) or invalidates keys after writes.',
        bidirectional: true,
        curveOffset: -20,
      },
      {
        id: 'u:api->u:postgres',
        from: 'u:api',
        to: 'u:postgres',
        label: 'SQL Query / ACID + Outbox',
        plainDescription: 'API executes parameterized SQL against PostgreSQL (and writes an Outbox row on mutations).',
        bidirectional: true,
        curveOffset: 20,
      },
      {
        id: 'u:redis->u:bullmq',
        from: 'u:redis',
        to: 'u:bullmq',
        label: 'Job Queue -> Worker',
        plainDescription: 'BullMQ stores jobs in Redis lists/sorted-sets and dispatches them concurrently to worker processes.',
        bidirectional: true,
      },
      {
        id: 'u:postgres->u:outbox',
        from: 'u:postgres',
        to: 'u:outbox',
        label: 'Poll Pending Outbox',
        plainDescription: 'Outbox Relay reads committed outbox rows in chronological order with bounded retries.',
      },
      {
        id: 'u:outbox->u:rabbitmq',
        from: 'u:outbox',
        to: 'u:rabbitmq',
        label: 'AMQP Publish',
        plainDescription: 'Outbox Relay publishes events to RabbitMQ exchanges with publisher confirms.',
        bidirectional: true,
        curveOffset: -25,
      },
      {
        id: 'u:outbox->u:kafka',
        from: 'u:outbox',
        to: 'u:kafka',
        label: 'Kafka Produce & Consume',
        plainDescription: 'Outbox Relay appends keyed records to Kafka partitions; Kafka consumer updates analytics projections.',
        bidirectional: true,
      },
    ],
  },
  redis: {
    technology: 'redis',
    title: 'Redis Cache-Aside & Keyspace Architecture',
    subtitle: 'In-memory key/value lookups, TTL expiration, invalidation (DEL) & Pub/Sub messaging',
    viewBoxWidth: 1140,
    viewBoxHeight: 490,
    lanes: [
      { label: 'APPLICATION', x: 25, width: 215 },
      { label: 'CLIENT DRIVER', x: 280, width: 205 },
      { label: 'REDIS SERVER (:6379)', x: 525, width: 225 },
      { label: 'MEMORY & CHANNELS', x: 795, width: 315 },
    ],
    nodes: [
      {
        id: 'app',
        label: 'Application Service',
        sublabel: 'cacheService / API / Probes',
        plainRole: 'Asks Redis for cached data before falling back to PostgreSQL, and invalidates stale keys on writes.',
        lane: 'APPLICATION',
        kind: 'service',
        x: 36,
        y: 195,
        width: 192,
        height: 76,
      },
      {
        id: 'redis-client',
        label: 'ioredis Client',
        sublabel: 'enableOfflineQueue: false',
        plainRole: 'Sends RESP commands over TCP with fast timeouts so Redis slowdowns never hang the entire API.',
        lane: 'CLIENT DRIVER',
        kind: 'client',
        x: 288,
        y: 195,
        width: 188,
        height: 76,
      },
      {
        id: 'redis-server',
        label: 'Redis Server (:6379)',
        sublabel: 'In-memory single-threaded engine',
        plainRole: 'Executes atomic GET/SET/DEL/INCR/TTL commands directly in RAM at sub-millisecond speed.',
        lane: 'REDIS SERVER (:6379)',
        kind: 'cache',
        x: 536,
        y: 195,
        width: 202,
        height: 76,
      },
      {
        id: 'redis-keyspace',
        label: 'Keyspace & TTL Store',
        sublabel: 'opspulse:cache:* keys & EX',
        plainRole: 'Holds active cached keys and automatically removes expired keys when their TTL countdown reaches 0.',
        lane: 'MEMORY & CHANNELS',
        kind: 'database',
        x: 815,
        y: 95,
        width: 270,
        height: 78,
      },
      {
        id: 'redis-pubsub',
        label: 'Pub/Sub Channels',
        sublabel: 'Real-time event broadcast',
        plainRole: 'Pushes transient fire-and-forget notifications to all connected subscribers immediately.',
        lane: 'MEMORY & CHANNELS',
        kind: 'broker',
        x: 815,
        y: 300,
        width: 270,
        height: 78,
      },
    ],
    edges: [
      {
        id: 'app->redis-client',
        from: 'app',
        to: 'redis-client',
        label: 'GET / SET / DEL',
        plainDescription: 'Application asks ioredis to check or update a specific cache key.',
        bidirectional: true,
      },
      {
        id: 'redis-client->redis-server',
        from: 'redis-client',
        to: 'redis-server',
        label: 'RESP Command',
        plainDescription: 'ioredis transmits the Redis command over the persistent TCP socket.',
        bidirectional: true,
      },
      {
        id: 'redis-server->redis-keyspace',
        from: 'redis-server',
        to: 'redis-keyspace',
        label: 'Lookup / Write / TTL',
        plainDescription: 'Redis checks RAM hash table: returns data on HIT, nil on MISS, or stores value with EX TTL.',
        bidirectional: true,
        curveOffset: -18,
      },
      {
        id: 'redis-keyspace->app',
        from: 'redis-keyspace',
        to: 'app',
        label: 'Hit / Miss Result',
        plainDescription: 'Returns cached JSON on HIT, or tells the app to fetch fresh data from PostgreSQL on MISS.',
        dashed: true,
        curveOffset: -75,
      },
      {
        id: 'redis-server->redis-pubsub',
        from: 'redis-server',
        to: 'redis-pubsub',
        label: 'PUBLISH',
        plainDescription: 'Broadcasts real-time control/telemetry messages to active channel subscribers.',
      },
      {
        id: 'redis-pubsub->app',
        from: 'redis-pubsub',
        to: 'app',
        label: 'Subscriber Event',
        plainDescription: 'Delivers published messages to subscribed API or worker listeners.',
        dashed: true,
        curveOffset: 75,
      },
    ],
  },
  postgres: {
    technology: 'postgres',
    title: 'PostgreSQL Relational Storage & Transactional Outbox',
    subtitle: 'Connection pool, parameterized SQL execution, ACID mutations & durable Outbox writes',
    viewBoxWidth: 1140,
    viewBoxHeight: 490,
    lanes: [
      { label: 'API APPLICATION', x: 25, width: 215 },
      { label: 'PRISMA & POOL', x: 280, width: 225 },
      { label: 'POSTGRESQL STORAGE', x: 545, width: 270 },
      { label: 'OUTBOX RELIABILITY', x: 860, width: 250 },
    ],
    nodes: [
      {
        id: 'app',
        label: 'API Service / ORM Caller',
        sublabel: 'Repositories & Services',
        plainRole: 'Starts reads (SELECT) or atomic multi-table business transactions via Prisma.',
        lane: 'API APPLICATION',
        kind: 'service',
        x: 36,
        y: 195,
        width: 194,
        height: 76,
      },
      {
        id: 'pg-pool',
        label: 'Prisma Engine & Pool',
        sublabel: 'Parameterized SQL + Pool Slots',
        plainRole: 'Reuses open PostgreSQL TCP connections cleanly to prevent costly connection handshakes.',
        lane: 'PRISMA & POOL',
        kind: 'client',
        x: 292,
        y: 195,
        width: 202,
        height: 76,
      },
      {
        id: 'postgres-storage',
        label: 'PostgreSQL Tables & Indexes',
        sublabel: 'tenants, customers, tickets',
        plainRole: 'Executes indexed lookups and ACID-committed inserts/updates with durable WAL logging.',
        lane: 'POSTGRESQL STORAGE',
        kind: 'database',
        x: 560,
        y: 115,
        width: 242,
        height: 78,
      },
      {
        id: 'postgres-outbox',
        label: 'Transactional Outbox Table',
        sublabel: 'outbox_events (same ACID tx)',
        plainRole: 'Records domain events inside the SAME DB transaction so events are never lost if brokers fail.',
        lane: 'OUTBOX RELIABILITY',
        kind: 'queue',
        x: 870,
        y: 285,
        width: 230,
        height: 78,
      },
    ],
    edges: [
      {
        id: 'pg-app->pool',
        from: 'app',
        to: 'pg-pool',
        label: 'ORM Query / Tx',
        plainDescription: 'Application submits a typed Prisma query or transaction.',
        bidirectional: true,
      },
      {
        id: 'pg-pool->storage',
        from: 'pg-pool',
        to: 'postgres-storage',
        label: 'SQL Execute & EXPLAIN',
        plainDescription: 'Connection pool sends SQL to PostgreSQL and tracks execution latency.',
        bidirectional: true,
        curveOffset: -18,
      },
      {
        id: 'pg-pool->outbox',
        from: 'pg-pool',
        to: 'postgres-outbox',
        label: 'Atomic Outbox Row',
        plainDescription: 'Committed in the same ACID transaction as the ticket/customer write.',
        curveOffset: 18,
      },
      {
        id: 'pg-storage->app',
        from: 'postgres-storage',
        to: 'app',
        label: 'Query Rows / Result',
        plainDescription: 'Returns committed rows or plan metadata back to the API caller.',
        dashed: true,
        curveOffset: -75,
      },
    ],
  },
  rabbitmq: {
    technology: 'rabbitmq',
    title: 'RabbitMQ Exchanges, Bindings, Queues & Competing Consumers',
    subtitle: 'Topic/direct routing evaluation, queue buffering, prefetch=10 delivery, ACK/NACK & DLQ',
    viewBoxWidth: 1200,
    viewBoxHeight: 610,
    lanes: [
      { label: 'PRODUCER', x: 18, width: 190 },
      { label: 'EXCHANGES (ROUTERS)', x: 235, width: 225 },
      { label: 'QUEUES & DLQ', x: 500, width: 250 },
      { label: 'COMPETING CONSUMERS', x: 800, width: 375 },
    ],
    nodes: [
      {
        id: 'rmq-producer',
        label: 'Outbox / Cmd Producer',
        sublabel: 'ConfirmChannel publisher',
        plainRole: 'Publishes messages to an Exchange (never directly to consumers) and waits for broker confirmation.',
        lane: 'PRODUCER',
        kind: 'service',
        x: 24,
        y: 225,
        width: 178,
        height: 76,
      },
      {
        id: 'exchange:opspulse.domain.events',
        label: 'opspulse.domain.events',
        sublabel: 'Topic Exchange (pattern match)',
        plainRole: 'Inspects each routing key (e.g. ticket.created) and copies the message to EVERY matching queue binding.',
        lane: 'EXCHANGES (ROUTERS)',
        kind: 'exchange',
        x: 245,
        y: 125,
        width: 205,
        height: 76,
      },
      {
        id: 'exchange:opspulse.commands',
        label: 'opspulse.commands',
        sublabel: 'Direct Exchange (exact key)',
        plainRole: 'Routes only when a binding key matches 100% verbatim; returns mandatory messages (312 NO_ROUTE) if unmatched.',
        lane: 'EXCHANGES (ROUTERS)',
        kind: 'exchange',
        x: 245,
        y: 315,
        width: 205,
        height: 76,
      },
      {
        id: 'exchange:opspulse.dlx',
        label: 'opspulse.dlx',
        sublabel: 'Dead-Letter Exchange',
        plainRole: 'Catches failed/poison messages after retries are exhausted so valid queue traffic is never blocked.',
        lane: 'EXCHANGES (ROUTERS)',
        kind: 'dlq',
        x: 245,
        y: 480,
        width: 205,
        height: 74,
      },
      {
        id: 'queue:ticket.assignment',
        label: 'ticket.assignment',
        sublabel: 'binding: ticket.created',
        plainRole: 'Receives newly created tickets for high-priority team auto-assignment.',
        lane: 'QUEUES & DLQ',
        kind: 'queue',
        x: 515,
        y: 38,
        width: 220,
        height: 74,
      },
      {
        id: 'queue:workflow.trigger',
        label: 'workflow.trigger',
        sublabel: 'binding: ticket.#',
        plainRole: 'Receives all ticket lifecycle events matching ticket.# to run matching automation workflows.',
        lane: 'QUEUES & DLQ',
        kind: 'queue',
        x: 515,
        y: 148,
        width: 220,
        height: 74,
      },
      {
        id: 'queue:ticket.audit',
        label: 'ticket.audit',
        sublabel: 'binding: # (catch-all)',
        plainRole: 'Subscribes to # so every domain event is audited via consumer idempotency.',
        lane: 'QUEUES & DLQ',
        kind: 'queue',
        x: 515,
        y: 258,
        width: 220,
        height: 74,
      },
      {
        id: 'queue:notification.dispatch',
        label: 'notification.dispatch',
        sublabel: 'binding: notification.send',
        plainRole: 'Direct command queue for asynchronous notification delivery commands.',
        lane: 'QUEUES & DLQ',
        kind: 'queue',
        x: 515,
        y: 368,
        width: 220,
        height: 74,
      },
      {
        id: 'dlq:operational',
        label: '*.dlq Dead-Letter Queues',
        sublabel: 'Failed / Poison Messages',
        plainRole: 'Safely quarantines rejected messages for inspection without crashing live consumers.',
        lane: 'QUEUES & DLQ',
        kind: 'dlq',
        x: 515,
        y: 480,
        width: 220,
        height: 74,
      },
      {
        id: 'consumer:ticket.assignment',
        label: 'Consumer: assignment',
        sublabel: 'manual ACK | prefetch=10',
        plainRole: 'Processes 1 delivered message at a time and sends ACK only after PostgreSQL commit succeeds.',
        lane: 'COMPETING CONSUMERS',
        kind: 'consumer',
        x: 825,
        y: 38,
        width: 240,
        height: 74,
      },
      {
        id: 'consumer:workflow.trigger',
        label: 'Consumer: workflow',
        sublabel: 'manual ACK | prefetch=10',
        plainRole: 'Evaluates tenant workflows and marks processed event IDs in inbox_processed_messages.',
        lane: 'COMPETING CONSUMERS',
        kind: 'consumer',
        x: 825,
        y: 148,
        width: 240,
        height: 74,
      },
      {
        id: 'consumer:ticket.audit',
        label: 'Consumer: audit',
        sublabel: 'manual ACK | retry max=2',
        plainRole: 'Requeues transient failures (up to maxRetries=2) before NACKing poison messages to DLQ.',
        lane: 'COMPETING CONSUMERS',
        kind: 'consumer',
        x: 825,
        y: 258,
        width: 240,
        height: 74,
      },
      {
        id: 'consumer:notification.dispatch',
        label: 'Consumer: notification',
        sublabel: 'manual ACK | prefetch=10',
        plainRole: 'Processes notification dispatch commands and ACKs completion back to RabbitMQ.',
        lane: 'COMPETING CONSUMERS',
        kind: 'consumer',
        x: 825,
        y: 368,
        width: 240,
        height: 74,
      },
    ],
    edges: [
      { id: 'rmq-p->dom', from: 'rmq-producer', to: 'exchange:opspulse.domain.events', label: 'Topic Publish', plainDescription: 'Producer sends event to opspulse.domain.events with a routing key like ticket.created.' },
      { id: 'rmq-p->cmd', from: 'rmq-producer', to: 'exchange:opspulse.commands', label: 'Direct / Return', plainDescription: 'Producer sends direct command; unmatched mandatory messages return 312 NO_ROUTE.', bidirectional: true },
      { id: 'dom->assign', from: 'exchange:opspulse.domain.events', to: 'queue:ticket.assignment', label: 'ticket.created', plainDescription: 'Exact match for ticket.created only.', curveOffset: -18 },
      { id: 'dom->wf', from: 'exchange:opspulse.domain.events', to: 'queue:workflow.trigger', label: 'ticket.#', plainDescription: 'Wildcard matches any ticket.* event.' },
      { id: 'dom->audit', from: 'exchange:opspulse.domain.events', to: 'queue:ticket.audit', label: '#', plainDescription: 'Catch-all # copies every event to ticket.audit.', curveOffset: 22 },
      { id: 'cmd->notif', from: 'exchange:opspulse.commands', to: 'queue:notification.dispatch', label: 'notification.send', plainDescription: 'Direct binding route for notification.send.' },
      { id: 'q->c:assign', from: 'queue:ticket.assignment', to: 'consumer:ticket.assignment', label: 'Deliver / ACK', plainDescription: 'Delivered to one consumer; removed from queue upon manual ACK.', bidirectional: true },
      { id: 'q->c:wf', from: 'queue:workflow.trigger', to: 'consumer:workflow.trigger', label: 'Deliver / ACK', plainDescription: 'Delivered to one consumer; removed upon manual ACK.', bidirectional: true },
      { id: 'q->c:audit', from: 'queue:ticket.audit', to: 'consumer:ticket.audit', label: 'Deliver / ACK / Requeue', plainDescription: 'Consumer processes, or requeues on transient error.', bidirectional: true },
      { id: 'q->c:notif', from: 'queue:notification.dispatch', to: 'consumer:notification.dispatch', label: 'Deliver / ACK', plainDescription: 'Delivered to notification consumer; ACK removes message.', bidirectional: true },
      { id: 'c->dlx', from: 'consumer:ticket.audit', to: 'exchange:opspulse.dlx', label: 'NACK requeue=false', plainDescription: 'Exhausted retries are rejected without requeue into Dead-Letter Exchange.', dashed: true, curveOffset: 40 },
      { id: 'dlx->dlq', from: 'exchange:opspulse.dlx', to: 'dlq:operational', label: '*.dlq Route', plainDescription: 'DLX routes rejected messages into *.dlq for inspection.' },
    ],
  },
  kafka: {
    technology: 'kafka',
    title: 'Apache Kafka Topics, 3 Partitions, Consumer Group & Offsets',
    subtitle: 'Append-only partitioned log, keyed ordering, consumer group assignment & offset commits',
    viewBoxWidth: 1200,
    viewBoxHeight: 610,
    lanes: [
      { label: 'PRODUCER', x: 18, width: 195 },
      { label: 'BROKER', x: 245, width: 190 },
      { label: 'TOPIC PARTITIONS (3 PER TOPIC)', x: 470, width: 235 },
      { label: 'CONSUMER GROUP & PROJECTION', x: 745, width: 430 },
    ],
    nodes: [
      {
        id: 'kafka-producer',
        label: 'Outbox Kafka Producer',
        sublabel: 'acks=-1 | key=aggregateId',
        plainRole: 'Hashes entity key (aggregateId) so all events for the same ticket always land in order on the same partition.',
        lane: 'PRODUCER',
        kind: 'service',
        x: 24,
        y: 255,
        width: 185,
        height: 76,
      },
      {
        id: 'kafka-broker',
        label: 'Kafka Broker (KRaft)',
        sublabel: 'Partitioner & Append Log',
        plainRole: 'Validates topic metadata, appends messages durably to disk, and assigns sequential partition offsets.',
        lane: 'BROKER',
        kind: 'broker',
        x: 250,
        y: 255,
        width: 180,
        height: 76,
      },
      {
        id: 'partition:opspulse.ticket-events.v1:0',
        label: 'ticket-events [P0]',
        sublabel: 'Partition 0 | Leader 0',
        plainRole: 'Ordered append-only log shard 0 for ticket domain events.',
        lane: 'TOPIC PARTITIONS (3 PER TOPIC)',
        kind: 'partition',
        x: 482,
        y: 30,
        width: 210,
        height: 74,
      },
      {
        id: 'partition:opspulse.ticket-events.v1:1',
        label: 'ticket-events [P1]',
        sublabel: 'Partition 1 | Leader 0',
        plainRole: 'Ordered append-only log shard 1 for ticket domain events.',
        lane: 'TOPIC PARTITIONS (3 PER TOPIC)',
        kind: 'partition',
        x: 482,
        y: 120,
        width: 210,
        height: 74,
      },
      {
        id: 'partition:opspulse.ticket-events.v1:2',
        label: 'ticket-events [P2]',
        sublabel: 'Partition 2 | Leader 0',
        plainRole: 'Ordered append-only log shard 2 for ticket domain events.',
        lane: 'TOPIC PARTITIONS (3 PER TOPIC)',
        kind: 'partition',
        x: 482,
        y: 210,
        width: 210,
        height: 74,
      },
      {
        id: 'partition:opspulse.customer-events.v1:0',
        label: 'customer-events [P0]',
        sublabel: 'Partition 0 | Leader 0',
        plainRole: 'Ordered append-only log shard 0 for customer domain events.',
        lane: 'TOPIC PARTITIONS (3 PER TOPIC)',
        kind: 'partition',
        x: 482,
        y: 325,
        width: 210,
        height: 74,
      },
      {
        id: 'partition:opspulse.customer-events.v1:1',
        label: 'customer-events [P1]',
        sublabel: 'Partition 1 | Leader 0',
        plainRole: 'Ordered append-only log shard 1 for customer domain events.',
        lane: 'TOPIC PARTITIONS (3 PER TOPIC)',
        kind: 'partition',
        x: 482,
        y: 415,
        width: 210,
        height: 74,
      },
      {
        id: 'partition:opspulse.customer-events.v1:2',
        label: 'customer-events [P2]',
        sublabel: 'Partition 2 | Leader 0',
        plainRole: 'Ordered append-only log shard 2 for customer domain events.',
        lane: 'TOPIC PARTITIONS (3 PER TOPIC)',
        kind: 'partition',
        x: 482,
        y: 505,
        width: 210,
        height: 74,
      },
      {
        id: 'kafka-consumer-group',
        label: 'Consumer Group',
        sublabel: 'opspulse-analytics-projection-v1',
        plainRole: 'Coordinates partition ownership: each partition is assigned to at most ONE consumer in the group.',
        lane: 'CONSUMER GROUP & PROJECTION',
        kind: 'consumer',
        x: 755,
        y: 120,
        width: 225,
        height: 76,
      },
      {
        id: 'kafka-consumer-0',
        label: 'Consumer Instance',
        sublabel: 'autoCommit=false | inbox dedupe',
        plainRole: 'Fetches records sequentially from its assigned partitions and commits offsets only after projection succeeds.',
        lane: 'CONSUMER GROUP & PROJECTION',
        kind: 'worker',
        x: 755,
        y: 350,
        width: 225,
        height: 76,
      },
      {
        id: 'kafka-projection',
        label: 'Analytics Read Model',
        sublabel: 'analytics_event_projections',
        plainRole: 'Stores materialized event counters in PostgreSQL; can be replayed cleanly from Kafka retention.',
        lane: 'CONSUMER GROUP & PROJECTION',
        kind: 'database',
        x: 1005,
        y: 235,
        width: 170,
        height: 78,
      },
    ],
    edges: [
      { id: 'kp->kb', from: 'kafka-producer', to: 'kafka-broker', label: 'acks=-1 Send', plainDescription: 'Producer sends keyed message batches to Kafka Broker.' },
      { id: 'kb->tp0', from: 'kafka-broker', to: 'partition:opspulse.ticket-events.v1:0', plainDescription: 'Appends hashed key messages to ticket Partition 0.' },
      { id: 'kb->tp1', from: 'kafka-broker', to: 'partition:opspulse.ticket-events.v1:1', plainDescription: 'Appends hashed key messages to ticket Partition 1.' },
      { id: 'kb->tp2', from: 'kafka-broker', to: 'partition:opspulse.ticket-events.v1:2', plainDescription: 'Appends hashed key messages to ticket Partition 2.' },
      { id: 'kb->cp0', from: 'kafka-broker', to: 'partition:opspulse.customer-events.v1:0', plainDescription: 'Appends customer events to Partition 0.' },
      { id: 'kb->cp1', from: 'kafka-broker', to: 'partition:opspulse.customer-events.v1:1', plainDescription: 'Appends customer events to Partition 1.' },
      { id: 'kb->cp2', from: 'kafka-broker', to: 'partition:opspulse.customer-events.v1:2', plainDescription: 'Appends customer events to Partition 2.' },
      { id: 'tp0->cg', from: 'partition:opspulse.ticket-events.v1:0', to: 'kafka-consumer-group', plainDescription: 'Consumer fetches new records from current partition offset.', bidirectional: true },
      { id: 'tp1->cg', from: 'partition:opspulse.ticket-events.v1:1', to: 'kafka-consumer-group', plainDescription: 'Consumer fetches new records from current partition offset.', bidirectional: true },
      { id: 'tp2->cg', from: 'partition:opspulse.ticket-events.v1:2', to: 'kafka-consumer-group', plainDescription: 'Consumer fetches new records from current partition offset.', bidirectional: true },
      { id: 'cp0->cg', from: 'partition:opspulse.customer-events.v1:0', to: 'kafka-consumer-group', plainDescription: 'Consumer fetches customer events from Partition 0.', bidirectional: true },
      { id: 'cp1->cg', from: 'partition:opspulse.customer-events.v1:1', to: 'kafka-consumer-group', plainDescription: 'Consumer fetches customer events from Partition 1.', bidirectional: true },
      { id: 'cp2->cg', from: 'partition:opspulse.customer-events.v1:2', to: 'kafka-consumer-group', plainDescription: 'Consumer fetches customer events from Partition 2.', bidirectional: true },
      { id: 'cg->c0', from: 'kafka-consumer-group', to: 'kafka-consumer-0', label: 'Assign Partitions', plainDescription: 'Group coordinator assigns partitions to active consumer members.' },
      { id: 'c0->proj', from: 'kafka-consumer-0', to: 'kafka-projection', label: 'Project + Commit', plainDescription: 'Upserts analytics_event_projections atomically inside PostgreSQL before committing offset.' },
      { id: 'c0->commit', from: 'kafka-consumer-0', to: 'partition:opspulse.ticket-events.v1:0', label: 'commitOffsets()', plainDescription: 'Records next unread offset in __consumer_offsets so restarts resume cleanly.', dashed: true, curveOffset: 35 },
    ],
  },
  bullmq: {
    technology: 'bullmq',
    title: 'BullMQ Background Job Lifecycle & Concurrency',
    subtitle: 'Enqueue -> Redis Job Store -> Waiting / Delayed -> Active -> Worker Pool -> Completed / Retry',
    viewBoxWidth: 1200,
    viewBoxHeight: 590,
    lanes: [
      { label: 'PRODUCER & QUEUES', x: 18, width: 390 },
      { label: 'REDIS STORE', x: 435, width: 205 },
      { label: 'JOB STATES & WORKERS', x: 670, width: 505 },
    ],
    nodes: [
      {
        id: 'bullmq-producer',
        label: 'API Producer',
        sublabel: 'enqueueNotification / SlaTimer',
        plainRole: 'Submits background jobs quickly so the user HTTP request returns without waiting for emails.',
        lane: 'PRODUCER & QUEUES',
        kind: 'service',
        x: 24,
        y: 235,
        width: 170,
        height: 76,
      },
      {
        id: 'bullmq-queue:notifications',
        label: 'Queue: notifications',
        sublabel: 'attempts=4 | exp backoff 1s',
        plainRole: 'Named job queue for immediate email/in-app notification deliveries with automatic retry policy.',
        lane: 'PRODUCER & QUEUES',
        kind: 'queue',
        x: 225,
        y: 120,
        width: 185,
        height: 76,
      },
      {
        id: 'bullmq-queue:sla-timers',
        label: 'Queue: sla-timers',
        sublabel: 'delayed WARNING / BREACH',
        plainRole: 'Named job queue scheduling future SLA deadline checks using delay timestamps.',
        lane: 'PRODUCER & QUEUES',
        kind: 'queue',
        x: 225,
        y: 350,
        width: 185,
        height: 76,
      },
      {
        id: 'bullmq-redis',
        label: 'Redis Job Store',
        sublabel: 'Streams + Hash + ZSET',
        plainRole: 'Stores BullMQ job payloads, states, locks, and delayed schedules atomically via Redis Lua scripts.',
        lane: 'REDIS STORE',
        kind: 'cache',
        x: 445,
        y: 235,
        width: 185,
        height: 76,
      },
      {
        id: 'bullmq-state:waiting',
        label: 'State: Waiting',
        sublabel: 'Ready for pickup',
        plainRole: 'Jobs queued immediately waiting for an available worker concurrency slot.',
        lane: 'JOB STATES & WORKERS',
        kind: 'state',
        x: 685,
        y: 105,
        width: 180,
        height: 74,
      },
      {
        id: 'bullmq-state:delayed',
        label: 'State: Delayed',
        sublabel: 'Scheduled ZSET timer',
        plainRole: 'Future jobs waiting in a Redis sorted set until their scheduled timestamp arrives.',
        lane: 'JOB STATES & WORKERS',
        kind: 'state',
        x: 685,
        y: 375,
        width: 180,
        height: 74,
      },
      {
        id: 'bullmq-state:active',
        label: 'State: Active',
        sublabel: 'Locked by worker',
        plainRole: 'Job currently claimed by a worker with a lease lock so two workers never run it twice.',
        lane: 'JOB STATES & WORKERS',
        kind: 'state',
        x: 685,
        y: 240,
        width: 180,
        height: 74,
      },
      {
        id: 'bullmq-worker',
        label: 'BullMQ Worker Pool',
        sublabel: 'concurrency=5 | dev-sink',
        plainRole: 'Executes up to 5 concurrent jobs in Node.js and emits completion or error feedback.',
        lane: 'JOB STATES & WORKERS',
        kind: 'worker',
        x: 940,
        y: 240,
        width: 215,
        height: 76,
      },
      {
        id: 'bullmq-state:completed',
        label: 'State: Completed',
        sublabel: 'keep last 200 (24h)',
        plainRole: 'Job succeeded! Worker releases slot and records result cleanly.',
        lane: 'JOB STATES & WORKERS',
        kind: 'state',
        x: 940,
        y: 55,
        width: 215,
        height: 74,
      },
      {
        id: 'bullmq-state:retry',
        label: 'State: Retry Backoff',
        sublabel: 'Exponential backoff (1s, 2s, 4s)',
        plainRole: 'Transient failure moves job back cleanly with exponential wait before next attempt.',
        lane: 'JOB STATES & WORKERS',
        kind: 'state',
        x: 940,
        y: 385,
        width: 215,
        height: 72,
      },
      {
        id: 'bullmq-state:failed',
        label: 'State: Failed',
        sublabel: 'Max attempts exhausted',
        plainRole: 'Permanent failure after all 4 retry attempts fail.',
        lane: 'JOB STATES & WORKERS',
        kind: 'dlq',
        x: 940,
        y: 485,
        width: 215,
        height: 72,
      },
    ],
    edges: [
      { id: 'bp->qn', from: 'bullmq-producer', to: 'bullmq-queue:notifications', label: 'Add Job', plainDescription: 'Enqueues immediate notification job.' },
      { id: 'bp->qs', from: 'bullmq-producer', to: 'bullmq-queue:sla-timers', label: 'Add Delayed', plainDescription: 'Enqueues future SLA warning timer.' },
      { id: 'qn->br', from: 'bullmq-queue:notifications', to: 'bullmq-redis', plainDescription: 'Persists job hash + ID into Redis.' },
      { id: 'qs->br', from: 'bullmq-queue:sla-timers', to: 'bullmq-redis', plainDescription: 'Persists delayed job timestamp into Redis ZSET.' },
      { id: 'br->wait', from: 'bullmq-redis', to: 'bullmq-state:waiting', label: 'Waiting', plainDescription: 'Ready for immediate pickup.' },
      { id: 'br->delay', from: 'bullmq-redis', to: 'bullmq-state:delayed', label: 'Scheduled', plainDescription: 'Holds job until delay expires.' },
      { id: 'wait->act', from: 'bullmq-state:waiting', to: 'bullmq-state:active', label: 'Claim', plainDescription: 'Worker atomically moves job to Active.', bidirectional: true },
      { id: 'delay->act', from: 'bullmq-state:delayed', to: 'bullmq-state:active', label: 'Due', plainDescription: 'Promoted to Active when timer expires.' },
      { id: 'act->wrk', from: 'bullmq-state:active', to: 'bullmq-worker', label: 'Execute', plainDescription: 'Worker concurrency slot executes job handler.' },
      { id: 'wrk->done', from: 'bullmq-worker', to: 'bullmq-state:completed', label: 'Success', plainDescription: 'Job succeeded and marked completed.' },
      { id: 'wrk->ret', from: 'bullmq-worker', to: 'bullmq-state:retry', label: 'Backoff Retry', plainDescription: 'Error triggers exponential backoff retry.', dashed: true },
      { id: 'wrk->fail', from: 'bullmq-worker', to: 'bullmq-state:failed', label: 'Exhausted', plainDescription: 'Moved to Failed after exhausting max attempts.', dashed: true, curveOffset: 30 },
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
 * the active visualization mode (preserving exact boundaries across Unified and isolated views).
 */
export function resolveNodesForMode(
  event: VisualizerEvent,
  mode: VisualizerTechnology,
): { source: string; destination: string } | null {
  if (mode === 'unified') {
    const mapUnified = (node: string): string => {
      if (node === 'client') return 'u:client';
      if (node === 'api-server' || node === 'app') return 'u:api';
      if (node === 'postgres' || node === 'postgres-outbox' || node === 'pg-pool' || node === 'postgres-storage') {
        return 'u:postgres';
      }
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

    return { source: mapUnified(event.source), destination: mapUnified(event.destination) };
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
