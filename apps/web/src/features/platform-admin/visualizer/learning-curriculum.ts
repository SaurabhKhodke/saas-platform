import type {
  FaultExperimentKey,
  VisualizerProbeAction,
  VisualizerTechnology,
} from '@opspulse/shared-types';

export type LearningPathId =
  | 'redis'
  | 'postgres'
  | 'rabbitmq'
  | 'kafka'
  | 'bullmq'
  | 'combined';

export interface LearningPathSummary {
  id: LearningPathId;
  title: string;
  tagline: string;
  targetTech: VisualizerTechnology;
  topics: string[];
}

export interface QuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface GuidedLesson {
  id: string;
  pathId: LearningPathId;
  title: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Architecture Lab';
  estimatedMinutes: number;
  isArchitectureLab?: boolean;
  problemStatement: string;
  architectureSummary: string;
  targetTechnology: VisualizerTechnology;
  focusNodeIds: string[];
  isolateFocusNodes: boolean;
  primaryProbe?: {
    label: string;
    action: VisualizerProbeAction;
    payload?: Record<string, unknown>;
  };
  experimentControls?: Array<{
    label: string;
    action: VisualizerProbeAction;
    payload?: Record<string, unknown>;
    hint: string;
  }>;
  suggestedFault?: {
    label: string;
    experimentKey: FaultExperimentKey;
    parameters?: Record<string, unknown>;
    reason: string;
  };
  challenge: {
    title: string;
    goal: string;
    expectedObservation: string;
  };
  quiz: QuizQuestion[];
}

export const LEARNING_PATHS: ReadonlyArray<LearningPathSummary> = [
  {
    id: 'redis',
    title: '1. Redis (Caching & Speed)',
    tagline: 'Learn why apps cache hot reads in RAM, how hits vs misses work, TTL expiry, and cache outages.',
    targetTech: 'redis',
    topics: [
      'What problem Redis solves & in-memory storage',
      'Keys, values, SET & GET operations',
      'Cache Hit vs Cache Miss & Cache-Aside pattern',
      'Cache expiration (TTL) & invalidation (DEL)',
      'Data structures (Counters, Hashes, Lists) & Pub/Sub',
      'Eviction/LRU, persistence & Redis unavailability fallback',
    ],
  },
  {
    id: 'postgres',
    title: '2. PostgreSQL (Source of Truth)',
    tagline: 'Learn SQL queries, indexes, query plans, ACID transactions, pools, slow queries, and the Outbox pattern.',
    targetTech: 'postgres',
    topics: [
      'Relational tables, rows & primary/foreign keys',
      'Query lifecycle, SELECT/INSERT/UPDATE & EXPLAIN plans',
      'Indexes vs slow queries & connection pool contention',
      'ACID transactions, locks & database load',
      'Outbox Pattern (durable DB-driven events)',
    ],
  },
  {
    id: 'rabbitmq',
    title: '3. RabbitMQ (Work Queues)',
    tagline: 'Master Exchanges, bindings, routing keys, competing consumers, manual ACK/NACK, and Dead-Letter Queues.',
    targetTech: 'rabbitmq',
    topics: [
      'Why message queues decouple producers & consumers',
      'Exchanges (Direct, Topic, Fanout), bindings & routing keys',
      'Competing consumers vs broadcast copies',
      'Manual ACK, NACK, requeue, prefetch=10 & unacked counts',
      'Dead-Letter Exchanges (DLX), DLQs & slow consumer backlogs',
    ],
  },
  {
    id: 'kafka',
    title: '4. Apache Kafka (Event Streaming)',
    tagline: 'Explore append-only logs, 3-partition hashing, offsets, consumer groups, lag, rebalancing & replay.',
    targetTech: 'kafka',
    topics: [
      'Immutable event streaming vs transient queues',
      'Brokers, topics, partitions & key-based ordering',
      'Sequential offsets & manual offset commits',
      'Consumer groups, partition assignment & rebalancing',
      'Consumer lag, leader/replicas & Kafka vs RabbitMQ',
    ],
  },
  {
    id: 'bullmq',
    title: '5. BullMQ (Background Jobs)',
    tagline: 'Watch Redis-backed jobs move across Waiting, Delayed, Active, Worker Concurrency, Retries & Completed.',
    targetTech: 'bullmq',
    topics: [
      'Why HTTP servers offload emails/timers to background jobs',
      'How Redis stores BullMQ queues, hashes & delayed ZSETs',
      'Waiting -> Active -> Worker -> Completed lifecycle',
      'Concurrency slots, delayed SLA timers & stalled jobs',
      'Failures & exponential backoff retries',
    ],
  },
  {
    id: 'combined',
    title: '6. How Everything Works Together',
    tagline: 'Production Architecture Labs: follow a full customer request end-to-end across all 5 technologies.',
    targetTech: 'unified',
    topics: [
      'Synchronous HTTP vs Asynchronous event pipelines',
      'API -> Redis Cache -> PostgreSQL ACID + Outbox',
      'Outbox Relay fanning to RabbitMQ & Kafka simultaneously',
      'BullMQ background workers, Idempotency & Distributed Tracing',
      'Failure propagation, backpressure & recovery verification',
    ],
  },
];

export const GUIDED_LESSONS: ReadonlyArray<GuidedLesson> = [
  // ================= REDIS =================
  {
    id: 'redis-cache-aside',
    pathId: 'redis',
    title: 'Cache-Aside: Miss -> SET EX -> Hit',
    difficulty: 'Beginner',
    estimatedMinutes: 3,
    problemStatement:
      'Imagine 1,000 users open the same customer profile every second. Running 1,000 SQL SELECTs per second slows PostgreSQL down. Redis stores the result in RAM for 30s so repeated reads never touch the database.',
    architectureSummary:
      'Simplified flow: Application -> ioredis Client -> Redis Server -> Keyspace. Click "1) Clear Key" or run Lookup twice to contrast MISS + SET vs HIT!',
    targetTechnology: 'redis',
    focusNodeIds: ['app', 'redis-client', 'redis-server', 'redis-keyspace'],
    isolateFocusNodes: true,
    primaryProbe: {
      label: 'Run Redis GET Lookup',
      action: 'redis_cache_lookup',
      payload: { keySuffix: 'lesson-demo', ttlSeconds: 30 },
    },
    experimentControls: [
      {
        label: 'Invalidate Key (Force Next Miss)',
        action: 'redis_cache_invalidate',
        payload: { keySuffix: 'lesson-demo' },
        hint: 'Deletes the key from Redis using DEL so the very next Lookup demonstrates a Cache MISS followed by SET EX.',
      },
      {
        label: 'Run Repeat GET (Observe Cache HIT)',
        action: 'redis_cache_lookup',
        payload: { keySuffix: 'lesson-demo', ttlSeconds: 30 },
        hint: 'Within 30s TTL, Redis serves this key straight from memory in ~1ms.',
      },
    ],
    suggestedFault: {
      label: 'Break Redis Cache -> Watch PostgreSQL Fallback',
      experimentKey: 'redis_cache_unavailable',
      parameters: { mode: 'short_circuit' },
      reason: 'Forces ioredis to bypass cache reads so you can verify requests still return HTTP 200 via PostgreSQL fallback.',
    },
    challenge: {
      title: 'Challenge 1: Hit vs Miss Ratio',
      goal: 'Invalidate the key once, then trigger 3 Lookups in a row.',
      expectedObservation: 'The 1st Lookup emits redis.cache_miss + redis.command_set (1 DB fetch), while Lookups 2 & 3 emit redis.cache_hit (0 DB queries!).',
    },
    quiz: [
      {
        question: 'On a Cache MISS in our cacheService, what happens right after PostgreSQL returns fresh data?',
        options: [
          'Redis drops all other keys immediately',
          'Redis stores the fresh data with an EX expiration TTL for subsequent reads',
          'RabbitMQ broadcasts the key to every customer',
        ],
        correctIndex: 1,
        explanation: 'In Cache-Aside, a miss triggers a DB fetch followed by SET ... EX <ttlSeconds> so the next read is a fast HIT.',
      },
    ],
  },
  {
    id: 'redis-structures-ttl',
    pathId: 'redis',
    title: 'Redis Data Structures, TTL Countdown & DEL',
    difficulty: 'Beginner',
    estimatedMinutes: 3,
    problemStatement:
      'Redis is more than a simple GET/SET string store. Real applications use atomic counters (INCR for rate limits), Hashes (HSET), Lists (LPUSH/RPOP queues), and TTLs to auto-expire temporary memory.',
    architectureSummary:
      'Runs real atomic INCR, HSET/HGET, LPUSH/RPOP, EXPIRE, and TTL commands directly against your Redis container and inspects live key TTLs.',
    targetTechnology: 'redis',
    focusNodeIds: ['app', 'redis-client', 'redis-server', 'redis-keyspace'],
    isolateFocusNodes: true,
    primaryProbe: {
      label: 'Run Atomic INCR / Hash / List / TTL Lab',
      action: 'redis_ops_lab',
      payload: { keySuffix: 'structures', ttlSeconds: 30 },
    },
    experimentControls: [
      {
        label: 'Refresh / Repeat Counter (Watch INCR)',
        action: 'redis_ops_lab',
        payload: { keySuffix: 'structures', ttlSeconds: 15 },
        hint: 'Notice counter value increments atomically with zero race conditions and updates its TTL.',
      },
    ],
    challenge: {
      title: 'Challenge: TTL Inspection',
      goal: 'Click the "Keyspace & TTL Store" node after running the lab.',
      expectedObservation: 'Live keyspace table shows the exact remaining TTL countdown in seconds (redacted key values).',
    },
    quiz: [
      {
        question: 'Why does OpsPulse set an explicit EX TTL on cached entries?',
        options: [
          'So stale data expires automatically and RAM never fills indefinitely',
          'Because Redis cannot store JSON strings without EX',
          'To persist keys onto Kafka partitions',
        ],
        correctIndex: 0,
        explanation: 'Bounded TTLs guarantee eventual freshness even if invalidation misses, and prevent unbounded memory growth.',
      },
    ],
  },

  // ================= POSTGRESQL =================
  {
    id: 'postgres-queries-plans',
    pathId: 'postgres',
    title: 'Indexed SQL Queries, Pools & Query Plans',
    difficulty: 'Beginner',
    estimatedMinutes: 4,
    problemStatement:
      'PostgreSQL is our durable source of truth. Every read/write borrows a connection from the pool, runs an execution plan (hopefully an Index Scan rather than scanning millions of rows), and returns typed records.',
    architectureSummary:
      'Simplified flow: API Application -> Prisma Pool -> PostgreSQL Tables & Indexes. Inspect live pool connections and real EXPLAIN node types.',
    targetTechnology: 'postgres',
    focusNodeIds: ['app', 'pg-pool', 'postgres-storage'],
    isolateFocusNodes: true,
    primaryProbe: {
      label: 'Run Indexed Ticket Query + EXPLAIN',
      action: 'postgres_indexed_lookup',
    },
    experimentControls: [
      {
        label: 'Run Real Slow Query (350ms pg_sleep)',
        action: 'postgres_slow_query',
        payload: { delayMs: 350 },
        hint: 'Shows how a slow SQL query holds a connection slot and delays API completion.',
      },
    ],
    suggestedFault: {
      label: 'Inject Application ORM Query Delay',
      experimentKey: 'db_query_delay',
      parameters: { delayMs: 250 },
      reason: 'Adds bounded 250ms latency around business DB queries so you can compare baseline vs slow DB API p95.',
    },
    challenge: {
      title: 'Challenge: Contrast Fast vs Slow SQL',
      goal: 'Run the Indexed Query, then run the Slow Query probe and compare durations.',
      expectedObservation: 'Indexed lookup returns in ~1-5ms while the slow query emits a warning state (`postgres.slow_query`) taking ~350ms.',
    },
    quiz: [
      {
        question: 'Why is holding PostgreSQL connections open during slow queries dangerous under load?',
        options: [
          'It resets Redis TTLs to 0',
          'Connection pool slots are finite — slow queries exhaust available connections and queue incoming requests',
          'It deletes RabbitMQ bindings automatically',
        ],
        correctIndex: 1,
        explanation: 'Every concurrent slow query occupies a database connection slot; once saturated, all API endpoints stall waiting for a free connection.',
      },
    ],
  },
  {
    id: 'postgres-outbox-lab',
    pathId: 'postgres',
    title: 'Real-World Lab 5: Database + Transactional Outbox Pattern',
    difficulty: 'Architecture Lab',
    estimatedMinutes: 5,
    isArchitectureLab: true,
    problemStatement:
      'If your API saves a Ticket to PostgreSQL and then tries to publish to RabbitMQ, what happens if RabbitMQ crashes right between those two lines? You have a saved ticket with NO event (lost notification & workflow)! The Outbox Pattern fixes this.',
    architectureSummary:
      'API commits BOTH the Ticket AND an outbox_events row inside ONE atomic PostgreSQL transaction. Outbox Relay polls committed rows later so zero events are ever lost.',
    targetTechnology: 'postgres',
    focusNodeIds: ['app', 'pg-pool', 'postgres-storage', 'postgres-outbox'],
    isolateFocusNodes: true,
    primaryProbe: {
      label: 'Create Ticket + Atomic Outbox Row',
      action: 'ticket_full_flow',
      payload: { keySuffix: 'outbox-lab' },
    },
    suggestedFault: {
      label: 'Pause RabbitMQ Consumer -> Prove Outbox Durability',
      experimentKey: 'rabbitmq_consumer_paused',
      reason: 'Shows Ticket + Outbox commits succeeding in <30ms while downstream delivery catches up safely later.',
    },
    challenge: {
      title: 'Challenge: Atomicity Proof',
      goal: 'Click "Create Ticket + Atomic Outbox Row" and watch both PostgreSQL storage AND Outbox table nodes light up under the same traceId.',
      expectedObservation: 'Both Ticket.create and OutboxEvent.create appear correlated under one traceId before Outbox Relay relays them.',
    },
    quiz: [
      {
        question: 'Why write to outbox_events in PostgreSQL instead of calling RabbitMQ directly inside the HTTP handler?',
        options: [
          'Because RabbitMQ cannot accept JSON payloads',
          'One ACID DB transaction commits both business state and event together, preventing dual-write split-brain failures',
          'Outbox queries run faster than Redis RAM',
        ],
        correctIndex: 1,
        explanation: 'Two independent network systems (DB + Broker) cannot share a single transaction cleanly. Storing the event in PostgreSQL guarantees atomic persistence.',
      },
    ],
  },

  // ================= RABBITMQ =================
  {
    id: 'rabbitmq-exchange-routing',
    pathId: 'rabbitmq',
    title: 'Topic Exchanges, Bindings & Unmatched Direct Routes',
    difficulty: 'Beginner',
    estimatedMinutes: 4,
    problemStatement:
      'In RabbitMQ, producers never push directly into queues — they publish to an Exchange with a routing key. Watch how Topic wildcards (# and *) route ONE message into 3 queues, 2 queues, or 1 queue — and what happens when ZERO bindings match!',
    architectureSummary:
      'Producer -> Exchanges (opspulse.domain.events [topic] or opspulse.commands [direct]) -> Queues -> Manual ACK Consumers.',
    targetTechnology: 'rabbitmq',
    focusNodeIds: [
      'rmq-producer',
      'exchange:opspulse.domain.events',
      'exchange:opspulse.commands',
      'queue:ticket.assignment',
      'queue:workflow.trigger',
      'queue:ticket.audit',
      'consumer:ticket.assignment',
      'consumer:workflow.trigger',
      'consumer:ticket.audit',
    ],
    isolateFocusNodes: false,
    primaryProbe: {
      label: 'Publish "ticket.created" (Matches 3 Queues)',
      action: 'rabbitmq_topic_routing',
      payload: { routingKey: 'ticket.created' },
    },
    experimentControls: [
      {
        label: 'Publish "ticket.status_changed" (Matches 2 Queues)',
        action: 'rabbitmq_topic_routing',
        payload: { routingKey: 'ticket.status_changed' },
        hint: 'Matches ticket.# (workflow.trigger) and # (ticket.audit), skipping ticket.assignment!',
      },
      {
        label: 'Publish "customer.created" (Matches 1 Queue)',
        action: 'rabbitmq_topic_routing',
        payload: { routingKey: 'customer.created' },
        hint: 'Only catch-all # (ticket.audit) matches customer.created.',
      },
      {
        label: 'Publish Unmatched Direct Route (0 Queues)',
        action: 'rabbitmq_unmatched_direct',
        payload: { routingKey: 'visualizer.unmatched.route' },
        hint: 'Mandatory publish hits direct exchange with no matching binding -> RabbitMQ returns 312 NO_ROUTE back to Producer!',
      },
    ],
    challenge: {
      title: 'Challenge: Routing Pattern Accuracy',
      goal: 'Publish ticket.created, then ticket.status_changed, then an Unmatched Direct Route.',
      expectedObservation: 'Observe 3 -> 2 -> 0 queues matching based purely on real AMQP bindings.',
    },
    quiz: [
      {
        question: 'In RabbitMQ, which component actually evaluates the routing key and copies messages to bound queues?',
        options: ['The Consumer', 'The Exchange', 'PostgreSQL'],
        correctIndex: 1,
        explanation: 'Producers publish only to an Exchange; the Exchange evaluates bindings (exact, wildcard * / #, or fanout) to route to queues.',
      },
    ],
  },
  {
    id: 'rabbitmq-ack-retry-dlq',
    pathId: 'rabbitmq',
    title: 'Competing Consumers, Manual ACK, Requeue & DLQ',
    difficulty: 'Intermediate',
    estimatedMinutes: 5,
    problemStatement:
      'What happens when a consumer crashes mid-task? RabbitMQ holds messages as "Unacked" until the consumer sends Manual ACK. If processing fails repeatedly, it retries and eventually quarantines poison messages into a Dead-Letter Queue (*.dlq).',
    architectureSummary:
      'Queue -> Consumer (prefetch=10, manual ACK) -> Retry (x-retry-count) or Dead-Letter Exchange (opspulse.dlx) -> *.dlq.',
    targetTechnology: 'rabbitmq',
    focusNodeIds: [
      'rmq-producer',
      'exchange:opspulse.domain.events',
      'queue:ticket.audit',
      'consumer:ticket.audit',
      'exchange:opspulse.dlx',
      'dlq:operational',
    ],
    isolateFocusNodes: false,
    primaryProbe: {
      label: 'Send Message & Watch ACK',
      action: 'rabbitmq_topic_routing',
      payload: { routingKey: 'customer.created' },
    },
    suggestedFault: {
      label: 'Inject 3 Failures -> Watch Requeue & DLQ Route',
      experimentKey: 'partial_message_failure',
      parameters: { failAttemptsBeforeSuccess: '3', targetQueue: 'ticket.audit' },
      reason: 'Forces ticket.audit consumer to fail 3 times so you watch real requeue retries exhaust and route via opspulse.dlx to ticket.audit.dlq!',
    },
    challenge: {
      title: 'Challenge: Observe Backpressure & DLQ',
      goal: 'Start the suggested fault ("3 Failures"), then click "Send Message & Watch ACK". Stop the fault afterwards.',
      expectedObservation: 'Timeline shows message.delivered -> message.requeued (x2) -> message.rejected -> message.dead_lettered.',
    },
    quiz: [
      {
        question: 'Why does OpsPulse limit RabbitMQ retries to 2 and move exhausted messages to *.dlq?',
        options: [
          'To delete failed tickets from PostgreSQL',
          'So poison messages do not loop forever and starve healthy messages in the queue',
          'Because RabbitMQ drops messages after 1 second anyway',
        ],
        correctIndex: 1,
        explanation: 'Dead-Letter Queues isolate unprocessable messages safely so healthy consumer throughput stays uninterrupted.',
      },
    ],
  },

  // ================= KAFKA =================
  {
    id: 'kafka-partitions-offsets',
    pathId: 'kafka',
    title: 'Kafka Topics, 3 Partitions, Offsets & Consumer Group Commits',
    difficulty: 'Beginner',
    estimatedMinutes: 4,
    problemStatement:
      'Unlike RabbitMQ (which deletes messages after ACK), Kafka stores an immutable, ordered append-only log split into Partitions (0, 1, 2). Each message receives a permanent numeric Offset, and Consumer Groups track where they left off via committed offsets.',
    architectureSummary:
      'Producer (key=aggregateId) -> Kafka Broker -> Partitions [P0, P1, P2] -> Consumer Group -> Analytics Projection -> commitOffsets().',
    targetTechnology: 'kafka',
    focusNodeIds: [
      'kafka-producer',
      'kafka-broker',
      'partition:opspulse.ticket-events.v1:0',
      'partition:opspulse.ticket-events.v1:1',
      'partition:opspulse.ticket-events.v1:2',
      'kafka-consumer-group',
      'kafka-consumer-0',
      'kafka-projection',
    ],
    isolateFocusNodes: true,
    primaryProbe: {
      label: 'Produce 3 Keyed Events Across Partitions',
      action: 'kafka_partition_produce',
      payload: { count: 3 },
    },
    experimentControls: [
      {
        label: 'Produce Burst of 6 Events',
        action: 'kafka_partition_produce',
        payload: { count: 6 },
        hint: 'Watch different entity keys land across P0, P1, and P2 with sequential offsets!',
      },
    ],
    suggestedFault: {
      label: 'Pause Kafka Consumer -> Watch Consumer Lag Grow',
      experimentKey: 'kafka_consumer_paused',
      reason: 'Pauses KafkaJS partition consumption while producer still appends records cleanly — lag rises until you resume!',
    },
    challenge: {
      title: 'Challenge: Partition Lag & Catch-Up',
      goal: 'Run the Kafka Consumer Paused fault, produce 3 events, inspect Partition lag > 0, then stop the fault.',
      expectedObservation: 'High offset climbs while committed offset freezes (Lag > 0); stopping the fault commits offsets cleanly and drops Lag back to 0.',
    },
    quiz: [
      {
        question: 'If a Kafka topic has 3 partitions and a consumer group has 5 consumer instances, what happens to the extra 2 consumers?',
        options: [
          'They all read the exact same messages from Partition 0',
          'Each partition maps to at most 1 consumer in a group, so 2 consumers remain idle standby',
          'Kafka automatically creates 2 more partitions',
        ],
        correctIndex: 1,
        explanation: 'Kafka assigns each partition to only one consumer within a group to preserve message ordering per partition.',
      },
    ],
  },

  // ================= BULLMQ =================
  {
    id: 'bullmq-job-lifecycle',
    pathId: 'bullmq',
    title: 'Real-World Lab 3: BullMQ Background Job Lifecycle',
    difficulty: 'Architecture Lab',
    estimatedMinutes: 4,
    isArchitectureLab: true,
    problemStatement:
      'Sending an email or scheduling an SLA warning 2 hours in the future should NEVER delay the user’s HTTP click. BullMQ stores jobs in Redis, manages Waiting and Delayed timers, locks Active jobs per worker concurrency, and retries failures with exponential backoff.',
    architectureSummary:
      'API Producer -> Queue (notifications / sla-timers) -> Redis Job Store -> Waiting / Delayed -> Active -> Worker Pool -> Completed / Retry.',
    targetTechnology: 'bullmq',
    focusNodeIds: [
      'bullmq-producer',
      'bullmq-queue:notifications',
      'bullmq-queue:sla-timers',
      'bullmq-redis',
      'bullmq-state:waiting',
      'bullmq-state:delayed',
      'bullmq-state:active',
      'bullmq-worker',
      'bullmq-state:completed',
      'bullmq-state:retry',
    ],
    isolateFocusNodes: true,
    primaryProbe: {
      label: 'Enqueue Immediate Notification Job',
      action: 'bullmq_demo_job',
      payload: { delayMs: 0, count: 1 },
    },
    experimentControls: [
      {
        label: 'Enqueue 4 Concurrent Jobs (Observe Concurrency)',
        action: 'bullmq_demo_job',
        payload: { delayMs: 0, count: 4 },
        hint: 'Watch 4 jobs move concurrently through Waiting -> Active -> Worker -> Completed.',
      },
      {
        label: 'Schedule 4s Delayed SLA Timer Job',
        action: 'bullmq_demo_job',
        payload: { delayMs: 4000, count: 1 },
        hint: 'Job sits in State: Delayed for 4 seconds, then automatically promotes to Active -> Completed!',
      },
    ],
    suggestedFault: {
      label: 'Degrade Email Provider -> Watch Exponential Backoff Retry',
      experimentKey: 'notification_provider_degraded',
      parameters: { failureRatePercent: 100 },
      reason: 'Forces notification worker to fail cleanly and schedule 1s -> 2s -> 4s exponential backoff retries.',
    },
    challenge: {
      title: 'Challenge: Delayed vs Immediate States',
      goal: 'Schedule a 4s Delayed job and watch it enter Delayed first, then execute 4 seconds later!',
      expectedObservation: 'First event goes to bullmq-state:delayed; ~4 seconds later worker emits job.active -> job.completed.',
    },
    quiz: [
      {
        question: 'Where does BullMQ persist its Waiting, Delayed ZSET, and Active job locks?',
        options: ['Apache Kafka', 'RabbitMQ DLQ', 'Redis'],
        correctIndex: 2,
        explanation: 'BullMQ uses Redis data structures + atomic Lua scripts as its job state engine.',
      },
    ],
  },

  // ================= HOW EVERYTHING WORKS TOGETHER =================
  {
    id: 'arch-ecommerce-order-flow',
    pathId: 'combined',
    title: 'Real-World Lab 1: Order / Ticket Processing End-to-End',
    difficulty: 'Architecture Lab',
    estimatedMinutes: 6,
    isArchitectureLab: true,
    problemStatement:
      'Why does a real production SaaS backend combine Redis, PostgreSQL, BullMQ, RabbitMQ, and Kafka instead of using just one database? Watch ONE customer ticket request travel across every layer — each doing what it does best.',
    architectureSummary:
      'Client -> API -> Redis Cache Invalidation & PostgreSQL ACID + Outbox -> BullMQ (emails & SLA timer) + Outbox Relay -> RabbitMQ (auto-route/workflow/audit) & Kafka (analytics projections).',
    targetTechnology: 'unified',
    focusNodeIds: [
      'u:client',
      'u:api',
      'u:redis',
      'u:postgres',
      'u:bullmq',
      'u:outbox',
      'u:rabbitmq',
      'u:kafka',
    ],
    isolateFocusNodes: false,
    primaryProbe: {
      label: 'Execute Full End-to-End Ticket/Order Flow',
      action: 'ticket_full_flow',
      payload: { keySuffix: 'full-flow' },
    },
    suggestedFault: {
      label: 'Break PostgreSQL Speed -> Watch End-to-End Impact',
      experimentKey: 'db_query_delay',
      parameters: { delayMs: 300 },
      reason: 'Slows DB operations cleanly so you see synchronous HTTP latency spike while async workers continue safely.',
    },
    challenge: {
      title: 'Challenge: Trace One Request Across 5 Systems',
      goal: 'Click "Execute Full End-to-End Ticket/Order Flow", wait ~2s, then click "Step Forward" to walk through every hop under ONE Trace ID!',
      expectedObservation: 'A single traceId connects API, Redis DEL, PostgreSQL INSERT + Outbox, BullMQ enqueue, Outbox Relay, RabbitMQ ACKs, and Kafka offset commit.',
    },
    quiz: [
      {
        question: 'Why does the client get an HTTP 201 response BEFORE Kafka or RabbitMQ finishes processing?',
        options: [
          'Because Kafka lost the message',
          'Because async side-effects run outside the synchronous HTTP request via Outbox and BullMQ (eventual consistency)',
          'Because PostgreSQL skipped saving the ticket',
        ],
        correctIndex: 1,
        explanation: 'Once PostgreSQL commits the ticket + outbox row atomically, the user gets an instant response while async workers handle downstream tasks.',
      },
    ],
  },
  {
    id: 'arch-catalog-caching',
    pathId: 'combined',
    title: 'Real-World Lab 2: Product Catalog & Redis Read Caching',
    difficulty: 'Architecture Lab',
    estimatedMinutes: 4,
    isArchitectureLab: true,
    problemStatement:
      'Compare synchronous read latency when data is served from PostgreSQL on a cold Cache Miss versus Redis RAM on a warm Cache Hit.',
    architectureSummary:
      'Client -> API -> Redis (GET) -> [only on miss: PostgreSQL SELECT -> Redis SET EX] -> Client Response.',
    targetTechnology: 'unified',
    focusNodeIds: ['u:client', 'u:api', 'u:redis', 'u:postgres'],
    isolateFocusNodes: true,
    primaryProbe: {
      label: 'Step 1: Warm Lookup (Miss -> SET EX)',
      action: 'redis_cache_lookup',
      payload: { keySuffix: 'catalog-product-42', ttlSeconds: 45 },
    },
    experimentControls: [
      {
        label: 'Step 2: Repeat Read (Fast Cache HIT)',
        action: 'redis_cache_lookup',
        payload: { keySuffix: 'catalog-product-42', ttlSeconds: 45 },
        hint: 'Notice u:postgres stays idle on Cache HIT!',
      },
      {
        label: 'Step 3: Reset (Invalidate Key)',
        action: 'redis_cache_invalidate',
        payload: { keySuffix: 'catalog-product-42' },
        hint: 'Clears the key cleanly so you can test Cache Miss again.',
      },
    ],
    suggestedFault: {
      label: 'Simulate Redis Outage During Catalog Reads',
      experimentKey: 'redis_cache_unavailable',
      parameters: { mode: 'short_circuit' },
      reason: 'Verifies catalog reads survive a Redis outage by falling back cleanly to PostgreSQL.',
    },
    challenge: {
      title: 'Challenge: Prove Zero DB Queries on Hits',
      goal: 'Invalidate product-42, query twice, and compare events.',
      expectedObservation: 'First query triggers miss + set; second query finishes on u:redis with zero DB activity.',
    },
    quiz: [
      {
        question: 'In a Cache-Aside read hit, which node does NOT need to execute a query?',
        options: ['Redis', 'PostgreSQL', 'API Server'],
        correctIndex: 1,
        explanation: 'When Redis holds a valid cached copy, PostgreSQL is skipped completely, drastically reducing DB load.',
      },
    ],
  },
  {
    id: 'arch-event-driven-vs-streaming',
    pathId: 'combined',
    title: 'Real-World Lab 4: Queue Messaging (RabbitMQ) vs Event Streaming (Kafka)',
    difficulty: 'Architecture Lab',
    estimatedMinutes: 4,
    isArchitectureLab: true,
    problemStatement:
      'Beginners often confuse RabbitMQ and Kafka because both move asynchronous events. RabbitMQ excels at smart routing and per-message task queues; Kafka excels at durable ordered event logs and replayable analytics.',
    architectureSummary:
      'Outbox Relay publishes the EXACT SAME business event to RabbitMQ (task queues deleted on ACK) AND Kafka (append-only partitions kept for replay).',
    targetTechnology: 'unified',
    focusNodeIds: ['u:postgres', 'u:outbox', 'u:rabbitmq', 'u:kafka'],
    isolateFocusNodes: true,
    primaryProbe: {
      label: 'Trigger Outbox Fan-Out to Both Brokers',
      action: 'ticket_full_flow',
      payload: { keySuffix: 'dual-broker' },
    },
    suggestedFault: {
      label: 'Pause Kafka Consumer Only (RabbitMQ Keeps Working)',
      experimentKey: 'kafka_consumer_paused',
      reason: 'Shows complete isolation: operational workflows in RabbitMQ continue while only Kafka analytics lag builds safely.',
    },
    challenge: {
      title: 'Challenge: Contrast Deletion vs Retention',
      goal: 'Run the fan-out and compare Queue Explorer afterwards.',
      expectedObservation: 'RabbitMQ queues drain back to 0 ready messages after ACK, whereas Kafka partitions retain all historical offsets.',
    },
    quiz: [
      {
        question: 'What happens to a RabbitMQ message after its consumer ACKs it vs a Kafka message after offset commit?',
        options: [
          'Both are deleted immediately',
          'RabbitMQ removes it from the queue; Kafka keeps it in the partition log until retention expires',
          'Kafka deletes it and RabbitMQ saves it forever',
        ],
        correctIndex: 1,
        explanation: 'RabbitMQ tracks per-message acknowledgement and deletes upon ACK; Kafka tracks consumer offset bookmarks over a retained log.',
      },
    ],
  },
];
