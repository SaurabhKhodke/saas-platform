# OpsPulse — Customer Simulation Engine (Phase 4)

The **Customer Simulation Engine** (`apps/simulator`, `@opspulse/simulator`) is a dedicated synthetic workload process designed to generate multi-tenant API traffic through real OpsPulse REST endpoints without bypassing validation, RBAC, or persistence layers.

## Architecture & Process Separation

- **Control API (`apps/api/src/modules/simulations`)**: Super Admin–only endpoints under `/api/v1/platform/simulations` validate configuration caps, enforce environment/SSRF rules, persist `simulation_runs` lifecycle state (`CREATED -> VALIDATING -> QUEUED`), record audit logs, and dispatch commands through Redis (`opspulse:simulation:commands` & `opspulse:simulation:control`).
- **Standalone Simulator Process (`apps/simulator`)**: Consumes queued runs via Redis pub/sub + queue polling, provisions synthetic tenants/teams/SLA policies/actors in PostgreSQL (`sim-tenant-1`..`N`), caches rotating sessions cleanly via `/api/v1/auth/login` and `/api/v1/auth/refresh`, runs bounded virtual-user concurrency (`Math.min(virtualUsers, SIMULATION_MAX_CONCURRENCY)`), and flushes aggregate counts, latency percentiles (`min`, `avg`, `p50`, `p95`, `p99`, `max`), and sampled correlated requests (`simulation_requests`) to PostgreSQL.
- **Heartbeat**: Published to Redis key `opspulse:worker:simulator:heartbeat` and displayed as **Customer Simulator Engine** in `/platform/infrastructure`.

## Personas & Scenarios

| Persona | Behavior Pattern |
|---|---|
| `normal_customer` | Reads dashboard, creates occasional ticket, checks status |
| `active_customer` | Creates tickets, adds comments, reads notifications, updates profile |
| `high_volume_customer` | Sustained high-priority ticket creation & workflow traffic |
| `retry_prone_client` | Exercises server-side idempotency by replaying `POST /tickets` with identical `Idempotency-Key` |
| `enterprise_tenant` | Onboards new enterprise customers and concurrent tickets |
| `read_heavy_customer` | Repeated dashboard, customer, and ticket list reads exercising Redis cache-aside |

Supported Scenarios: `ticket_lifecycle`, `customer_onboarding`, `read_heavy_crm`, `support_burst`, `notification_workload`, `sla_workload`, and `mixed_production`.

Supported Traffic Profiles: `STEADY`, `RAMP_UP`, `SPIKE`, `WAVE`, `SOAK`, `RECOVERY`.

## Correlation & Trace Propagation

Every simulated HTTP step attaches:
- `X-Request-Id` (per-request UUID)
- `X-Correlation-Id` (`sim-<runPrefix>-<journeyId>` shared across the scenario journey and persisted into `outbox_events.correlation_id`)
- `X-Simulation-Run-Id` (run UUID)
- `X-Simulation-Actor-Id` (virtual user identifier)
- `traceparent` (`00-<traceId>-<spanId>-01` W3C trace context)

## Safety Guardrails

1. **Zero Client Destination URLs**: `createSimulationSchema` uses `.strict()`, rejecting any client-supplied `targetUrl` or host override.
2. **Fail-Closed Environment & SSRF Allowlist**: Server and worker both enforce `SIMULATION_ENABLED=true`, block `DEPLOY_ENVIRONMENT=production`, verify `SIMULATION_ALLOWED_ENVIRONMENTS`, and validate `API_BASE_URL` host against `SIMULATION_ALLOWED_HOSTS` (`localhost,127.0.0.1,::1,api,nginx`).
3. **Hard Server Limits**: Enforces `SIMULATION_MAX_CONCURRENCY`, `SIMULATION_MAX_RPS`, `SIMULATION_MAX_DURATION_SECONDS`, `SIMULATION_MAX_TENANTS`, `SIMULATION_MAX_CUSTOMERS`, and `SIMULATION_MAX_ACTIVE_RUNS`.
4. **Cancellation & Emergency Kill Switch**: Every run auto-aborts at `durationSeconds`, honors `POST /api/v1/platform/simulations/:id/stop`, and can be halted globally via `POST /api/v1/platform/simulations/kill-switch` (`SIMULATION_GLOBAL_KILL_SWITCH` + Redis kill switch flag).
