# OpsPulse — Architecture Overview (Phase 7)

This document describes the complete implemented architecture of OpsPulse across Phases 0–7 (core SaaS, Redis/BullMQ, RabbitMQ/Kafka, Simulation Engine, OpenTelemetry/Prometheus/Grafana observability, Fault Injection Lab, and CI/CD + OCI deployment). Future Phase 8 topics are optional extensions in [agent.md](file:///Users/saurabh/Desktop/opsflow-backend/agent.md).

## Current System Architecture

OpsPulse runs as a **pnpm workspace monorepo** with a **modular monolith REST API** (`apps/api`), four **independent worker/consumer processes** (`bullmq`, `outbox-relay`, `rabbitmq`, `kafka`), an isolated **Customer Simulation Engine process** (`apps/simulator`), an **allowlisted non-production Fault Injection coordinator** (`faultRuntime` in `@opspulse/telemetry` + `/api/v1/platform/fault-experiments/*`), a **React + TypeScript SPA** (`apps/web`), shared TypeScript packages (`packages/*`), **PostgreSQL 16**, **Redis 7.4**, **RabbitMQ 4.0**, **Apache Kafka 3.9 (KRaft)**, and the **OpenTelemetry / Prometheus / Tempo / Loki / Grafana** observability pipeline.

```mermaid
flowchart TB
    Browser[User Browser] -->|HTTP / SSE / Vite Proxy| Web[apps/web: React + Vite + Tailwind]
    Browser -->|REST /api/v1 & SSE Live Traffic| API[apps/api: Express 5 + OTel + Prom]
    Simulator[apps/simulator: Traffic Engine] -->|Synthetic HTTP Traffic + W3C traceparent| API

    API -->|Transactional Writes + Outbox| PG[(PostgreSQL 16)]
    API <-->|Cache, Rate Limits, BullMQ & Telemetry Stream| Redis[(Redis 7.4)]
    Redis -->|notifications & sla-timers| BullWorker[apps/workers/bullmq]
    BullWorker --> PG

    PG -->|Unpublished outbox_events| Relay[apps/workers/outbox-relay]
    Relay -->|Confirm Publish| RMQ[(RabbitMQ 4.0)]
    Relay -->|acks: -1| Kafka[(Apache Kafka KRaft)]

    RMQ -->|Manual ACK + DLX| RMQWorker[apps/workers/rabbitmq]
    RMQWorker --> PG
    Kafka -->|Consumer Group + Replay| KafkaWorker[apps/workers/kafka]
    KafkaWorker --> PG

    API & BullWorker & Relay & RMQWorker & KafkaWorker & Simulator -->|OTLP Traces| OTelCol[OTel Collector]
    OTelCol --> Tempo[(Grafana Tempo)]
    Prom[(Prometheus)] -->|Scrape /metrics| API & BullWorker & Relay & RMQWorker & KafkaWorker & Simulator
    API -->|Sanitized Logs| Loki[(Grafana Loki)]
    Grafana[Grafana Dashboards] --> Prom & Tempo & Loki
```

## Module Layering

Each domain module inside `apps/api/src/modules/*` separates responsibilities across:

1. **Routes** (`*.routes.ts`): HTTP paths, authentication middleware, permission guards, and Zod request validation.
2. **Controllers** (`*.controller.ts`): Extract validated payloads and `req.auth` context, map service outputs to the standard `{ data, meta: { requestId } }` envelope.
3. **Services** (`*.service.ts`): Orchestrate business workflows, enforce ownership/self-scoping rules (such as `CUSTOMER` self-access), and validate tenant membership links.
4. **Domain** (`*.domain.ts`): Pure business rules (ticket state transitions, SLA business-hour due-date math).
5. **Repositories** (`*.repository.ts`): Tenant-scoped Prisma queries and atomic `$transaction` boundaries (persisting business state, timeline events, audit logs, idempotency keys, and outbox rows together).
