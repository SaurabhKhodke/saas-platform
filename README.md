# OpsPulse — Customer Operations & Distributed Systems Platform

OpsPulse is a multi-tenant B2B CRM and customer-support SaaS platform paired with a Platform Super Admin Control Center designed to grow incrementally into a distributed-systems simulation and observability laboratory.

## Implemented Capabilities (Phase 7)

- **Monorepo:** `pnpm` workspaces (`apps/api`, `apps/web`, `apps/simulator`, `apps/workers/*`, `packages/*` including `@opspulse/telemetry`)
- **Database, Cache & Brokers:** PostgreSQL 16 (`34` application tables including `deployment_records`), Redis 7.4 (`noeviction` + AOF), RabbitMQ 4.0 (durable exchanges, queues, DLX/DLQ), and Apache Kafka 3.9 KRaft (no ZooKeeper)
- **Async Pipelines:** BullMQ (`apps/workers/bullmq`), Transactional Outbox Relay (`apps/workers/outbox-relay`), RabbitMQ consumers (`apps/workers/rabbitmq`), and Kafka consumer + replay (`apps/workers/kafka`)
- **Customer Simulation Engine (`apps/simulator`):** Standalone traffic generator running customer personas, scenarios, and traffic profiles with correlation/trace propagation, hard limits, and emergency kill switch
- **Observability & Live Request Flow:** OpenTelemetry W3C `traceparent` continuity across HTTP, PostgreSQL, Redis, BullMQ, Outbox, RabbitMQ, Kafka & Simulator; Prometheus `/metrics` with bounded route-template cardinality; optional OTel Collector, Prometheus, Tempo, Loki, and pre-provisioned Grafana dashboards (`observability` Compose profile); authorized SSE Live Traffic & System Analytics UI
- **Fault Injection & Resilience Lab (`/platform/fault-injection`):** Curated 8-experiment catalog with strict non-production gates, duration caps, auto-expiry, emergency kill switch, Redis-coordinated worker pause/resume/degradation, baseline/post comparisons, recovery verification, and audit logging
- **CI/CD & OCI Deployment (`/platform/deployments`):** Multi-stage non-root Dockerfiles (`infra/docker/`), isolated staging/production Compose & Nginx configs (`infra/compose/`, `infra/nginx/`), pre-migration backups & restore verification, auto-rollback deploy scripts (`scripts/deploy/`), GitHub Actions workflows (`.github/workflows/`), and PostgreSQL release tracking
- **Authentication, RBAC & Multi-Tenancy:** Argon2id, short-lived memory JWTs, rotating `HttpOnly` refresh cookies with family reuse detection, Redis login rate limiting, RBAC, and composite-FK tenant isolation

## Quick Start

```bash
# 1. Copy local environment configuration
cp .env.example .env

# 2. Install dependencies
pnpm install

# 3. Start core stack (PostgreSQL + Redis), messaging (+ RabbitMQ + Kafka), and/or observability
docker compose up -d
docker compose --profile messaging up -d
docker compose --profile messaging --profile observability up -d

# 4. Generate Prisma client, apply migrations, and seed synthetic data
pnpm db:generate
pnpm db:migrate
pnpm db:seed

# 5. Start API, Web UI, and BullMQ Worker (plus optional Phase 3 messaging workers & Phase 4 simulator)
pnpm dev
pnpm dev:messaging
pnpm dev:simulator
```

## Demo Accounts

All seeded local accounts use the password configured via `SEED_DEMO_PASSWORD` in `.env` (local development default in `.env.example`: `OpsPulse!Dev2026`). Never use this password outside local development.

| Role | Scope / Tenant | Email |
|---|---|---|
| Platform Super Admin | Platform-wide | `platform.admin@opspulse.local` |
| Tenant Owner | Acme Support Solutions | `owner@acme.opspulse.local` |
| Tenant Admin | Acme Support Solutions | `admin@acme.opspulse.local` |
| Manager | Acme Support Solutions | `manager1@acme.opspulse.local` |
| Agent | Acme Support Solutions | `agent1@acme.opspulse.local` |
| Customer Portal | Acme Support Solutions | `customer1@acme.opspulse.local` |
| Tenant Admin | Northstar Commerce | `admin@northstar.opspulse.local` |
| Tenant Admin | BrightPath Services | `admin@brightpath.opspulse.local` |

## Useful Commands

```bash
pnpm lint          # Run ESLint across all workspaces
pnpm typecheck     # Run TypeScript typechecking across all workspaces
pnpm test          # Ensure opspulse_test DB, apply migrations, and run API + Web Vitest suites
pnpm build         # Build packages, API, and Web production bundles
pnpm db:status     # Check Prisma migration status
pnpm db:studio     # Open Prisma Studio
```

## Documentation

- [Architecture](file:///Users/saurabh/Desktop/opsflow-backend/docs/architecture.md)
- [Database ERD](file:///Users/saurabh/Desktop/opsflow-backend/docs/database-erd.md)
- [Database Design](file:///Users/saurabh/Desktop/opsflow-backend/docs/database-design.md)
- [Authentication](file:///Users/saurabh/Desktop/opsflow-backend/docs/authentication.md)
- [Authorization & Multi-Tenancy](file:///Users/saurabh/Desktop/opsflow-backend/docs/authorization.md)
- [API Overview](file:///Users/saurabh/Desktop/opsflow-backend/docs/api-overview.md)
- [Event Catalog](file:///Users/saurabh/Desktop/opsflow-backend/docs/event-catalog.md)
- [Messaging & Outbox](file:///Users/saurabh/Desktop/opsflow-backend/docs/messaging-and-outbox.md)
- [Customer Simulation Engine](file:///Users/saurabh/Desktop/opsflow-backend/docs/simulation-engine.md)
- [Observability & Live Request Flow](file:///Users/saurabh/Desktop/opsflow-backend/docs/observability.md)
- [Fault Injection & Resilience Lab](file:///Users/saurabh/Desktop/opsflow-backend/docs/fault-experiments.md)
- [OCI Deployment, Backup & Rollback](file:///Users/saurabh/Desktop/opsflow-backend/docs/deployment.md)
- [GitHub Repo & CI/CD Setup](file:///Users/saurabh/Desktop/opsflow-backend/docs/ci-cd-and-github-setup.md)
- [Local Development](file:///Users/saurabh/Desktop/opsflow-backend/docs/local-development.md)
- [Implementation Status](file:///Users/saurabh/Desktop/opsflow-backend/docs/implementation-status.md)
