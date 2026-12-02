# OpsPulse — Fault Injection & Resilience Laboratory (Phase 6)

The Fault Injection & Resilience Laboratory provides **allowlisted, environment-gated, time-bounded** chaos experiments designed to validate distributed-systems resilience without exposing arbitrary command execution, Docker socket access, or production risk.

---

## 1. Environment Gates & Safety Guardrails

Every experiment is blocked unless all server-side safety gates succeed:

1. **Production Permanent Lock:** If `DEPLOY_ENVIRONMENT=production`, `evaluateFaultInjectionSafety()` in `packages/config` AND every worker `faultRuntime.getActiveFault()` reader unconditionally neutralize and reject fault injection — even if `FAULT_INJECTION_ENABLED=true` were mistakenly set.
2. **Explicit Non-Prod Opt-In (`FAULT_INJECTION_ENABLED`):** Defaults to `false` in config schema and `.env.example`. Only when set to `true` in a non-production environment included in `FAULT_INJECTION_ALLOWED_ENVIRONMENTS` (`local,staging`) can experiments launch.
3. **RBAC + Scope Enforcement:** Requires `PLATFORM` scope + `platform.faults.execute` permission (`PLATFORM_SUPER_ADMIN`). All tenant users and unauthenticated requests receive `403`/`401`.
4. **Server-Side Allowlist Only:** Only the 8 curated experiment keys in `FAULT_EXPERIMENT_CATALOG` (`packages/shared-types`) are accepted. Unknown experiment keys, out-of-range parameters, and durations exceeding `FAULT_INJECTION_MAX_DURATION_SECONDS` (or per-experiment `maxDurationSeconds`) are rejected by Zod + server validation.
5. **Dual Auto-Expiry & Kill Switch:**
   - Every `FaultExperimentRun` has a computed UTC `expiresAt` timestamp.
   - The API runs a 1s expiry sweeper (`faultExperimentsService.startExpiryMonitor()`) plus lazy expiry sweeps on catalog/run reads, transitioning expired runs to `EXPIRED` and writing an audit log.
   - Independently, `FaultRuntimeCoordinator` (`@opspulse/telemetry`) checks `Date.now() < Date.parse(expiresAt)` in-process on every API/worker check AND sets Redis key TTLs, guaranteeing automatic self-neutralization even if the API process crashes.
   - The **Emergency Fault Kill Switch** (`POST /api/v1/platform/fault-experiments/kill-switch` or `FAULT_INJECTION_GLOBAL_KILL_SWITCH=true`) immediately stops all active experiments and broadcasts `opspulse:fault:control` over Redis Pub/Sub.
6. **Control-Plane Isolation:** `/health/*`, `/metrics`, `/api/v1/auth/*`, `/api/v1/platform/fault-experiments/*`, and control/audit Prisma models (`AuditLog`, `FaultExperimentRun`, `PlatformSetting`) are exempt from `artificial_api_latency` and `db_query_delay` so operators can always authenticate, inspect health, stop experiments, or trigger the kill switch without latency stall.
7. **Full Audit Trail:** Every `fault.experiment_started`, `fault.experiment_stopped`, `fault.experiment_expired`, `fault.experiment_verified`, `fault.experiment_rejected`, and `fault.kill_switch_*` action writes an immutable row in `audit_logs`.

---

## 2. Allowlisted Experiment Catalog

| Experiment Key | Target Component | Mechanism | Primary Signal & Recovery Verification |
|---|---|---|---|
| `redis_cache_unavailable` | `redis-cache` | Short-circuits/fails non-prod cache reads/writes in `cacheService` without touching BullMQ queues | `opspulse_cache_operations_total{outcome="fallback"\|"error"}` rises; API falls back to PostgreSQL (`200 OK`); stop clears fallback immediately |
| `bullmq_worker_paused` | `worker-bullmq` | Signals BullMQ notifications/SLA workers via Redis to call `worker.pause(true)` / `worker.resume()` | Waiting jobs accumulate safely in BullMQ while ticket API returns `201 Created`; stop/expiry resumes and drains to `0` |
| `rabbitmq_consumer_paused` | `consumer-rabbitmq` | Cancels AMQP channel consumer tags cleanly while preserving exchanges, queues, and Outbox publishing | RabbitMQ ready depth builds cleanly while outbox continues publishing; resume drains queued messages idempotently |
| `kafka_consumer_paused` | `consumer-kafka` | Invokes KafkaJS `consumer.pause()` without leaving consumer group | Kafka projection updates pause while broker offsets remain healthy; stop invokes `consumer.resume()` from committed offsets |
| `notification_provider_degraded` | `mock-email-provider` | Causes dev email adapter in `worker-bullmq` to throw controlled errors at configured `failureRatePercent` | `NotificationAttempt` records `DELIVERY_FAILED`, Live Traffic shows `RETRIED` events, ticket creation unaffected; clearing completes retry without duplicates |
| `artificial_api_latency` | `api-http` | Cancellable bounded middleware delay (`25–1500ms`) on scoped tenant business routes | Latency p95/p99 elevates + `api.fault.latency` trace span appears; control-plane & health probes remain unblocked |
| `db_query_delay` | `postgres-adapter` | Bounded delay (`25–1000ms`) on tenant business Prisma model operations (never runs destructive SQL or delays auth/audit/health) | `db.postgresql.*` span duration increases proportionally; PostgreSQL locks remain clean |
| `partial_message_failure` | `consumer-rabbitmq` | Fails RabbitMQ message processing for `retryCount < failAttemptsBeforeSuccess` (`1` = retry+recover, `3` = exhaust into `*.dlq`) | Transaction rolls back cleanly; message transitions `RETRIED` and either `ACKED` (1) or `DEAD_LETTERED` to `*.dlq` (3) with zero duplicate DB rows |

---

## 3. Guided Resilience Drill Procedure

1. Ensure core, messaging, and worker processes are running, with `FAULT_INJECTION_ENABLED=true` in local `.env` (non-prod only).
2. Open **Fault Injection** (`/platform/fault-injection`) as `platform.admin@opspulse.local`.
3. Confirm the **Target Env** badge (`LOCAL`) and server caps (`maxDurationSeconds=300`, `maxActiveRuns=2`).
4. Optionally start a bounded `ticket_lifecycle` simulation in **Simulation Lab** (`/platform/simulations`) and select it in **Correlate with Simulation Run**.
5. Pick an experiment (for example **BullMQ Worker Paused**), review Hypothesis, Expected Impact, and Abort Condition, click **Review & Start Experiment**, and confirm in the modal.
6. Observe backlog accumulation and trace stages across **Live Traffic**, **Queue Explorer**, and **System Analytics**.
7. Click **Stop Immediately** (or wait for auto-expiry), then click **Verify Recovery** once queues drain to confirm baseline vs post-experiment recovery and clean audit records.
