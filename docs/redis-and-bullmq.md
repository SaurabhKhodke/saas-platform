# OpsPulse — Redis Caching & BullMQ Background Jobs (Phase 2)

## Redis Responsibilities

Redis (`redis:7.4-alpine` with `--appendonly yes` and `--maxmemory-policy noeviction`) serves three Phase 2 roles:

1. **Cache-Aside Layer (`apps/api/src/infrastructure/cache/cache.service.ts`):**
   - Tenant-scoped keys:
     - `opspulse:cache:tenant:<tenantId>:summary`
     - `opspulse:cache:tenant:<tenantId>:customer:<customerId>`
     - `opspulse:cache:tenant:<tenantId>:dashboard:staff`
     - `opspulse:cache:tenant:<tenantId>:dashboard:customer:<customerProfileId>`
   - Uses short connection/command timeouts and `enableOfflineQueue: false` so Redis outages fail fast and fall back cleanly to PostgreSQL without failing reads or blocking `POST /api/v1/tickets`.
   - Invalidates affected customer, tenant summary, and dashboard keys on customer/ticket writes.

2. **Rate-Limit Store (`apps/api/src/middleware/rate-limit.ts`):**
   - Uses `rate-limit-redis` with prefix `opspulse:rl:login:` and `passOnStoreError: true` so login remains operational if Redis is unavailable.

3. **BullMQ Backing Store (`apps/api/src/infrastructure/jobs/queue-client.ts` & `apps/workers/bullmq/`):**
   - Separate worker process (`@opspulse/worker-bullmq`) hosts:
     - `notifications`: asynchronous in-app + dev-sink email dispatch with exponential backoff retries (`attempts: 4`), `notification_attempts` audit records, and `inbox_processed_messages` deduplication (`consumerName = 'bullmq:notifications'`).
     - `sla-timers`: delayed SLA warning jobs scheduled at ticket creation; verifies live ticket status in PostgreSQL (skips if `RESOLVED`/`CLOSED`), records `ticket_events` (`sla.approaching`) + in-app notification, and deduplicates via `inbox_processed_messages` (`consumerName = 'bullmq:sla-timers'`).
   - Publishes periodic worker heartbeats to `opspulse:worker:bullmq:heartbeat` for the Super Admin Infrastructure view and handles `SIGINT`/`SIGTERM` graceful shutdown.
