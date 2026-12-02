import type { VisualizerEvent } from '@opspulse/shared-types';

export interface GlossaryEntry {
  term: string;
  plainMeaning: string;
}

export const BACKEND_GLOSSARY: Record<string, GlossaryEntry> = {
  'Cache Hit': {
    term: 'Cache Hit',
    plainMeaning: 'Requested data was already in fast RAM (Redis), so the database did not need to be queried.',
  },
  'Cache Miss': {
    term: 'Cache Miss',
    plainMeaning: 'Requested data was not in Redis, so the application falls back to PostgreSQL and stores a copy for next time.',
  },
  TTL: {
    term: 'TTL (Time To Live)',
    plainMeaning: 'Countdown in seconds after which Redis automatically deletes a cached key so stale data expires.',
  },
  Broker: {
    term: 'Broker',
    plainMeaning: 'Intermediary messaging server (like RabbitMQ or Kafka) that decouples producers from consumers.',
  },
  Exchange: {
    term: 'Exchange (RabbitMQ)',
    plainMeaning: 'Router that receives messages from producers and decides which queues receive copies using bindings.',
  },
  Acknowledgement: {
    term: 'Manual ACK',
    plainMeaning: 'Signal sent by a consumer telling RabbitMQ the work is safely finished and the message can be deleted.',
  },
  'Dead-Letter Queue': {
    term: 'Dead-Letter Queue (DLQ)',
    plainMeaning: 'Quarantine queue where repeatedly failing messages go after retries are exhausted, preventing queue blockage.',
  },
  Partition: {
    term: 'Partition (Kafka)',
    plainMeaning: 'An ordered, append-only shard of a Kafka topic. Records with the same entity key land in the same partition.',
  },
  Offset: {
    term: 'Offset (Kafka)',
    plainMeaning: 'Sequential integer ID given to each record inside a Kafka partition, like a bookmark in a log.',
  },
  'Consumer Lag': {
    term: 'Consumer Lag',
    plainMeaning: 'Number of unread messages between the latest partition offset and the consumer group’s committed offset.',
  },
  'Outbox Pattern': {
    term: 'Transactional Outbox',
    plainMeaning: 'Writing an event row into PostgreSQL inside the SAME transaction as business data so events are never lost.',
  },
  Backpressure: {
    term: 'Backpressure',
    plainMeaning: 'Queue depth or consumer lag growing when producers send work faster than workers can finish.',
  },
  Idempotency: {
    term: 'Idempotency',
    plainMeaning: 'Safely ignoring duplicate deliveries (via inbox_processed_messages) so the same side effect never runs twice.',
  },
  'Eventual Consistency': {
    term: 'Eventual Consistency',
    plainMeaning: 'Background consumers/projections catch up asynchronously milliseconds later rather than blocking the HTTP caller.',
  },
};

export interface StepExplanation {
  headline: string;
  whatHappened: string;
  componentInvolved: string;
  whyItHappened: string;
  whyComponentExists: string;
  whatHappensNext: string;
  ifItFailed: string;
  technicalSummary: string;
  glossaryTerms: GlossaryEntry[];
}

function terms(...keys: Array<keyof typeof BACKEND_GLOSSARY>): GlossaryEntry[] {
  return keys.map((k) => BACKEND_GLOSSARY[k]).filter((v): v is GlossaryEntry => Boolean(v));
}

export function explainVisualizerEvent(ev: VisualizerEvent): StepExplanation {
  const m = ev.metadata ?? {};

  // 1. REDIS EXPLANATIONS
  if (ev.technology === 'redis') {
    if (ev.eventType === 'redis.command_initiated' || ev.eventType === 'redis.command_get') {
      return {
        headline: 'Application checks Redis before hitting PostgreSQL',
        componentInvolved: 'Redis Client (ioredis) -> Redis Server',
        whatHappened: `The service asked Redis for key "${String(m.key ?? 'cache key')}" before touching the primary database.`,
        whyItHappened: 'Reads use the Cache-Aside pattern: check fast in-memory Redis first.',
        whyComponentExists: 'Redis holds hot data in RAM so repeated requests finish in ~1ms instead of hitting disk-backed SQL.',
        whatHappensNext: 'Redis looks up the key in memory and responds either Hit (found) or Miss (not found).',
        ifItFailed: 'Our ioredis client uses fast timeouts & fallback: the API logs a cache error and falls back cleanly to PostgreSQL.',
        technicalSummary: `GET ${String(m.key ?? '')} via ${ev.source} -> ${ev.destination}`,
        glossaryTerms: terms('Cache Hit', 'Cache Miss'),
      };
    }
    if (ev.eventType === 'redis.cache_hit' || (ev.eventType === 'redis.key_lookup' && ev.status === 'hit')) {
      return {
        headline: 'Cache HIT — served straight from Redis memory!',
        componentInvolved: 'Redis Keyspace',
        whatHappened: `Redis found the requested key in RAM (${ev.durationMs ?? '<1'}ms) and returned it immediately.`,
        whyItHappened: 'A previous request already populated this key and its TTL has not expired yet.',
        whyComponentExists: 'Serving hits from memory eliminates unnecessary PostgreSQL queries under heavy read traffic.',
        whatHappensNext: 'The API returns the cached response immediately — zero database query needed!',
        ifItFailed: 'Without Redis hits, every concurrent read would hit PostgreSQL and raise DB CPU/pool usage.',
        technicalSummary: `GET HIT (${ev.durationMs ?? 0}ms) key=${String(m.key ?? '')}`,
        glossaryTerms: terms('Cache Hit', 'TTL'),
      };
    }
    if (ev.eventType === 'redis.cache_miss' || (ev.eventType === 'redis.key_lookup' && ev.status === 'miss')) {
      return {
        headline: 'Cache MISS — key not found in Redis',
        componentInvolved: 'Redis Keyspace -> Application',
        whatHappened: 'Redis did not find the requested key (it was never cached, expired, or invalidated).',
        whyItHappened: 'On a cold cache or after data changes, the old entry is absent so stale data is never served.',
        whyComponentExists: 'Redis acts as an ephemeral speedup layer, not the permanent source of truth.',
        whatHappensNext: 'The application queries PostgreSQL for the canonical record and writes it into Redis with a TTL.',
        ifItFailed: 'If PostgreSQL is also unreachable during a cache miss, the read fails cleanly with an error.',
        technicalSummary: `GET MISS (nil) key=${String(m.key ?? '')}`,
        glossaryTerms: terms('Cache Miss', 'TTL'),
      };
    }
    if (
      ev.eventType === 'redis.command_set' ||
      ev.eventType === 'redis.key_written' ||
      ev.eventType === 'redis.set_confirmed'
    ) {
      return {
        headline: `Stored data in Redis with ${String(m.ttlSeconds ?? 30)}s expiration (TTL)`,
        componentInvolved: 'Redis Keyspace',
        whatHappened: `After fetching fresh data, the application saved it in Redis with a ${String(m.ttlSeconds ?? 30)}s Time-To-Live.`,
        whyItHappened: 'Populating Redis warms the cache so the next request gets a fast Cache Hit.',
        whyComponentExists: 'TTLs ensure cached entries automatically expire so memory does not fill up with outdated records.',
        whatHappensNext: 'Subsequent reads within the TTL window will hit Redis instead of querying PostgreSQL.',
        ifItFailed: 'The app treats cache writes as best-effort: the user still gets the PostgreSQL response safely.',
        technicalSummary: `SET EX ${String(m.ttlSeconds ?? '')}s key=${String(m.key ?? '')}`,
        glossaryTerms: terms('Cache Hit', 'TTL'),
      };
    }
    if (
      ev.eventType === 'redis.command_del' ||
      ev.eventType === 'redis.command_scan_del' ||
      ev.eventType === 'redis.key_deleted'
    ) {
      return {
        headline: 'Cache Invalidated — deleted outdated keys',
        componentInvolved: 'Redis Server -> Keyspace',
        whatHappened: 'The service removed stale cached keys after underlying database data changed or during cleanup.',
        whyItHappened: 'Keeping stale cache entries after a write would show users outdated information.',
        whyComponentExists: 'Cache invalidation keeps Redis consistent with PostgreSQL mutations.',
        whatHappensNext: 'The next read will see a Cache Miss, pull fresh rows from PostgreSQL, and re-warm Redis.',
        ifItFailed: 'If invalidation fails transiently, keys still self-heal once their TTL expires.',
        technicalSummary: `DEL/SCAN+DEL key=${String(m.key ?? m.prefix ?? '')}`,
        glossaryTerms: terms('TTL', 'Cache Miss'),
      };
    }
    if (ev.eventType === 'redis.cache_fault') {
      return {
        headline: 'Redis Fault Detected — graceful fallback to PostgreSQL',
        componentInvolved: 'ioredis Client -> Redis Server',
        whatHappened: 'Redis cache read was bypassed/failed due to an injected fault simulation.',
        whyItHappened: 'Demonstrates cache outage resilience without crashing user-facing requests.',
        whyComponentExists: 'Resilient systems treat cache outages as a latency fallback, not a total site outage.',
        whatHappensNext: 'The API transparently fetches canonical data from PostgreSQL and returns HTTP 200.',
        ifItFailed: 'Database read traffic rises sharply because 100% of reads bypass the cache.',
        technicalSummary: `FAULT ${String(m.faultMode ?? '')} -> PostgreSQL fallback`,
        glossaryTerms: terms('Cache Miss'),
      };
    }
    return {
      headline: `Executed Redis command (${String(m.command ?? ev.eventType)})`,
      componentInvolved: 'Redis Server -> Keyspace',
      whatHappened: ev.label ?? 'Executed an atomic in-memory Redis data structure operation.',
      whyItHappened: 'Demonstrates atomic counters, hashes, lists, and TTL inspections in RAM.',
      whyComponentExists: 'Redis provides specialized data structures (Hashes, Lists, Counters) beyond plain strings.',
      whatHappensNext: 'Key stays in memory until overwritten, deleted, or expired by its TTL.',
      ifItFailed: 'Client fails fast with command timeout without blocking unrelated requests.',
      technicalSummary: JSON.stringify(m),
      glossaryTerms: terms('TTL'),
    };
  }

  // 2. POSTGRESQL EXPLANATIONS
  if (ev.technology === 'postgres') {
    if (ev.eventType === 'postgres.slow_query') {
      return {
        headline: 'Slow PostgreSQL Query Detected',
        componentInvolved: 'Prisma Pool -> PostgreSQL Storage',
        whatHappened: `SQL execution took ${ev.durationMs ?? 0}ms, holding a database connection pool slot longer than normal.`,
        whyItHappened: 'Simulated slow query / missing index / heavy scan delayed the database response.',
        whyComponentExists: 'PostgreSQL executes durable relational SQL queries and enforces schemas/constraints.',
        whatHappensNext: 'API response time increases proportionally, and concurrent callers may wait for pool connections.',
        ifItFailed: 'Sustained slow queries can exhaust the connection pool and cause HTTP 503 timeouts across the API.',
        technicalSummary: `${ev.label ?? ev.eventType} (${ev.durationMs ?? 0}ms)`,
        glossaryTerms: terms('Backpressure'),
      };
    }
    if (ev.eventType === 'postgres.mutation' || String(m.model) === 'OutboxEvent') {
      return {
        headline:
          String(m.model) === 'OutboxEvent'
            ? 'Outbox Event Written Inside Same ACID Transaction'
            : `PostgreSQL Write (${String(m.model ?? 'Table')}.${String(m.operation ?? 'write')})`,
        componentInvolved: 'Prisma Pool -> PostgreSQL / Outbox Table',
        whatHappened:
          String(m.model) === 'OutboxEvent'
            ? 'An outbox_events row was committed atomically alongside the business record.'
            : `PostgreSQL durably persisted business data (${ev.durationMs ?? 0}ms).`,
        whyItHappened: 'Canonical mutations are written safely to PostgreSQL first before publishing async broker messages.',
        whyComponentExists: 'Writing data + outbox row in ONE ACID transaction guarantees we never save a ticket without emitting its event.',
        whatHappensNext: 'Outbox Relay worker will poll this committed row and deliver it to RabbitMQ and Kafka.',
        ifItFailed: 'The whole transaction rolls back cleanly so zero half-written or orphaned events exist.',
        technicalSummary: `${String(m.model ?? '')}.${String(m.operation ?? '')} (${ev.durationMs ?? 0}ms)`,
        glossaryTerms: terms('Outbox Pattern'),
      };
    }
    return {
      headline: `PostgreSQL Query Completed (${ev.durationMs ?? 0}ms)`,
      componentInvolved: 'API -> Prisma Pool -> PostgreSQL',
      whatHappened: ev.label ?? 'PostgreSQL executed a parameterized read query and returned canonical rows.',
      whyItHappened: 'Canonical relational queries run against indexed PostgreSQL tables.',
      whyComponentExists: 'PostgreSQL provides strict relational integrity, indexes, and transactional durability.',
      whatHappensNext: 'Data returns up the stack to the API (and may warm Redis cache).',
      ifItFailed: 'If PostgreSQL becomes unreachable, /health/ready fails and writes return 503 cleanly.',
      technicalSummary: `${ev.eventType} ${JSON.stringify(m)}`,
      glossaryTerms: terms('Outbox Pattern'),
    };
  }

  // 3. RABBITMQ EXPLANATIONS
  if (ev.technology === 'rabbitmq') {
    if (ev.eventType === 'message.published') {
      return {
        headline: `Published message to Exchange "${String(m.exchange ?? 'exchange')}"`,
        componentInvolved: 'Producer -> RabbitMQ Exchange',
        whatHappened: `Producer sent routing key "${String(m.routingKey ?? '')}" to a ${String(m.exchangeType ?? 'topic')} Exchange with publisher confirmation.`,
        whyItHappened: 'In RabbitMQ, producers never send directly to queues — they publish to Exchanges which handle routing.',
        whyComponentExists: 'Decouples producers from downstream consumers; multiple independent workflows can bind to one event.',
        whatHappensNext: 'The Exchange compares the routing key against every queue binding pattern.',
        ifItFailed: 'Because Outbox Relay uses publisher confirms, an unconfirmed failure keeps the Outbox row PENDING for safe retry.',
        technicalSummary: `exchange=${String(m.exchange ?? '')} key=${String(m.routingKey ?? '')}`,
        glossaryTerms: terms('Broker', 'Exchange'),
      };
    }
    if (ev.eventType === 'message.routed') {
      return {
        headline: `Binding "${String(m.bindingPattern ?? '')}" matched queue "${String(m.queue ?? '')}"`,
        componentInvolved: 'RabbitMQ Exchange -> Bound Queue',
        whatHappened: `Routing key "${String(m.routingKey ?? '')}" matched "${String(m.bindingPattern ?? '')}", placing a copy in queue "${String(m.queue ?? '')}".`,
        whyItHappened: 'Topic exchanges deliver copies to EVERY queue whose wildcard binding matches.',
        whyComponentExists: 'Lets different services subscribe to exact events (ticket.created), wildcards (ticket.#), or all events (#).',
        whatHappensNext: 'One available competing consumer attached to that queue pulls the message for processing.',
        ifItFailed: 'If no consumer is connected or consumers are paused, messages stay safely buffered inside the queue.',
        technicalSummary: `binding=${String(m.bindingPattern ?? '')} -> queue=${String(m.queue ?? '')}`,
        glossaryTerms: terms('Exchange', 'Backpressure'),
      };
    }
    if (ev.eventType === 'message.returned' || ev.eventType === 'message.unrouted') {
      return {
        headline: 'No Queue Matched — Broker Returned Message (NO_ROUTE)',
        componentInvolved: 'RabbitMQ Exchange -> Producer',
        whatHappened: `Routing key "${String(m.routingKey ?? '')}" matched zero queue bindings on exchange "${String(m.exchange ?? '')}".`,
        whyItHappened: 'Mandatory publishing instructs RabbitMQ to bounce unmatched messages via basic.return instead of dropping them silently.',
        whyComponentExists: 'Makes routing configuration mistakes immediately visible to producers.',
        whatHappensNext: 'Nothing is enqueued into any queue; the producer receives the return notice.',
        ifItFailed: 'Without mandatory=true or an alternate exchange, unmatched messages vanish silently.',
        technicalSummary: `replyCode=${String(m.replyCode ?? 312)} (${String(m.replyText ?? 'NO_ROUTE')})`,
        glossaryTerms: terms('Exchange', 'Broker'),
      };
    }
    if (ev.eventType === 'message.delivered') {
      return {
        headline: `Delivered to Consumer (prefetch=10, manual ACK required)`,
        componentInvolved: `Queue "${String(m.queue ?? '')}" -> Consumer`,
        whatHappened: `RabbitMQ delivered delivery tag #${String(m.deliveryTag ?? '')} to ONE consumer. It stays Unacked until acknowledged.`,
        whyItHappened: 'Competing consumers share a queue’s workload — one message goes to one available consumer, not all of them.',
        whyComponentExists: 'Allows horizontal scaling by adding consumers while bounding memory via prefetch=10.',
        whatHappensNext: 'Consumer verifies idempotency, updates PostgreSQL, and sends ACK (or NACK/retry on error).',
        ifItFailed: 'If the consumer crashes before ACKing, RabbitMQ automatically redelivers the unacked message to another consumer.',
        technicalSummary: `queue=${String(m.queue ?? '')} deliveryTag=${String(m.deliveryTag ?? '')} retry=${String(m.retryCount ?? 0)}`,
        glossaryTerms: terms('Acknowledgement', 'Idempotency'),
      };
    }
    if (ev.eventType === 'message.acknowledged') {
      return {
        headline: `Consumer Sent Manual ACK (${String(m.outcome ?? 'ACKED')})`,
        componentInvolved: `Consumer -> Queue "${String(m.queue ?? '')}"`,
        whatHappened: `Consumer finished processing (${ev.durationMs ?? 0}ms) and sent manual ACK to remove the message from the queue.`,
        whyItHappened: 'Sending ACK only AFTER DB commit guarantees at-least-once processing without premature message loss.',
        whyComponentExists: 'Cleanly clears completed work from RabbitMQ RAM/disk.',
        whatHappensNext: 'Queue depth drops by 1 and the consumer frees a prefetch slot for the next message.',
        ifItFailed: 'Duplicate deliveries are caught safely by inbox_processed_messages idempotency.',
        technicalSummary: `ACK queue=${String(m.queue ?? '')} outcome=${String(m.outcome ?? '')}`,
        glossaryTerms: terms('Acknowledgement', 'Idempotency'),
      };
    }
    if (ev.eventType === 'message.requeued') {
      return {
        headline: `Transient Error — Requeued Retry #${String(m.nextRetryCount ?? 1)}/${String(m.maxRetries ?? 2)}`,
        componentInvolved: `Consumer -> Queue "${String(m.queue ?? '')}"`,
        whatHappened: 'Consumer failed temporarily and requeued the message with an incremented x-retry-count header.',
        whyItHappened: String(m.errorSummary ?? 'Transient processing failure triggered automatic bounded retry.'),
        whyComponentExists: 'Short glitches resolve cleanly on retry instead of immediately throwing messages into a DLQ.',
        whatHappensNext: 'RabbitMQ delivers the retry attempt back to a consumer.',
        ifItFailed: 'Once retryCount exceeds maxRetries (2), the consumer rejects without requeue into the Dead-Letter Exchange.',
        technicalSummary: `requeue retry=${String(m.nextRetryCount ?? '')}/${String(m.maxRetries ?? '')}`,
        glossaryTerms: terms('Dead-Letter Queue', 'Acknowledgement'),
      };
    }
    if (ev.eventType === 'message.rejected' || ev.eventType === 'message.dead_lettered') {
      return {
        headline: `Retries Exhausted — Routed to Dead-Letter Queue`,
        componentInvolved: 'Consumer -> DLX -> *.dlq',
        whatHappened: 'After exhausting max retries, the consumer called NACK (requeue=false), sending the message via opspulse.dlx to *.dlq.',
        whyItHappened: 'Infinite requeueing of poison messages would spin CPU and starve healthy messages.',
        whyComponentExists: 'DLQs isolate broken events cleanly for engineering inspection and replay.',
        whatHappensNext: 'Queue depth returns to healthy 0 while the DLQ holds the failed record for investigation.',
        ifItFailed: 'Operators inspect Queue Explorer or DLQ depths and remediate before replaying.',
        technicalSummary: `NACK requeue=false -> ${String(m.dlq ?? 'DLQ')}`,
        glossaryTerms: terms('Dead-Letter Queue'),
      };
    }
  }

  // 4. KAFKA EXPLANATIONS
  if (ev.technology === 'kafka') {
    if (ev.eventType === 'record.produced') {
      return {
        headline: `Kafka Producer Sent Keyed Record (acks=-1)`,
        componentInvolved: 'Outbox Kafka Producer -> Kafka Broker',
        whatHappened: `Producer hashed entity key "${String(m.key ?? '').slice(0, 8)}..." and waited for full broker ack (acks=-1).`,
        whyItHappened: 'Using aggregateId as partition key guarantees strict per-entity event ordering inside one partition.',
        whyComponentExists: 'Kafka provides an immutable, replayable distributed event log unlike transient queues.',
        whatHappensNext: 'Kafka appends the record to the chosen partition and assigns a permanent offset.',
        ifItFailed: 'Outbox Relay leaves the Kafka destination pending and retries cleanly with backoff.',
        technicalSummary: `topic=${String(m.topic ?? '')} key=${String(m.key ?? '')} acks=-1`,
        glossaryTerms: terms('Broker', 'Partition'),
      };
    }
    if (ev.eventType === 'partition.appended') {
      return {
        headline: `Appended to Partition ${String(m.partition ?? 0)} @ Offset ${String(m.offset ?? 0)}`,
        componentInvolved: `Kafka Broker -> Partition ${String(m.partition ?? 0)}`,
        whatHappened: `Kafka durably appended the record to Partition ${String(m.partition ?? 0)} of "${String(m.topic ?? '')}" at offset ${String(m.offset ?? 0)}.`,
        whyItHappened: 'Each partition is an ordered log; offsets increase strictly (+1) per appended record.',
        whyComponentExists: 'Partitions allow Kafka topics to scale horizontally across consumer group members.',
        whatHappensNext: 'The consumer assigned to this partition fetches records starting from its committed offset.',
        ifItFailed: 'Because records stay retained in the log, consumers can always catch up or replay later.',
        technicalSummary: `partition=${String(m.partition ?? 0)} offset=${String(m.offset ?? 0)}`,
        glossaryTerms: terms('Partition', 'Offset'),
      };
    }
    if (ev.eventType === 'record.fetched' || ev.eventType === 'consumer.assigned_delivery') {
      return {
        headline: `Consumer Group Fetched Record from Partition ${String(m.partition ?? 0)}`,
        componentInvolved: 'Partition -> Consumer Group -> Consumer Instance',
        whatHappened: `Group "${String(m.consumerGroup ?? 'analytics')}" delivered offset ${String(m.offset ?? 0)} to the consumer assigned Partition ${String(m.partition ?? 0)}.`,
        whyItHappened: 'Within a consumer group, each partition is owned by ONLY ONE consumer at a time so offsets stay ordered.',
        whyComponentExists: 'Prevents two consumers in the same group from processing the same partition record simultaneously.',
        whatHappensNext: 'Consumer updates analytics projections in PostgreSQL before committing the offset.',
        ifItFailed: 'If consumer is paused, records stay safely in the partition and Consumer Lag rises.',
        technicalSummary: `fetch P${String(m.partition ?? 0)} offset=${String(m.offset ?? 0)}`,
        glossaryTerms: terms('Consumer Lag', 'Partition', 'Offset'),
      };
    }
    if (ev.eventType === 'projection.updated') {
      return {
        headline: `Analytics Read Model Updated (${String(m.outcome ?? 'PROJECTED')})`,
        componentInvolved: 'Kafka Consumer -> PostgreSQL Read Model',
        whatHappened: `Upserted analytics_event_projections and checked inbox deduplication (${ev.durationMs ?? 0}ms).`,
        whyItHappened: 'Separating analytics projections from transactional writes keeps CRM API writes fast.',
        whyComponentExists: 'Demonstrates Eventual Consistency & Replayable Read Models.',
        whatHappensNext: 'Consumer explicitly commits the next offset back to Kafka.',
        ifItFailed: 'If DB write fails before commitOffsets(), Kafka redelivers from the previous committed offset.',
        technicalSummary: `outcome=${String(m.outcome ?? '')} P${String(m.partition ?? 0)} offset=${String(m.offset ?? 0)}`,
        glossaryTerms: terms('Eventual Consistency', 'Idempotency'),
      };
    }
    if (ev.eventType === 'offset.committed') {
      return {
        headline: `Committed Offset -> ${String(m.committedOffset ?? 0)} on Partition ${String(m.partition ?? 0)}`,
        componentInvolved: 'Consumer Instance -> Kafka Partition Offsets',
        whatHappened: `Consumer explicitly saved bookmark offset ${String(m.committedOffset ?? 0)} (autoCommit=false).`,
        whyItHappened: 'Committing AFTER DB projection guarantees no processed records are skipped if the consumer restarts.',
        whyComponentExists: 'Tracks exact consumer group progress and determines Consumer Lag (highOffset - committedOffset).',
        whatHappensNext: 'Consumer Lag drops back to 0 once caught up to partition high watermark.',
        ifItFailed: 'If commit fails, consumer restarts from old offset and inbox deduplication skips duplicates safely.',
        technicalSummary: `commitOffsets P${String(m.partition ?? 0)} -> ${String(m.committedOffset ?? 0)}`,
        glossaryTerms: terms('Offset', 'Consumer Lag'),
      };
    }
    if (ev.eventType === 'group.rebalancing' || ev.eventType === 'group.rebalanced') {
      return {
        headline:
          ev.eventType === 'group.rebalancing'
            ? 'Consumer Group Rebalancing Started'
            : 'Consumer Group Joined & Partitions Assigned',
        componentInvolved: 'Kafka Consumer Group Coordinator',
        whatHappened: ev.label ?? 'Consumer group updated partition ownership across active consumer members.',
        whyItHappened: 'Kafka rebalances whenever a consumer joins, leaves, or restarts.',
        whyComponentExists: 'Automatically redistributes partitions cleanly (if members > partitions, extra members stay idle).',
        whatHappensNext: 'Consumers resume fetching from committed offsets for their assigned partitions.',
        ifItFailed: 'Frequent crashes cause repeated stop-the-world rebalances and lag spikes.',
        technicalSummary: JSON.stringify(m),
        glossaryTerms: terms('Partition', 'Consumer Lag'),
      };
    }
  }

  // 5. BULLMQ EXPLANATIONS
  if (ev.technology === 'bullmq') {
    if (ev.eventType === 'job.added' || ev.eventType === 'job.persisted') {
      return {
        headline: `Background Job Added to Queue "${String(m.queue ?? 'bullmq')}"`,
        componentInvolved: 'API Producer -> BullMQ Queue -> Redis',
        whatHappened: `Created BullMQ job "${String(m.jobName ?? m.jobId ?? '')}" backed by Redis.`,
        whyItHappened: 'Offloads slow side effects (emails, SLA countdown timers) out of the user’s HTTP request path.',
        whyComponentExists: 'BullMQ adds retries, backoff, concurrency limits, and delayed timers on top of Redis.',
        whatHappensNext: 'The job enters either Waiting (immediate) or Delayed (scheduled ZSET timestamp).',
        ifItFailed: 'If Redis is unavailable, API preserves core ticket DB mutations cleanly and logs a warning.',
        technicalSummary: `queue=${String(m.queue ?? '')} jobId=${String(m.jobId ?? '')}`,
        glossaryTerms: terms('Backpressure'),
      };
    }
    if (ev.eventType === 'job.waiting' || ev.eventType === 'job.delayed') {
      return {
        headline:
          ev.eventType === 'job.delayed'
            ? `Job Scheduled in Delayed State (${Math.round(Number(m.delayMs ?? 0) / 1000)}s delay)`
            : 'Job Entered Waiting Queue',
        componentInvolved: `Redis Store -> State: ${ev.eventType === 'job.delayed' ? 'Delayed' : 'Waiting'}`,
        whatHappened:
          ev.eventType === 'job.delayed'
            ? `Job waits in Redis sorted set until its scheduled SLA timer arrives.`
            : 'Job is queued immediately in Redis waiting for a free worker concurrency slot.',
        whyItHappened: 'Separates ready work from future scheduled timers in Redis memory.',
        whyComponentExists: 'Workers pull Waiting jobs FIFO up to configured concurrency (5) without polling SQL.',
        whatHappensNext: 'When ready and a worker slot opens (or worker resumes from pause), job transitions to Active.',
        ifItFailed: 'When workers pause or run slowly, Waiting depth grows cleanly in Redis without dropping jobs.',
        technicalSummary: `state=${String(m.state ?? '')} delayMs=${String(m.delayMs ?? 0)}`,
        glossaryTerms: terms('Backpressure'),
      };
    }
    if (ev.eventType === 'job.active' || ev.eventType === 'worker.picked_up') {
      return {
        headline: `Worker Claimed Job -> State: Active`,
        componentInvolved: 'State: Active -> BullMQ Worker Pool',
        whatHappened: `Worker pool (concurrency=${String(m.concurrency ?? 5)}) acquired lock on job (attempt ${String(m.attempt ?? 1)}).`,
        whyItHappened: 'BullMQ atomically locks active jobs in Redis so concurrent workers never run the same job twice.',
        whyComponentExists: 'Enforces concurrency caps so downstream email/DB providers are never overwhelmed.',
        whatHappensNext: 'Worker runs the job handler and moves to Completed (or Retry Backoff on error).',
        ifItFailed: 'If the worker crashes mid-job without renewing its lock, BullMQ marks it Stalled and retries.',
        technicalSummary: `queue=${String(m.queue ?? '')} attempt=${String(m.attempt ?? 1)}`,
        glossaryTerms: terms('Idempotency'),
      };
    }
    if (ev.eventType === 'job.completed') {
      return {
        headline: `Job Completed Successfully (${ev.durationMs ?? 0}ms)`,
        componentInvolved: 'BullMQ Worker -> State: Completed',
        whatHappened: `Finished job cleanly in ${ev.durationMs ?? 0}ms (${String(m.outcome ?? 'DONE')}) and released worker slot.`,
        whyItHappened: 'Handler completed without errors and recorded idempotency.',
        whyComponentExists: 'Retains recent completed counts (last 200) for operational audit without leaking memory.',
        whatHappensNext: 'Worker immediately pulls the next waiting job if any exist.',
        ifItFailed: 'N/A — completed cleanly.',
        technicalSummary: `completed outcome=${String(m.outcome ?? '')} (${ev.durationMs ?? 0}ms)`,
        glossaryTerms: terms('Eventual Consistency'),
      };
    }
    if (ev.eventType === 'job.retrying' || ev.eventType === 'job.failed' || ev.eventType === 'job.stalled') {
      return {
        headline:
          ev.eventType === 'job.retrying'
            ? `Job Failed -> Scheduled Retry with ${String(m.nextBackoffMs ?? 1000)}ms Backoff`
            : `Job Moved to Failed / Stalled`,
        componentInvolved: 'BullMQ Worker -> Retry / Failed State',
        whatHappened: ev.label ?? 'Job handler raised an error and triggered BullMQ retry backoff policy.',
        whyItHappened: String(m.errorSummary ?? 'Downstream provider error (e.g., degraded email sink).'),
        whyComponentExists: 'Exponential backoff (1s -> 2s -> 4s) avoids hammering a struggling downstream dependency.',
        whatHappensNext:
          ev.eventType === 'job.retrying'
            ? 'Job stays scheduled until backoff timer elapses, then retries automatically.'
            : 'Job stays in Failed list after all 4 attempts exhaust.',
        ifItFailed: 'Operators fix the degraded provider and jobs succeed on next retry.',
        technicalSummary: JSON.stringify(m),
        glossaryTerms: terms('Backpressure'),
      };
    }
  }

  // 6. API & OUTBOX FALLBACK
  if (ev.technology === 'outbox') {
    return {
      headline: 'Outbox Relay Polled Committed Event from PostgreSQL',
      componentInvolved: 'PostgreSQL Outbox -> Outbox Relay Worker',
      whatHappened: ev.label ?? 'Outbox Relay read an unpublished event from outbox_events.',
      whyItHappened: 'Because API writes events to PostgreSQL first, an independent relay guarantees eventual broker delivery.',
      whyComponentExists: 'Solves the Dual-Write problem: DB and brokers never get out of sync if RabbitMQ/Kafka momentarily blips.',
      whatHappensNext: 'Outbox Relay fans this event out simultaneously to RabbitMQ and Kafka.',
      ifItFailed: 'Failed relays record retryCount and nextRetryAt with exponential backoff without losing data.',
      technicalSummary: JSON.stringify(m),
      glossaryTerms: terms('Outbox Pattern', 'Eventual Consistency'),
    };
  }

  return {
    headline: ev.label ?? ev.eventType,
    componentInvolved: `${ev.source} -> ${ev.destination}`,
    whatHappened: `API processed ${String(m.method ?? 'HTTP')} ${String(m.routeTemplate ?? '')} (${String(m.statusCode ?? ev.status)}).`,
    whyItHappened: 'Client requests enter the Express API gateway where auth, RBAC, validation, caching, and persistence orchestrate.',
    whyComponentExists: 'Single modular entry point enforcing tenant boundaries and security before touching data stores.',
    whatHappensNext: 'Synchronous steps complete and return HTTP response while async brokers finish downstream work.',
    ifItFailed: 'Errors return structured JSON with correlation requestId while telemetry flags failures.',
    technicalSummary: `${ev.eventType} ${JSON.stringify(m)}`,
    glossaryTerms: terms('Eventual Consistency'),
  };
}
