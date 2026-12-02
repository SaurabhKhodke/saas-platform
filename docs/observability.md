# OpsPulse — Observability, Tracing & Live Traffic (Phase 5)

Phase 5 introduces OpenTelemetry instrumentation, Prometheus metrics scraping, Grafana Tempo trace storage, Grafana Loki log aggregation, pre-provisioned Grafana dashboards, Server-Sent Events (SSE) Live Traffic visualization, and a measured System & Business Analytics dashboard.

## Telemetry Stack (`observability` Docker Profile)

```bash
# Start PostgreSQL + Redis + RabbitMQ + Kafka + OTel Collector + Prometheus + Tempo + Loki + Grafana
docker compose --profile messaging --profile observability up -d
```

| Service | Container | Port | Retention / Resource Guardrails |
|---|---|---|---|
| **OpenTelemetry Collector** | `opspulse-otel-collector` | `4317`, `4318`, `13133` | `180 MiB` memory limiter (`otel/opentelemetry-collector-contrib`) |
| **Prometheus** | `opspulse-prometheus` | `9090` | `2d` / `512MB` TSDB cap (`384m` RAM limit) |
| **Grafana Tempo** | `opspulse-tempo` | `3200` | `24h` trace block retention (`384m` RAM limit) |
| **Grafana Loki** | `opspulse-loki` | `3100` | `48h` log retention (`384m` RAM limit) |
| **Grafana** | `opspulse-grafana` | `3001` | Pre-provisioned Prometheus/Tempo/Loki datasources & dashboards |

## Distributed W3C Trace Propagation

Implemented via `@opspulse/telemetry` ([packages/telemetry](file:///Users/saurabh/Desktop/opsflow-backend/packages/telemetry)):
1. **Simulator -> API:** `@opspulse/simulator` injects `traceparent`, `X-Request-Id`, `X-Correlation-Id`, `X-Simulation-Run-Id`, and `X-Simulation-Actor-Id`.
2. **API -> PostgreSQL & Redis:** `telemetryMiddleware` continues the active W3C trace context (`X-Trace-Id` echoed in responses), records normalized PostgreSQL query and Redis cache timings, and publishes sanitized request stages.
3. **API -> BullMQ / Outbox Relay -> RabbitMQ & Kafka:** Repositories store `traceparent` in domain event envelopes (`outbox_events.causation_id`) and BullMQ payloads. The Outbox Relay forwards `traceparent` via AMQP & Kafka headers to downstream consumers, linking async processing spans under the same `traceId`.

## Prometheus Cardinality Rules

- Route paths are normalized via `normalizeRouteTemplate()` before labeling (`UUID` and numeric segments collapse to `:id`, e.g., `/api/v1/tickets/:id`).
- High-cardinality identifiers (`userId`, `tenantId`, `ticketId`, `requestId`) are strictly omitted from Prometheus labels and placed only in traces and redacted JSON logs.
- All Node.js processes expose `/metrics` (`API :4000`, `BullMQ :9401`, `Outbox Relay :9402`, `RabbitMQ Consumer :9403`, `Kafka Consumer :9404`, `Simulator :9405`).

## Live Traffic (SSE) & System Analytics UI

- **`/platform/live-traffic`**: Connects over authorized fetch SSE (`/api/v1/platform/telemetry/stream`) using `Authorization: Bearer` headers (never query-string tokens), displaying live sampled requests, database spans, and broker/worker stages without fabricating idle telemetry.
- **`/platform/analytics`**: Exposes `/api/v1/platform/analytics` with 60s rolling measured API throughput, latency quantiles, Node event-loop lag, Redis cache hit ratio, PostgreSQL SLA/ticket business metrics, and links to Grafana (`http://localhost:3001`) and Prometheus (`http://localhost:9090`).
