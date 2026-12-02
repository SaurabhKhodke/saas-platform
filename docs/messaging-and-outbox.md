# OpsPulse — Transactional Outbox, RabbitMQ & Kafka (Phase 3)

## 1. Transactional Outbox Relay (`apps/workers/outbox-relay`)

Business writes (`customers`, `tickets`) commit domain state alongside an `outbox_events` row (`status = PENDING`, `destinationStates = { rabbitmq: 'pending', kafka: 'pending' }`) inside a single PostgreSQL transaction.

`processOutboxBatch` polls eligible rows (`status IN ('PENDING', 'FAILED')`, `retryCount < OUTBOX_MAX_RETRIES`, `nextRetryAt <= now()`):

- **Independent Per-Destination Tracking:** Publishes to RabbitMQ (`ConfirmChannel.waitForConfirms()`) and Kafka (`acks: -1`, partitioned by `aggregateId`) independently. If one broker succeeds and the other fails, only the failed broker is retried on subsequent cycles; `status` only transitions to `PUBLISHED` when **both** destinations succeed.
- **Bounded Backoff & Poison Handling:** Retries use exponential backoff (`2s * 2^retryCount`, capped at `60s`). Exhausting `OUTBOX_MAX_RETRIES` marks the row `FAILED` without blocking healthy events.

## 2. RabbitMQ Operational Consumers (`apps/workers/rabbitmq`)

- **Exchanges (durable):** `opspulse.domain.events` (`topic`), `opspulse.commands` (`direct`), `opspulse.dlx` (`direct`).
- **Operational Queues & DLQs:**
  - `ticket.assignment` (`ticket.created`) -> `ticket.assignment.dlq`
  - `workflow.trigger` (`ticket.#`) -> `workflow.trigger.dlq`
  - `ticket.audit` (`#`) -> `ticket.audit.dlq`
  - `notification.dispatch` (`notification.send`) -> `notification.dispatch.dlq`
- **Reliability Rules:** Prefetch `10`, manual `channel.ack(msg)` only after PostgreSQL commit, idempotency via `inbox_processed_messages`, bounded transient retry (`x-retry-count` up to `2`), and dead-letter routing via `channel.nack(msg, false, false)` for poison/exhausted messages.

## 3. Apache Kafka Event Stream & Replay (`apps/workers/kafka`)

- **KRaft Broker (`apache/kafka:3.9.0`):** Single-node KRaft broker without ZooKeeper; explicit 3-partition topics `opspulse.ticket-events.v1` and `opspulse.customer-events.v1`.
- **Consumer Group:** `opspulse-analytics-projection-v1` projects events idempotently (`inbox_processed_messages`) into the disposable read-model table `analytics_event_projections`.
- **Audited Replay:** `POST /api/v1/platform/queues/kafka/replay` (or `replayKafkaAnalyticsProjection`) resets only `analytics_event_projections` and Kafka inbox rows, then replays retained Kafka messages from offset `0` without touching canonical `tickets` or `customers`.
