# OpsPulse — Project Context, Architecture & AI Agent Instructions

> **Purpose of this file:** This is the persistent project brief and working contract for any AI coding agent contributing to OpsPulse. Read it before inspecting, planning, editing, generating, or deploying code. Treat it as the primary source of project context unless the user explicitly overrides a decision.
>
> **Project type:** Production-style, multi-tenant SaaS CRM / customer-operations platform + distributed-systems simulation and observability laboratory.
>
> **Working style:** Build incrementally, explain important design choices, prefer working software over speculative infrastructure, and never introduce a technology without a concrete use case.

---

## 0. Executive summary

**OpsPulse** is a full-stack SaaS application for businesses to manage customers, teams, support tickets, workflows, notifications, and operational analytics. It also includes a powerful **Platform Super Admin Control Center** that can create synthetic tenants/customers, run configurable traffic simulations, monitor the real request path through the backend, inspect queues and event streams, view infrastructure metrics, and run safe, controlled failure experiments.

The product has two connected but separate experiences:

1. **Business application** — used by tenant owners, admins, managers, agents, and customers. It provides real CRM and customer-support workflows.
2. **Platform Control Center** — used by the platform Super Admin. It manages tenants and platform-wide configuration, runs synthetic customer traffic, displays live request flows and KPIs, inspects background processing, and enables controlled non-production fault experiments.

The project is also a practical backend-engineering and DevOps learning environment. It must demonstrate the real responsibilities of Node.js, PostgreSQL, Redis, BullMQ, RabbitMQ, Kafka, Docker, observability tooling, GitHub Actions, and Oracle Cloud Infrastructure (OCI).

### Core product promise

An operator should be able to:

- Create and manage multiple business tenants.
- Manage users, teams, roles, permissions, customers, leads, tickets, comments, and workflows.
- Submit and process tickets through asynchronous workflows.
- See how an individual request moves through the API, database, outbox publisher, broker, worker, and downstream processing.
- Generate realistic synthetic customer activity with configurable personas, concurrency, request rates, ramp-up, duration, and scenarios.
- Observe API latency, throughput, error rate, queue depth, worker status, consumer lag, database health, cache behavior, and infrastructure utilization.
- Pause or degrade selected non-production components through safe, predefined experiments and observe retries, backlog formation, timeouts, recovery, and data correctness.
- Release code through a professional GitHub workflow: feature branches → `development` → `master`, with automated checks and separate staging/production deployment flows.

### Product positioning

OpsPulse should feel like a credible internal SaaS product that could be used by a small customer-support or operations business. It must not become a superficial demo whose only purpose is to display technology logos. Every infrastructure component must support an understandable product or platform requirement.

---

## 1. Instructions for the AI coding agent

These instructions apply to Antigravity, Gemini, or any other coding agent working in this repository.

### 1.1 Start every task by building context

Before changing files:

1. Read this entire `agent.md`.
2. Inspect the repository tree and existing implementation.
3. Read the relevant package manifests, environment examples, Docker files, migrations, tests, and workflows before proposing changes.
4. Identify the current phase and what is already implemented. Do not assume the roadmap is untouched.
5. Trace existing code paths before refactoring or replacing them.
6. Report important assumptions and any mismatch between the repository and this document.

Do not blindly regenerate a project that already contains work.

### 1.2 Work in small, reviewable increments

- Implement one coherent feature or phase slice at a time.
- Prefer small pull-request-sized changes over broad, unrelated rewrites.
- Do not implement every planned technology at once.
- Do not create placeholder services, fake integrations, or empty abstractions merely to make the architecture diagram look complete.
- Keep the application runnable after each meaningful increment.
- Add or update tests with the behavior being changed.
- Update relevant documentation when an architectural decision or workflow changes.
- After implementation, report files changed, behavior added, commands run, test results, limitations, and sensible next steps.

### 1.3 Explain decisions without producing essays

For each task, use this response structure unless the user asks for something else:

1. **Understanding:** one or two sentences describing the requested change.
2. **Plan:** a short sequence of implementation steps.
3. **Implementation:** make the changes.
4. **Verification:** list actual commands and results. Never claim a test passed unless it was run and passed.
5. **Notes:** important design decisions, limitations, or follow-up work.

Use concise explanations, focused diagrams when they help, and concrete examples. Avoid huge generic lists and repeated explanations.

### 1.4 Do not make unapproved architectural changes

The architecture in this file is the starting design. If an alternative is materially better:

- Explain the trade-off and the reason for changing it.
- Prefer a small proposal before implementing a major structural change.
- Do not silently replace PostgreSQL, Redis, RabbitMQ, Kafka, the Git branching model, or the deployment strategy.
- Do not introduce Kubernetes, service meshes, or a large microservice fleet during the initial phases.
- Do not add a package or external service without a real requirement.

If a small missing detail can be resolved safely, make a reasonable assumption and document it rather than blocking progress with unnecessary questions.

### 1.5 Safety and operational boundaries

- Treat all simulator traffic as synthetic. Do not send load to third-party services, public websites, or systems outside environments explicitly owned by this project.
- Load tests and fault experiments must run only against local or explicitly designated non-production environments.
- The browser-facing Super Admin must never expose arbitrary shell execution, arbitrary command entry, Docker socket access, host filesystem access, or unrestricted infrastructure credentials.
- Do not implement a web endpoint that accepts arbitrary shell commands or arbitrary container names/actions.
- Fault injection must use a predefined allowlist of experiments, server-side validation, authorization, audit logs, duration limits, and an emergency kill switch.
- Production must not expose fault injection or synthetic high-load controls by default. Require a separate explicit environment gate, and default it to disabled.
- Do not commit secrets, private keys, production `.env` files, API tokens, passwords, database dumps, or real customer PII.
- Use synthetic data for development and simulation.
- Destructive operations require clear safeguards, environment checks, and backups where applicable.

### 1.6 Keep this file accurate

When the user approves a significant architectural change, update the relevant section of this document. Add a dated entry to the change log at the end. Do not overwrite a deliberate decision without documenting why.

---

## 2. Product requirements

### 2.1 Business application

The customer-facing SaaS application provides the following capabilities, developed incrementally.

#### Tenant and workspace management

- A business registers and creates a tenant/workspace.
- A tenant has its own users, teams, customers, tickets, workflows, and settings.
- A user can be invited to one or more tenants if that is supported by the eventual membership model.
- Tenant-scoped data must not leak across tenants.
- Tenant owners can manage workspace settings and membership.

#### Customer / CRM management

- Create, read, update, archive, and search customer profiles.
- Store basic contact information, status, source, tags, owner/assignee, and timestamps.
- Maintain a customer activity timeline.
- Support customer segmentation and filtering.
- Provide pagination, sorting, and validated filters.
- Track important changes through audit/activity records.

#### Ticket / support management

- Customers and permitted internal users can create tickets.
- Tickets have status, priority, category, requester, assignee, team, SLA policy, and timestamps.
- Agents can assign, update, comment on, resolve, reopen, and escalate tickets according to permissions.
- Support internal notes separately from customer-visible comments.
- Ticket status transitions must be validated in the domain layer.
- Avoid duplicate submissions using idempotency where appropriate.
- Maintain ticket history and activity timeline.

#### Teams and agent operations

- Tenant admins can create teams and manage members.
- Managers can view team workload and ticket assignment metrics.
- Agents can view their assigned and eligible team tickets.
- Assignment logic should be a replaceable domain component; start with a deterministic, understandable strategy before adding advanced routing.

#### Workflow automation

- Provide basic event/condition/action workflows.
- Example: when a high-priority ticket is created, route it to a designated team, create an SLA job, and notify the assigned agent.
- Workflows must have an execution history and failure state.
- Avoid building a general-purpose visual workflow language in the first milestone. Begin with a small, typed set of triggers, conditions, and actions.

#### Notifications

- In-app notifications are required.
- Email delivery can be implemented using a provider adapter. Use a local development sink or mock provider by default until credentials are intentionally configured.
- Notification delivery should be asynchronous and retriable.
- Store notification status and correlation information.

#### Business analytics

- Tickets created/resolved over time.
- Open tickets by priority/status/team/assignee.
- SLA compliance and breach rate.
- Average resolution time.
- Customer growth and activity.
- Agent workload and performance indicators.
- Analytics should be tenant-scoped for tenant users and platform-wide for the Super Admin.

### 2.2 Platform Super Admin Control Center

The platform Super Admin area is distinct from tenant administration. It has access to platform-wide operations and synthetic simulation controls.

Recommended navigation:

1. **Overview** — platform KPIs, service health, active simulations, recent incidents, and deployment status.
2. **Tenants & Users** — tenant lifecycle, user administration, tenant status, and support visibility with audited access.
3. **Live Traffic** — real-time requests, request detail, trace timeline, error rates, and component path.
4. **Simulation Lab** — configure and run synthetic customer scenarios.
5. **Infrastructure** — health of API, workers, PostgreSQL, Redis, RabbitMQ, Kafka, and observability components.
6. **Queue Explorer** — inspect BullMQ jobs, RabbitMQ queues, Kafka consumer groups/lag, retries, and dead letters.
7. **Fault Injection Lab** — execute predefined non-production experiments.
8. **Analytics** — system and business metrics over time.
9. **Audit Log** — administrative actions, access, configuration changes, and fault experiments.
10. **Deployments** — deployed version, commit SHA, environment, release status, and rollback history.

### 2.3 User roles and access model

Use role-based access control (RBAC) with permission checks. Avoid scattering hard-coded role-name checks throughout route handlers.

| Role | Scope | Typical capabilities |
|---|---|---|
| Platform Super Admin | Entire platform | Manage tenants, global settings, simulations, platform observability, deployments metadata, and non-production fault experiments |
| Tenant Owner | Own tenant | Manage workspace, tenant admins, billing placeholder/settings, and all tenant operations |
| Tenant Admin | Own tenant | Manage users, teams, customers, tickets, workflows, and tenant reports |
| Manager | Own tenant/team | Manage team workload, assignment, escalations, and team reports |
| Agent | Own tenant/team | Work on permitted tickets and customers |
| Customer | Own account/records | View own profile and tickets, create tickets, and comment on own tickets |

Example permissions:

```text
platform.tenants.read
platform.tenants.manage
platform.users.manage
platform.simulations.create
platform.simulations.stop
platform.faults.execute
platform.infrastructure.read
platform.audit.read

tenant.users.read
tenant.users.invite
tenant.roles.manage
customers.create
customers.read
customers.update
customers.archive
tickets.create
tickets.read
tickets.assign
tickets.update
tickets.resolve
tickets.comment.internal
workflows.manage
reports.read
```

**Authorization rules:**

- The authenticated principal is derived from verified credentials, never from a user-supplied `role` or `tenant_id` header.
- Tenant context must be resolved from the user's authorized membership or a validated customer access context.
- Every tenant-owned database query must be tenant-scoped.
- Super Admin access is explicit and audited; do not make a normal tenant admin a platform admin.
- Apply authorization in the backend even if the UI hides restricted controls.
- Validate ownership for customer and ticket resources, not merely the tenant ID.
- Design for future row-level security (RLS) in PostgreSQL, but do not assume application-level checks alone are infallible.

### 2.4 Multi-tenancy

Start with a **shared PostgreSQL database and shared schema**, with a `tenant_id` on tenant-owned records.

Required safeguards:

- Tenant ID is derived server-side from authenticated membership/context.
- Repository/query methods require tenant context for tenant-owned entities.
- Use composite indexes and, where useful, composite foreign keys containing `tenant_id` to prevent cross-tenant relationships.
- Add negative tests proving that Tenant A cannot read, modify, or reference Tenant B records.
- Consider PostgreSQL Row-Level Security as a later defense-in-depth enhancement. If enabled, set tenant context safely within transactions and account for pooled connections.
- Platform-level records are explicitly identified as platform-scoped rather than silently bypassing tenant checks.

---

## 3. Technology choices

The following is the intended stack. Versions must be selected from currently supported stable releases at implementation time, pinned in lockfiles, and upgraded deliberately.

### 3.1 Application stack

| Layer | Preferred technology | Responsibility |
|---|---|---|
| Web frontend | React + TypeScript | Customer, tenant-admin, and platform-admin interfaces |
| Frontend build | Vite | Development/build tooling |
| UI | Tailwind CSS + shadcn/ui | Accessible, consistent UI primitives |
| Charts | Recharts or an equivalent maintained chart library | Business and system dashboards |
| Backend | Node.js + TypeScript + Express | REST APIs and domain orchestration |
| Validation | Zod | Request, environment, configuration, and event validation |
| Primary database | PostgreSQL | Source of truth for business and platform data |
| ORM | Prisma | Schema, migrations, and typed access; raw SQL is allowed for justified cases |
| Cache/coordination | Redis | Caching, rate-limiting state, distributed coordination, BullMQ storage |
| Job processing | BullMQ | Scheduled, delayed, retriable background jobs on Redis |
| Message broker | RabbitMQ | Operational asynchronous messaging and routing |
| Event streaming | Apache Kafka | Durable event streams, replay, and analytics consumers |
| Real-time UI | SSE initially; WebSockets where bidirectional communication is required | Live dashboard updates and controls |
| Reverse proxy | Nginx | TLS termination, routing, request limits, and static content routing |
| Containers | Docker + Docker Compose | Reproducible local, staging, and single-VM deployment |
| CI/CD | GitHub Actions | PR checks, image build, registry push, deployment orchestration |
| Cloud | Oracle Cloud Infrastructure (OCI) | VM, network, registry, storage, and deployment target |
| Infrastructure as code | Terraform, later phase | Repeatable OCI infrastructure |

### 3.2 Observability stack

| Tool | Responsibility |
|---|---|
| OpenTelemetry SDKs | Instrument HTTP, database, messaging, and worker execution |
| OpenTelemetry Collector | Receive, process, and export telemetry |
| Prometheus | Scrape and store metrics |
| Grafana | Dashboards and alert visualization |
| Loki | Centralized structured logs |
| Tempo | Distributed trace storage and querying |

Keep observability as a coherent subsystem. Avoid adding multiple tools for the same purpose without a documented reason.

### 3.3 Runtime and package manager

- Use a currently supported Node.js LTS release, verified from the official Node.js release schedule when the project is bootstrapped. Pin it in `.nvmrc` (or an equivalent runtime file), `package.json` `engines`, CI, and Docker images.
- Do not silently choose an end-of-life Node version merely because it is installed on a developer machine.
- Use `pnpm` workspaces for the monorepo unless the repository already has a deliberate, working package-manager choice.
- Commit the package-manager lockfile and use frozen-lockfile installs in CI.
- Pin container image tags to supported versions; avoid unqualified `latest` tags.

### 3.4 Deliberate exclusions from the initial stack

Do not add these in the first implementation unless a concrete requirement emerges:

- Kubernetes / Helm.
- A service mesh.
- A large fleet of independently deployed microservices.
- MongoDB as a second primary database.
- Multiple API gateways.
- Multiple message brokers beyond the selected RabbitMQ and Kafka use cases.
- A complex general-purpose workflow builder.
- Real payment processing.
- Real customer PII or production customer data.

These may be future learning exercises, not initial requirements.

---

## 4. High-level system architecture (HLD)

### 4.1 Architectural style

Start with a **modular monolith for core business APIs**, plus independently runnable worker/consumer processes.

This is intentional:

- Domain modules remain separated in code.
- API request handling and core business transactions stay easy to reason about.
- BullMQ workers, RabbitMQ consumers, Kafka consumers, and the simulator run as separate processes and can be scaled/restarted independently.
- A module can later be extracted into a service if independent scaling, ownership, release cadence, or fault isolation justifies it.
- Do not call every code module a microservice.

### 4.2 Logical architecture

```mermaid
flowchart TB
    U[Customer / Agent / Tenant Admin] --> WEB[React Web Application]
    SA[Platform Super Admin] --> WEB
    SIM[Customer Simulation Engine] -->|Synthetic HTTP traffic| NGINX[Nginx Reverse Proxy]
    WEB -->|HTTPS / REST| NGINX
    NGINX --> API[Node.js API - Modular Monolith]

    subgraph API_DOMAINS[Core Business Modules]
      AUTH[Auth & RBAC]
      TENANT[Tenant Management]
      CUSTOMER[Customer CRM]
      TICKET[Ticket Management]
      WORKFLOW[Workflow Engine]
      NOTIFY[Notification Module]
      ANALYTICS[Analytics API]
      ADMIN[Platform Admin & Simulation Control]
    end
    API --> AUTH
    API --> TENANT
    API --> CUSTOMER
    API --> TICKET
    API --> WORKFLOW
    API --> NOTIFY
    API --> ANALYTICS
    API --> ADMIN

    API <--> PG[(PostgreSQL)]
    API <--> REDIS[(Redis)]
    API --> OUTBOX[Transactional Outbox]
    OUTBOX --> RELAY[Outbox Relay / Publisher]
    RELAY --> RMQ[(RabbitMQ)]
    RELAY --> KAFKA[(Kafka)]

    RMQ --> RWORK[Operational RabbitMQ Consumers]
    REDIS <--> BULL[BullMQ Queues]
    BULL --> BWORK[BullMQ Workers]
    KAFKA --> KWORK[Kafka Consumers]

    RWORK --> PG
    BWORK --> PG
    KWORK --> PG

    API --> OTEL[OpenTelemetry SDK]
    RWORK --> OTEL
    BWORK --> OTEL
    KWORK --> OTEL
    SIM --> OTEL
    OTEL --> COLLECTOR[OpenTelemetry Collector]
    COLLECTOR --> PROM[Prometheus]
    COLLECTOR --> TEMPO[Tempo]
    COLLECTOR --> LOKI[Loki]
    PROM --> GRAFANA[Grafana]
    TEMPO --> GRAFANA
    LOKI --> GRAFANA
    API -->|SSE / WebSocket updates| WEB
```

### 4.3 Process boundaries

Run these as separate processes/containers when implemented:

- `web` — React frontend build served through Nginx or a static web server.
- `api` — Express HTTP API.
- `simulator` — synthetic customer and traffic generator.
- `worker-bullmq` — scheduled and background job processors.
- `consumer-rabbitmq` — operational message consumers.
- `consumer-kafka` — event-stream consumers.
- `otel-collector` — telemetry pipeline.
- Infrastructure dependencies: PostgreSQL, Redis, RabbitMQ, Kafka, Prometheus, Grafana, Loki, Tempo, Nginx.

Initially, one worker process may host several related queues. Keep queue/consumer registration separate so that processes can be split later without redesigning business logic.

### 4.4 Request path and data ownership

- PostgreSQL is the source of truth for transactional business data.
- Redis is a cache/coordination layer; cache loss must not destroy business state.
- BullMQ stores job state in Redis; jobs must be safe to retry.
- RabbitMQ transports operational messages between processes.
- Kafka retains ordered records within a partition and supports independent stream consumers and replay according to topic retention.
- Observability systems store telemetry, not canonical business records.
- The simulator creates synthetic business actions through public/internal application APIs; it must not bypass core domain validation to create fake success metrics.

---

## 5. Backend module design

### 5.1 Suggested monorepo layout

This is the target layout, not a reason to generate all directories immediately. Create folders when a real implementation is added.

```text
opspulse/
├── apps/
│   ├── web/
│   │   └── src/
│   │       ├── app/
│   │       ├── routes/
│   │       ├── features/
│   │       │   ├── auth/
│   │       │   ├── customers/
│   │       │   ├── tickets/
│   │       │   ├── workflows/
│   │       │   ├── tenant-admin/
│   │       │   ├── platform-admin/
│   │       │   ├── live-traffic/
│   │       │   ├── simulation/
│   │       │   ├── infrastructure/
│   │       │   └── analytics/
│   │       ├── components/
│   │       ├── hooks/
│   │       └── lib/
│   │
│   ├── api/
│   │   └── src/
│   │       ├── app.ts
│   │       ├── server.ts
│   │       ├── config/
│   │       ├── modules/
│   │       │   ├── auth/
│   │       │   ├── tenants/
│   │       │   ├── memberships/
│   │       │   ├── users/
│   │       │   ├── roles-permissions/
│   │       │   ├── customers/
│   │       │   ├── teams/
│   │       │   ├── tickets/
│   │       │   ├── workflows/
│   │       │   ├── notifications/
│   │       │   ├── analytics/
│   │       │   ├── simulations/
│   │       │   ├── platform-admin/
│   │       │   └── audit/
│   │       ├── infrastructure/
│   │       │   ├── database/
│   │       │   ├── cache/
│   │       │   ├── messaging/
│   │       │   ├── event-streaming/
│   │       │   ├── jobs/
│   │       │   ├── telemetry/
│   │       │   └── email/
│   │       ├── middleware/
│   │       ├── routes/
│   │       ├── common/
│   │       └── health/
│   │
│   ├── workers/
│   │   ├── bullmq/
│   │   ├── rabbitmq/
│   │   └── kafka/
│   │
│   └── simulator/
│       └── src/
│           ├── engine/
│           ├── personas/
│           ├── scenarios/
│           ├── traffic-profiles/
│           ├── clients/
│           ├── controls/
│           └── telemetry/
│
├── packages/
│   ├── shared-types/
│   ├── validation/
│   ├── event-contracts/
│   ├── config/
│   └── test-utils/
│
├── prisma/
│   ├── schema.prisma
│   └── migrations/
│
├── infra/
│   ├── docker/
│   ├── compose/
│   ├── nginx/
│   ├── prometheus/
│   ├── grafana/
│   ├── otel/
│   ├── loki/
│   ├── tempo/
│   └── terraform/
│
├── scripts/
├── docs/
├── .github/workflows/
├── .env.example
├── pnpm-workspace.yaml
├── package.json
├── pnpm-lock.yaml
├── agent.md
└── README.md
```

### 5.2 Module boundaries

Each backend domain module should use a clear internal structure where useful:

```text
module-name/
├── routes/          # HTTP route definitions
├── controller/      # HTTP request/response mapping
├── service/         # Use cases / orchestration
├── repository/      # Persistence queries
├── schema/          # Zod request and domain schemas
├── domain/          # Domain rules and state transitions
├── events/          # Events emitted/consumed by this module
└── module.test.ts
```

Do not create all of these folders for every tiny module if they add no value. The important rule is separation of HTTP concerns, business logic, persistence, and integration code.

### 5.3 API conventions

- Prefix APIs with `/api/v1`.
- Use REST conventions and meaningful HTTP status codes.
- Validate path parameters, query parameters, headers, and request bodies with Zod.
- Use a consistent error response envelope.
- Include a request/correlation ID in logs and responses where appropriate.
- Use cursor pagination for large or frequently changing collections where practical; offset pagination is acceptable for small administrative lists.
- Support explicit sorting and filtering with allowlisted fields.
- Never interpolate untrusted sort fields or SQL fragments.
- Add idempotency support for operations where client retries could create duplicates, especially ticket creation and simulation start commands.
- Version event contracts separately from HTTP API versioning.

Suggested response shape:

```json
{
  "data": {},
  "meta": {
    "requestId": "..."
  }
}
```

Suggested error shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request could not be validated.",
    "details": [],
    "requestId": "..."
  }
}
```

Do not return stack traces, database errors, secrets, or internal host details to clients.

### 5.4 Initial API surface (illustrative)

These endpoints are a design guide, not a mandate to implement all at once.

**Authentication and identity**

```text
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/refresh
POST   /api/v1/auth/logout
GET    /api/v1/auth/me
POST   /api/v1/auth/forgot-password       # later
POST   /api/v1/auth/reset-password        # later
```

**Tenant and membership**

```text
POST   /api/v1/tenants
GET    /api/v1/tenants/current
PATCH  /api/v1/tenants/current
GET    /api/v1/tenants/current/members
POST   /api/v1/tenants/current/invitations
PATCH  /api/v1/tenants/current/members/:userId
```

**Customers**

```text
POST   /api/v1/customers
GET    /api/v1/customers
GET    /api/v1/customers/:customerId
PATCH  /api/v1/customers/:customerId
DELETE /api/v1/customers/:customerId      # archive/soft-delete semantics
GET    /api/v1/customers/:customerId/activity
```

**Tickets**

```text
POST   /api/v1/tickets
GET    /api/v1/tickets
GET    /api/v1/tickets/:ticketId
PATCH  /api/v1/tickets/:ticketId
POST   /api/v1/tickets/:ticketId/assign
POST   /api/v1/tickets/:ticketId/comments
POST   /api/v1/tickets/:ticketId/resolve
POST   /api/v1/tickets/:ticketId/reopen
GET    /api/v1/tickets/:ticketId/timeline
```

**Platform administration**

```text
GET    /api/v1/platform/overview
GET    /api/v1/platform/tenants
GET    /api/v1/platform/services/health
GET    /api/v1/platform/traffic
GET    /api/v1/platform/requests/:requestId
GET    /api/v1/platform/queues
GET    /api/v1/platform/deployments
GET    /api/v1/platform/audit-logs
```

**Simulation control**

```text
POST   /api/v1/platform/simulations
GET    /api/v1/platform/simulations
GET    /api/v1/platform/simulations/:runId
POST   /api/v1/platform/simulations/:runId/stop
POST   /api/v1/platform/simulations/:runId/pause
POST   /api/v1/platform/simulations/:runId/resume
```

**Fault experiments**

```text
GET    /api/v1/platform/fault-experiments/catalog
POST   /api/v1/platform/fault-experiments/:experimentId/start
POST   /api/v1/platform/fault-experiments/:runId/stop
```

Do not expose arbitrary config or command execution endpoints.

---

## 6. Data model and persistence design

### 6.1 Initial entity map

The following diagram describes the conceptual relationships. Refine columns, constraints, and cardinality during the database design phase.

```mermaid
erDiagram
    TENANT ||--o{ MEMBERSHIP : has
    USER ||--o{ MEMBERSHIP : joins
    ROLE ||--o{ MEMBERSHIP_ROLE : assigned
    MEMBERSHIP ||--o{ MEMBERSHIP_ROLE : receives
    ROLE ||--o{ ROLE_PERMISSION : grants
    PERMISSION ||--o{ ROLE_PERMISSION : included

    TENANT ||--o{ CUSTOMER : owns
    TENANT ||--o{ TEAM : owns
    TENANT ||--o{ TICKET : owns
    CUSTOMER ||--o{ TICKET : raises
    TEAM ||--o{ TICKET : handles
    USER ||--o{ TICKET : assigned_to
    TICKET ||--o{ TICKET_COMMENT : contains
    USER ||--o{ TICKET_COMMENT : writes
    TICKET ||--o{ TICKET_EVENT : records

    TENANT ||--o{ WORKFLOW : configures
    WORKFLOW ||--o{ WORKFLOW_EXECUTION : runs
    TENANT ||--o{ NOTIFICATION : owns
    USER ||--o{ NOTIFICATION : receives
    TENANT ||--o{ AUDIT_LOG : records

    TENANT ||--o{ SIMULATION_RUN : generates
    SIMULATION_RUN ||--o{ SIMULATION_REQUEST : includes
    SIMULATION_RUN ||--o{ FAULT_EXPERIMENT_RUN : may_trigger

    TENANT {
      uuid id PK
      string name
      string slug UK
      string status
      datetime created_at
    }
    USER {
      uuid id PK
      string email UK
      string password_hash
      string status
      datetime created_at
    }
    MEMBERSHIP {
      uuid id PK
      uuid tenant_id FK
      uuid user_id FK
      string status
    }
    CUSTOMER {
      uuid id PK
      uuid tenant_id FK
      string name
      string email
      string status
    }
    TICKET {
      uuid id PK
      uuid tenant_id FK
      uuid customer_id FK
      uuid team_id FK
      uuid assignee_user_id FK
      string status
      string priority
      datetime created_at
    }
    TICKET_COMMENT {
      uuid id PK
      uuid ticket_id FK
      uuid author_user_id FK
      boolean is_internal
      text body
    }
    OUTBOX_EVENT {
      uuid id PK
      string aggregate_type
      uuid aggregate_id
      string event_type
      json payload
      datetime occurred_at
      datetime published_at
    }
```

### 6.2 Initial table groups

**Identity and access**

```text
users
user_credentials (optional if credentials are separated)
tenants
memberships
roles
permissions
role_permissions
membership_roles
refresh_tokens
invitations
```

**CRM and support**

```text
customers
customer_tags
customer_tag_assignments
customer_activities
teams
team_members
tickets
ticket_comments
ticket_events
sla_policies
```

**Workflow and notifications**

```text
workflows
workflow_executions
workflow_execution_steps
notifications
notification_attempts
```

**Platform and reliability**

```text
outbox_events
inbox_processed_messages (or equivalent idempotency store)
idempotency_keys
audit_logs
simulation_runs
simulation_requests
fault_experiment_runs
platform_settings
```

Avoid persisting every high-frequency infrastructure metric in PostgreSQL. Use Prometheus/Grafana for time-series metrics and store only relevant simulation summaries, business outcomes, audit details, and reference IDs in the application database.

### 6.3 Database rules

- Use UUID identifiers unless a specific requirement justifies another type.
- Store timestamps in UTC; render in the user's local timezone in the UI.
- Use explicit database constraints for uniqueness, nullability, and valid relationships.
- Add indexes based on real query patterns; do not index every column.
- Use transactions for multi-row operations that must be atomic.
- Use migrations as the only normal schema-change mechanism.
- Use soft deletion only where history or recovery is valuable; define what `deleted_at` means.
- Avoid storing derived counts that can be queried cheaply; use materialized/read models only when justified.
- Do not persist plaintext passwords or refresh tokens.
- Avoid putting secrets or unnecessary sensitive information in audit payloads and event payloads.

---

## 7. Authentication and application security

### 7.1 Authentication approach

Preferred initial browser authentication:

- Short-lived access JWT.
- Refresh token rotation.
- Refresh token stored in a `Secure`, `HttpOnly`, appropriately `SameSite` cookie.
- Store only a hash of refresh tokens in PostgreSQL (or a deliberately chosen secure store) and support revocation/rotation.
- Protect cookie-authenticated refresh/logout endpoints against CSRF according to the deployment and cookie strategy.
- Keep access tokens out of persistent browser local storage where practical; use memory and a secure refresh flow.
- Use Argon2id for password hashing if supported by the deployment environment; otherwise select a maintained, appropriately configured password-hashing library.
- Add login throttling and account abuse protection.

JWT claims should be minimal. Do not trust tenant selection or high-privilege claims from an unverified token. Resolve active roles and membership state on the server according to the chosen token/session model.

### 7.2 Session authentication learning exercise

The primary product should use the selected JWT/refresh-token flow. A separate documented learning exercise may implement server-side sessions to compare:

- Stateful server sessions.
- Signed tokens.
- Session storage.
- Revocation.
- Cookie behavior.
- CSRF trade-offs.

Do not build two competing production authentication systems into the primary application without a need.

### 7.3 Required security controls

- HTTPS in deployed environments.
- Helmet/security headers.
- Strict CORS allowlist.
- Zod validation at trust boundaries.
- Parameterized queries and ORM-safe access.
- Rate limiting for authentication and sensitive endpoints.
- Strong password hashing.
- Secure cookie configuration.
- CSRF protection where cookie authentication requires it.
- Tenant isolation tests.
- Permission checks on the server.
- Audit logs for privileged actions.
- Secret management outside Git.
- Dependency and container image scanning in CI.
- Request body size limits and upload limits if uploads are added.
- Safe error responses.
- Logging that redacts credentials, tokens, cookies, and sensitive customer data.
- Explicit security review before public exposure.

### 7.4 Super Admin protection

- Require strong authentication; add MFA before considering the platform ready for public production use.
- Keep platform role assignment restricted to a bootstrap/admin process.
- Audit tenant impersonation or privileged tenant support access.
- Make fault injection and simulation controls available only to an authorized platform role and only in approved environments.
- Require confirmation for high-impact experiments and show the target environment prominently.

---

## 8. Asynchronous processing: use each component for a clear reason

The project intentionally includes Redis, BullMQ, RabbitMQ, and Kafka, but they are not interchangeable.

### 8.1 Responsibility matrix

| Technology | Primary responsibility in OpsPulse | Example |
|---|---|---|
| Redis | Cache, rate-limit state, coordination, BullMQ backing store | Cache customer summary |
| BullMQ | Delayed/scheduled/retriable jobs | Send SLA reminder in 15 minutes |
| RabbitMQ | Operational message routing between processes | Route ticket assignment and notification commands |
| Kafka | Durable domain-event stream and replay | Stream ticket events to analytics consumers |
| PostgreSQL | Canonical transactional business state | Persist ticket and outbox event |

Do not publish every internal function call to every broker. Use the simplest suitable mechanism for each workflow.

### 8.2 Example ticket-created workflow

```mermaid
sequenceDiagram
    autonumber
    participant C as Customer / Simulator
    participant API as Node.js API
    participant DB as PostgreSQL
    participant O as Outbox Relay
    participant R as RabbitMQ
    participant W as Operational Worker
    participant Q as BullMQ / Redis
    participant K as Kafka
    participant A as Analytics Consumer
    participant UI as Admin Dashboard

    C->>API: POST /api/v1/tickets
    API->>API: Authenticate, authorize, validate, rate-limit
    API->>DB: Transaction: insert ticket + outbox event
    DB-->>API: Commit
    API-->>C: 201 Created + request ID
    O->>DB: Read unpublished outbox records
    O->>R: Publish operational event (confirm)
    O->>K: Publish domain event (ack)
    O->>DB: Mark destination publication state
    R->>W: Deliver ticket-created message
    W->>W: Idempotency check + business action
    W->>Q: Enqueue delayed SLA / notification jobs
    Q->>W: Worker receives job when due
    W->>DB: Persist delivery / processing status
    K->>A: Consume ticket event
    A->>DB: Update analytics/read model (if needed)
    API-->>UI: SSE/WebSocket status updates
```

### 8.3 Transactional outbox rules

The API must not perform a PostgreSQL commit and then assume a direct broker publish is guaranteed. A process can crash between the database commit and the publish.

Use the transactional outbox pattern:

1. In one PostgreSQL transaction, persist the business change and an outbox event.
2. A relay reads unpublished outbox rows.
3. Publish to the destinations required by that event (RabbitMQ, Kafka, or both where justified).
4. Record delivery state per destination or use a robust publication state model.
5. Retry transient failures with bounded backoff.
6. Expect at-least-once delivery; consumers must be idempotent.

Important design details:

- Publishing to two brokers is not one atomic transaction. Track each destination independently so a partial publish can recover without pretending both succeeded.
- Do not mark an event fully delivered until all required destinations have been confirmed.
- Avoid unbounded retries that permanently block later events; design retry scheduling and poison-message visibility.
- Use stable event IDs.
- Preserve event ordering where the domain requires it; do not assume global ordering across partitions or queues.
- Keep event payloads versioned and small.

### 8.4 RabbitMQ design

Use RabbitMQ for operational asynchronous messaging and routing.

Conceptual exchange/queue layout:

```text
Exchange: opspulse.domain.events (topic)
  routing key: ticket.created
      -> queue: ticket.assignment
      -> queue: workflow.trigger
      -> queue: ticket.audit

Exchange: opspulse.commands (direct/topic)
  routing key: notification.send
      -> queue: notification.dispatch

  routing key: ticket.assign
      -> queue: ticket.assignment.commands

Dead-letter exchange: opspulse.dlx
  -> queues for failed/poison messages by message family
```

Implementation concepts to learn and demonstrate:

- Direct, topic, and fanout exchanges where useful.
- Queue bindings and routing keys.
- Durable queues and persistent messages where required.
- Publisher confirms.
- Manual acknowledgements.
- Prefetch and bounded consumer concurrency.
- Retry policies and dead-letter exchanges/queues.
- Idempotent consumers.
- Graceful consumer shutdown and requeue policy.
- Queue depth, unacknowledged messages, publish rate, delivery rate, and consumer health metrics.

Do not simply acknowledge before the business operation has safely completed. Choose ack/nack/retry behavior intentionally and document it.

### 8.5 BullMQ design

Use BullMQ for background work with job semantics such as delay, schedule, priority, retry, and progress.

Initial queue families:

```text
notifications
sla-timers
report-generation
customer-imports             # later
workflow-actions
simulation-control            # control jobs only; traffic generation is a separate process
```

Implementation concepts:

- Queue producers and workers.
- Job IDs and deduplication.
- Job lifecycle and state transitions.
- Delayed and scheduled jobs.
- Priority and concurrency.
- Retry with exponential backoff and jitter where supported/appropriate.
- Failed-job handling and bounded retention.
- Job progress and completion events.
- Worker graceful shutdown.
- Redis connection management.

BullMQ is backed by Redis. Use key prefixes and clear queue names. Do not use BullMQ as a substitute for Kafka event retention or RabbitMQ routing.

### 8.6 Kafka design

Use Kafka for the durable domain-event stream and stream-processing/analytics learning exercises.

Possible topic names:

```text
opspulse.domain-events.v1
opspulse.ticket-events.v1
opspulse.customer-events.v1
opspulse.audit-events.v1
opspulse.simulation-events.v1
```

Start with fewer topics if a shared topic and event type are sufficient; split by domain when retention, throughput, access, or consumer requirements justify it.

Partition keys should preserve ordering for an entity when necessary, typically a stable entity ID such as `ticketId` or `customerId`. Include `tenantId` in the event envelope and validate tenant access in consumers.

Implementation concepts:

- Producer delivery acknowledgement.
- Topics and partitions.
- Consumer groups.
- Offsets and commit strategy.
- Retry and poison-event handling.
- Retention and replay.
- Partition key and ordering trade-offs.
- Consumer lag and rebalance behavior.
- Schema/event contract versioning.

Do not claim exactly-once end-to-end business processing unless the entire data flow and side effects actually provide it. Design for replay and idempotent effects.

### 8.7 Event envelope

Use a shared, versioned event contract. A conceptual envelope:

```json
{
  "eventId": "uuid",
  "eventType": "ticket.created",
  "eventVersion": 1,
  "occurredAt": "2026-11-30T10:00:00.000Z",
  "tenantId": "uuid",
  "aggregateType": "ticket",
  "aggregateId": "uuid",
  "correlationId": "uuid",
  "causationId": null,
  "actor": {
    "type": "customer",
    "id": "uuid"
  },
  "data": {}
}
```

Rules:

- Validate event payloads at producer and/or consumer boundaries.
- Use stable event names and explicit versions.
- Never include raw passwords, access tokens, cookies, secret keys, or unnecessary PII.
- Use `eventId` for deduplication.
- Propagate trace context and correlation IDs through messages.
- Document compatibility rules before changing an event contract.

---

## 9. Redis and caching strategy

Redis is not the source of truth for business records.

Initial use cases:

1. Cache tenant settings and read-heavy customer summaries.
2. Cache selected dashboard aggregates with short TTLs.
3. Store rate-limit counters or token-bucket state.
4. Support distributed coordination/locks only where justified.
5. Back BullMQ queues.

Caching rules:

- Define a cache key convention including tenant scope where data is tenant-specific.
- Set explicit TTLs.
- Define invalidation behavior on writes.
- Avoid caching authorization decisions for longer than the security model permits.
- Handle Redis downtime gracefully for cache use cases; do not return empty data as if it were valid.
- Do not make critical ticket creation depend on a cache hit.
- Use a cache-aside pattern initially.
- Monitor hit rate, miss rate, memory, evictions, command latency, and connection health.

Example cache flow:

```mermaid
flowchart TD
    R[GET customer profile] --> C{Redis cache hit?}
    C -->|Yes| V[Return cached representation]
    C -->|No| DB[Query PostgreSQL]
    DB --> SET[Store with TTL]
    SET --> V2[Return response]
    W[Customer profile updated] --> DBW[Commit PostgreSQL update]
    DBW --> INV[Invalidate/update affected cache keys]
```

---

## 10. Customer Simulation Engine

This is a first-class project subsystem, not a one-off load-test script.

### 10.1 Design goals

- Create synthetic tenants, users, customers, and realistic customer activity.
- Generate requests through application APIs so normal validation and business logic execute.
- Model user journeys rather than repeatedly hitting one endpoint.
- Support configurable concurrency, request rates, ramp-up, duration, traffic patterns, and scenario mix.
- Record run configuration, lifecycle, result summaries, and request outcomes.
- Propagate simulation run ID, synthetic actor ID, request ID, correlation ID, and trace context.
- Support graceful stop and cancellation.
- Enforce hard caps and environment allowlists.

### 10.2 Simulation control model

A simulation run should have a lifecycle similar to:

```text
created -> validating -> queued -> running -> stopping -> completed
                                              |             |
                                              v             v
                                            failed        cancelled
```

Store at minimum:

- `runId`.
- Environment identifier.
- Initiating platform admin.
- Tenant(s) in scope.
- Scenario and scenario version.
- Customer persona distribution.
- Target concurrency.
- Target request rate.
- Ramp-up duration.
- Test duration.
- Start/end timestamps.
- Status and stop reason.
- Aggregate counts: attempted, succeeded, failed, cancelled.
- Latency summaries and error categories.
- Optional trace/request references for sampling and investigation.

Do not persist every low-level metric point in the relational database. Use telemetry systems for high-cardinality/time-series data and store run summaries in PostgreSQL.

### 10.3 Customer personas

Initial personas:

| Persona | Behavior |
|---|---|
| Normal customer | Registers, views own dashboard, occasionally creates a ticket, checks status |
| Active customer | Creates tickets, comments, checks notifications, updates profile |
| High-volume customer | Performs repeated but bounded ticket and comment operations |
| Retry-prone client | Simulates timeouts and retries with idempotency keys |
| Enterprise tenant | Runs bulk-like imports and multiple concurrent user journeys |
| Read-heavy customer | Repeatedly reads customer/ticket/dashboard data to exercise caching |

Persona proportions must sum to 100% and be validated.

### 10.4 Initial scenarios

1. **Ticket lifecycle:** create ticket → view ticket → add comment → check status → resolve/close where allowed.
2. **Customer onboarding:** create synthetic user/customer → verify profile → create first ticket.
3. **Read-heavy CRM:** search/list customers → open customer profile → view activity.
4. **Support burst:** create tickets across several synthetic tenants with varied priority.
5. **Notification workload:** trigger ticket events and exercise async notification processing.
6. **SLA workload:** create tickets and allow delayed SLA jobs to become due.
7. **Mixed production-like traffic:** weighted mixture of reads, writes, comments, and status checks.

Each scenario must define expected business outcomes and safe request bounds.

### 10.5 Traffic profiles

- Steady: constant target rate.
- Ramp-up: gradually increase to target.
- Spike: controlled short burst.
- Wave: periodically vary load.
- Soak: sustained moderate load over a longer interval.
- Recovery: continue normal traffic while a controlled dependency failure is removed.

### 10.6 Simulator UI controls

The Super Admin should be able to configure:

- Number of synthetic customers/users.
- Tenant count and distribution.
- Scenario mix.
- Concurrent virtual users.
- Target requests per second.
- Ramp-up time.
- Duration.
- Traffic pattern.
- Optional controlled failure experiment (non-production only).

The UI must show validated effective limits before starting. It must display the target environment and make stop/pause controls easy to find.

### 10.7 Safety limits

- Define conservative defaults and configurable hard maximums in server-side configuration.
- Do not trust client-supplied maximums.
- Reject simulation requests that exceed environment capacity limits.
- Add global and per-run concurrency limits.
- Add an emergency global kill switch.
- Stop runs automatically at their configured deadline.
- Use cancellation signals and bounded shutdown.
- Do not allow simulator destination URLs supplied by ordinary users. Target only the configured OpsPulse API base URL for the selected local/staging environment.
- Never run high-volume tests against production.
- Do not make simulation generation part of the API request process; run it as a separate process/worker.

### 10.8 Simulator architecture

```mermaid
flowchart TD
    ADMIN[Super Admin UI] --> API[Simulation Control API]
    API --> AUTHZ[Platform role + environment checks]
    AUTHZ --> DB[(PostgreSQL: simulation_runs)]
    API --> CONTROL[Simulation Control Queue / Redis]
    CONTROL --> ENGINE[Simulation Engine Process]
    ENGINE --> PERSONA[Persona Scheduler]
    PERSONA --> SCENARIO[Scenario Runner]
    SCENARIO --> CLIENT[HTTP Client / Rate Controller]
    CLIENT --> OPS[OpsPulse API]
    OPS --> RESULT[Real business workflows]
    ENGINE --> TEL[OpenTelemetry + run metrics]
    RESULT --> TEL
    TEL --> OBS[Prometheus / Tempo / Grafana]
    ENGINE --> DB
```

The simulator should use a bounded concurrency mechanism and cancellation-aware request handling. Avoid unbounded `Promise.all` over large customer/request sets.

---

## 11. Live request visualization and observability

### 11.1 What the dashboard must show

The Live Traffic page should not merely animate fake arrows. It should reflect actual requests and instrumented processing stages.

For each sampled request/trace, expose:

- Request ID.
- Trace ID.
- Correlation ID.
- Simulation run ID, if present.
- Timestamp.
- Method and sanitized route template.
- Tenant reference (avoid exposing private tenant data unnecessarily).
- Status code / outcome.
- Total duration.
- Processing stages/spans.
- Database operation summary where safe.
- Broker/job identifiers where useful.
- Retry count and final state where known.
- Error category and safe error summary.

Do not expose authorization headers, cookies, request secrets, full sensitive payloads, or raw PII in the dashboard.

### 11.2 Distributed tracing

Use OpenTelemetry-compatible instrumentation. Propagate W3C trace context across:

- HTTP request → API module.
- API → database operation.
- API/outbox relay → RabbitMQ publication and consumer.
- API/outbox relay → Kafka publication and consumer.
- API → BullMQ job → worker.
- Simulator → API request.

A background message/job must continue the originating trace where supported, or use a linked trace/span with the original correlation information. Do not generate unrelated IDs that make the request path impossible to follow.

### 11.3 Live dashboard transport

Start with Server-Sent Events (SSE) for server-to-browser updates:

- Live request summaries.
- Service health changes.
- Simulation run state.
- Queue summaries.
- Recent incidents/alerts.

Use WebSockets only where true bidirectional, low-latency communication is needed. Do not create a WebSocket connection for every individual worker event if aggregation/batching is more efficient.

### 11.4 System KPIs

**API**

- Requests/sec and requests/min.
- Request count by route/status.
- Error rate.
- Latency p50, p90, p95, p99.
- Active requests.
- Rate-limited requests.
- Timeout count.

**Node.js process**

- CPU utilization.
- Heap used/total.
- RSS memory.
- Event-loop lag/utilization where instrumented.
- Active handles/connections where safe and useful.
- Process uptime and restart count.

**PostgreSQL**

- Connection pool active/idle/waiting.
- Query latency and slow-query summaries.
- Connection count.
- Transaction/lock indicators.
- Database size and health.

**Redis**

- Memory and eviction metrics.
- Hit/miss rate.
- Command latency.
- Connected clients.
- Availability.

**BullMQ**

- Waiting, active, delayed, completed, failed, and stalled jobs.
- Job throughput.
- Job processing duration.
- Retry count.
- Queue age / oldest waiting job.

**RabbitMQ**

- Queue depth.
- Ready/unacknowledged messages.
- Publish/delivery/ack rate.
- Consumer count and health.
- Redeliveries and dead-letter volume.

**Kafka**

- Broker availability.
- Topic/partition health.
- Producer errors and throughput.
- Consumer-group lag.
- Offset progress and rebalance events where available.

**Business**

- Tenants and active users.
- Customers created.
- Tickets created/resolved.
- Open backlog.
- SLA breaches.
- Average resolution time.
- Notification success/failure.

### 11.5 Observability principles

- Metrics should use bounded-cardinality labels. Never label Prometheus metrics with raw user IDs, ticket IDs, request IDs, or arbitrary URL paths.
- Use route templates rather than IDs in metric labels.
- Put high-cardinality identifiers in traces/logs, not metric labels.
- Emit structured JSON logs.
- Include request/trace/correlation IDs in logs.
- Redact secrets and PII.
- Define retention and resource limits for local telemetry storage.
- Dashboards should explain units, time windows, and aggregation semantics.
- Distinguish measured metrics from derived estimates.

---

## 12. Fault Injection and resilience laboratory

### 12.1 Purpose

The Fault Injection Lab exists to teach resilience engineering through controlled, observable experiments. It must not become an unrestricted infrastructure control panel.

### 12.2 Initial experiment catalog

Only add experiments with a clear hypothesis, target, duration, abort condition, and expected signals.

| Experiment | Safe mechanism | Expected learning |
|---|---|---|
| Redis cache unavailable | Application-level cache adapter rejects/short-circuits in non-prod | Cache fallback, dependency timeout behavior |
| RabbitMQ consumer paused | Stop/pause a dedicated non-prod consumer through a fixed control mechanism | Queue backlog, consumer recovery |
| BullMQ worker paused | Pause a named worker process/queue in non-prod | Waiting/delayed jobs, recovery throughput |
| Kafka consumer paused | Pause a named non-prod consumer group | Consumer lag and offset recovery |
| Notification provider degraded | Mock provider returns controlled transient failures | Retry, backoff, dead-letter behavior |
| Artificial API latency | Inject bounded delay in a selected test middleware/dependency adapter | Timeout budget and latency propagation |
| Application-level DB query delay | Use a test-only adapter or controlled query delay, not destructive database commands | Pool saturation, latency, graceful degradation |
| Partial message failure | Test consumer throws for selected synthetic message IDs | Redelivery, idempotency, DLQ |

### 12.3 Experiment lifecycle

```mermaid
stateDiagram-v2
    [*] --> Proposed
    Proposed --> Validating
    Validating --> Scheduled
    Validating --> Rejected
    Scheduled --> Running
    Running --> Stopping
    Running --> Expired
    Stopping --> Completed
    Expired --> Completed
    Running --> Failed
    Completed --> [*]
    Failed --> [*]
    Rejected --> [*]
```

### 12.4 Required safeguards

Every experiment must have:

- Stable experiment ID from a server-side allowlist.
- Explicit supported environments.
- Platform role/permission check.
- Target validation; no arbitrary resource names.
- Maximum duration and automatic expiry.
- Start/stop audit records.
- Precondition check and expected blast-radius text.
- Kill switch.
- Rate/concurrency caps where relevant.
- Recovery action or restart procedure.
- A post-experiment verification step.
- Default disabled in production.

Do not mount `/var/run/docker.sock` into the web API or UI container. Do not give the API unrestricted cloud credentials. If real process lifecycle controls are required in a later phase, use a separately deployed, narrowly privileged operations agent with a fixed command catalog, authenticated control channel, strict authorization, and audit logging. The browser must never be able to submit an arbitrary command.

### 12.5 Example learning experiment

**Hypothesis:** If the notification worker is paused while tickets continue to be created, ticket creation should remain available, notification jobs should accumulate, and notifications should drain after the worker resumes.

Procedure:

1. Verify non-production environment and baseline health.
2. Start a bounded ticket-creation simulation.
3. Record baseline API latency and notification queue depth.
4. Pause the notification worker through the approved experiment control.
5. Observe ticket creation, queue growth, job age, and any unrelated service degradation.
6. Stop the experiment or allow its short expiry.
7. Resume the worker.
8. Observe queue drain, retries, and notification delivery.
9. Verify no duplicate notifications and no lost ticket records.
10. Save experiment results and audit details.

---

## 13. Reliability and distributed-systems patterns

Implement these patterns only in workflows where they make sense, then document and test them.

### 13.1 Timeouts

Every network/dependency call must have an intentional timeout. Avoid requests that can hang indefinitely. Define an end-to-end latency budget and allocate reasonable portions to downstream calls.

### 13.2 Retries

- Retry only transient failures.
- Use bounded attempts.
- Use exponential backoff with jitter when appropriate.
- Do not retry validation errors or permanent authorization failures.
- Avoid retry storms and synchronized retry bursts.
- Make retry behavior visible in logs/metrics.

### 13.3 Idempotency

- Use idempotency keys for client operations that may be retried.
- Use stable event IDs for message consumers.
- Record completed processing in an idempotency/inbox table or an equivalent durable mechanism.
- Ensure a retry does not duplicate ticket creation, workflow side effects, or email dispatch.
- Define idempotency key scope and retention.

### 13.4 Circuit breakers and bulkheads

Introduce a circuit breaker only around a dependency where repeated failures could create cascading resource consumption. Use separate concurrency limits/bulkheads for expensive operations such as report generation and notification delivery. Avoid adding a circuit-breaker library everywhere by default.

### 13.5 Graceful shutdown

For API and worker processes:

- Stop accepting new work on shutdown.
- Finish or safely release in-flight work within a configured grace period.
- Stop queue consumers cleanly.
- Close database and Redis connections.
- Flush telemetry where supported.
- Exit with meaningful status.
- Ensure container restart policies do not conceal a crash loop.

### 13.6 Backpressure

Bound concurrency, queue consumers, request rates, job creation, and simulation traffic. Make queue growth visible. Do not assume adding more workers always solves overload; database connections and downstream capacity may be the bottleneck.

### 13.7 Consistency expectations

- PostgreSQL transactions provide the canonical business consistency boundary.
- Broker publication and worker side effects are asynchronous and may be at-least-once.
- UI dashboards may use eventually consistent projections.
- Show pending/processing states rather than implying an asynchronous operation has completed synchronously.
- Document which API response means “accepted” versus “fully processed.”

---

## 14. Frontend experience and design principles

### 14.1 Application areas

The web app should provide clearly separated navigation/layouts for:

- Public/auth pages.
- Customer portal.
- Tenant workspace.
- Platform Super Admin Control Center.

Do not rely on frontend route hiding for security; backend authorization remains mandatory.

### 14.2 UI standards

- Responsive, accessible, and consistent layouts.
- Clear loading, empty, error, and success states.
- Tables with pagination, sorting, and filters.
- Forms with client-side validation and server-error display.
- Confirmation dialogs for destructive actions.
- Accessible labels, keyboard navigation, and focus states.
- Avoid excessive animation; live status indicators should be meaningful rather than decorative.
- Use reusable components and design tokens.
- Keep business dashboard visual language distinct from the infrastructure/control center while preserving a consistent brand.

### 14.3 Important platform pages

**Overview**

- KPI cards.
- Request throughput and latency charts.
- Service health grid.
- Queue backlog summaries.
- Active simulation runs.
- Recent alerts/incidents.
- Current deployed commit and environment.

**Live Traffic**

- Live request list with filters.
- Request/trace details panel.
- Timeline of spans and asynchronous stages.
- Component path visualization based on actual telemetry.
- Search by request ID, trace ID, or simulation run ID.

**Simulation Lab**

- Scenario picker.
- Persona distribution.
- Customers/tenants count.
- Concurrency, RPS, ramp-up, duration, traffic pattern.
- Estimated impact and server-side maximums.
- Start/pause/resume/stop.
- Run history and comparison.

**Infrastructure**

- Service status and last health check.
- CPU, memory, and process utilization.
- Dependency status.
- Worker health.
- Container/deployment version where available.

**Queue Explorer**

- BullMQ queue counts and job status.
- RabbitMQ queue depth/consumer state.
- Kafka topics/consumer groups/lag.
- Failed and dead-letter inspection with redacted payload summaries.
- Never allow arbitrary replay or deletion without an explicit safe action and audit record.

**Fault Injection**

- Experiment catalog, not a free-form command interface.
- Target environment displayed prominently.
- Hypothesis and expected impact.
- Duration selector constrained by server rules.
- Start/stop and expiry status.
- Experiment timeline and result summary.

---

## 15. Testing strategy

Testing is required throughout development, not postponed until deployment.

### 15.1 Test levels

| Level | What to test | Suggested tool |
|---|---|---|
| Unit | Domain rules, validation, state transitions, calculations | Vitest |
| API integration | Routes, middleware, database behavior | Vitest + Supertest |
| Database integration | Constraints, transactions, migrations, tenant isolation | PostgreSQL test database |
| Messaging integration | Publish/consume, ack/retry, idempotency | Test containers or Docker Compose test stack |
| Worker tests | Job state, retries, scheduling, failure paths | Vitest with test Redis/broker |
| Frontend component | Forms, tables, state, accessibility | Vitest + React Testing Library |
| E2E | Real user journeys and role permissions | Playwright |
| Load | Throughput, latency, saturation, ramp/spike/soak | k6 or the custom simulator |
| Resilience | Dependency failure and recovery | Controlled fault experiments |

### 15.2 Minimum acceptance tests

**Identity and RBAC**

- Valid login and refresh.
- Invalid credentials rejected.
- Revoked refresh token cannot be reused.
- Tenant owner cannot access platform-only endpoints.
- Agent cannot perform admin-only actions.
- Customer cannot view another customer's ticket.

**Tenant isolation**

- Tenant A cannot list Tenant B customers.
- Tenant A cannot fetch Tenant B ticket by ID.
- Tenant A cannot update or delete Tenant B records.
- Tenant A cannot attach a Tenant B customer to its own ticket.
- Tenant context cannot be overridden using a request header or body field.

**Ticket workflow**

- Ticket is persisted correctly.
- State transitions are validated.
- Duplicate idempotency key does not create a duplicate ticket.
- Outbox event is committed with the ticket.
- Consumer retry does not duplicate side effects.

**Messaging and jobs**

- RabbitMQ consumer acknowledges only after safe processing.
- A transient failure is retried according to policy.
- A poison message is visible in the dead-letter path.
- BullMQ delayed job executes at/after its due time within test tolerance.
- BullMQ retry does not duplicate business effects.
- Kafka consumer resumes from the configured offset strategy.
- Duplicate event is harmless.

**Simulator**

- Invalid configuration is rejected server-side.
- Run can be stopped.
- Maximum concurrency and duration are enforced.
- Simulator cannot target an arbitrary external URL.
- Requests include run/correlation IDs.
- Run summary matches the observed request outcomes.

**Fault injection**

- Disabled in production configuration.
- Unauthorized users cannot start experiments.
- Experiment cannot exceed max duration.
- Automatic expiry/kill switch works.
- Start and stop are audited.

**CI/CD**

- PR checks fail on lint, type, test, or build errors.
- Development deployment uses the development artifact/commit.
- Production deployment is triggered only from the protected master release path.
- Failed health checks block a release from being marked healthy.
- Rollback procedure is documented and tested in staging.

### 15.3 Test data

- Use deterministic factories and seed scripts.
- Keep seed data idempotent where practical.
- Include multiple tenants and roles to test isolation.
- Do not use real customer exports.
- Provide a documented development bootstrap account only through local seed configuration; never hard-code a production password.

---

## 16. Git workflow and CI/CD

The primary branches are explicitly:

- `development` — integration/staging branch.
- `master` — release/production branch.

Do not rename these to `main` unless the user explicitly asks.

### 16.1 Branch model

```mermaid
flowchart TD
    F1[feature/auth] --> PR1[PR into development]
    F2[feature/tickets] --> PR1
    F3[fix/cache] --> PR1
    PR1 --> CI1[CI: lint, typecheck, tests, build, security]
    CI1 --> DEV[development]
    DEV --> STAGE[Build and deploy staging]
    STAGE --> VERIFY[Integration / smoke / manual verification]
    VERIFY --> PR2[Release PR: development to master]
    PR2 --> CI2[Required CI and approval]
    CI2 --> MASTER[master]
    MASTER --> RELEASE[Production release workflow]
    RELEASE --> HEALTH[Health checks and smoke tests]
```

Feature branch naming examples:

```text
feature/authentication
feature/tenant-management
feature/customer-crm
feature/ticket-workflow
feature/simulation-engine
fix/tenant-isolation
fix/outbox-retry
chore/dependency-updates
infra/oci-compose-deployment
```

### 16.2 Branch protection

Configure GitHub branch protection/rulesets:

- PR required for `development` and `master`.
- Required CI status checks.
- At least one review for shared/team use; for a solo learning repository, use the strongest practical review/check process without creating an unworkable self-approval requirement.
- Dismiss stale approvals when new commits invalidate review, where appropriate.
- Require conversation resolution where practical.
- Prevent force push and branch deletion on protected branches.
- Restrict direct pushes to `master`.
- Keep `master` releasable.

### 16.3 CI checks

Run CI on pull requests targeting `development` or `master`, and on relevant pushes.

Expected pipeline stages:

1. Checkout exact commit.
2. Set up pinned Node.js runtime and package manager.
3. Install dependencies with frozen lockfile.
4. Lint.
5. Type-check.
6. Unit tests.
7. Integration tests using service containers or a test Compose profile.
8. Build frontend and backend.
9. Build container images.
10. Dependency/security checks.
11. Publish test artifacts/results where useful.

Do not let deployment workflows skip required tests just because they were triggered by a push rather than a PR.

### 16.4 Development deployment

On merge/push to `development`:

```text
GitHub Actions
  -> checkout exact development commit
  -> install with frozen lockfile
  -> lint / typecheck / test / build
  -> build versioned Docker images
  -> tag with commit SHA and metadata
  -> scan images
  -> push to OCIR
  -> deploy to staging on OCI
  -> apply backward-compatible database migration
  -> health checks
  -> smoke tests
  -> record deployment result
```

Staging must use synthetic data and isolated credentials/volumes.

### 16.5 Production deployment

On approved merge to `master`:

```text
GitHub Actions
  -> resolve exact master commit
  -> verify required CI and release policy
  -> select or build immutable artifact for that source revision
  -> scan/verify image digest
  -> obtain production deployment approval if configured
  -> deploy to OCI production stack
  -> run safe migrations
  -> wait for health checks
  -> run smoke tests
  -> mark release healthy or initiate rollback
  -> record commit, image digest, actor, and outcome
```

**Artifact policy:** Prefer build-once/promote-the-same-image-digest from staging to production. If the current pipeline design requires rebuilding after merge to `master`, build from the exact `master` commit and record the immutable image digest. Never deploy a mutable `latest` tag as the only release identifier.

### 16.6 OCI deployment approach

Initial target: one or more Ubuntu-based OCI compute instances running Docker Compose. The repository owner has previously experimented with OCI networking (VCN, subnets, NAT gateway, security lists) and an Ubuntu VM for a SaaS deployment, but current resource state and configuration must be checked before use. Do not assume an instance is running or reuse guessed IPs, OCIDs, credentials, or network settings.

Preferred deployment responsibilities:

- GitHub Actions builds images.
- OCIR stores versioned images.
- OCI VM pulls approved images.
- Docker Compose runs containers.
- Nginx is the public reverse proxy.
- Persistent volumes store PostgreSQL and other required state.
- Backups are configured and restore-tested.
- Secrets are injected securely and never stored in the image.

Do not build the entire application on the OCI VM during every deploy unless there is a documented reason. Build in CI and deploy immutable images.

### 16.7 Staging and production isolation

If resource limits require both environments on one VM initially:

- Use separate Compose project names.
- Use separate Docker networks.
- Use separate database instances or strongly isolated databases/credentials.
- Use separate Redis namespaces/instances as appropriate.
- Use separate volumes and environment files.
- Use separate secrets and hostnames/routes.
- Never run high-load simulation or fault injection on the production stack.
- Clearly show environment identity in the UI and logs.

Separate VMs are preferable when resources and budget allow.

### 16.8 Deployment safety

- Pin deployment to an image digest or commit-specific tag.
- Perform database migrations as a controlled, observable release step.
- Prefer backward-compatible expand/contract migrations.
- Health-check application readiness, not just container existence.
- Do not remove the old image until rollback is possible.
- Have a documented rollback command/procedure.
- Keep persistent data outside disposable containers.
- Test backup restoration, not just backup creation.
- Prevent overlapping deployments with workflow concurrency controls.
- Record deployment metadata in the application or deployment history store.

### 16.9 Suggested GitHub Actions workflow files

```text
.github/workflows/
├── ci.yml
├── deploy-staging.yml
├── deploy-production.yml
├── dependency-review.yml
└── release.yml                 # optional if a separate release process is needed
```

Keep workflows reusable where that reduces duplication. Do not over-abstract a pipeline before it has stabilized.

---

## 17. Docker and infrastructure layout

### 17.1 Compose design

Use Docker Compose for local development and the initial single-VM deployment.

Possible files:

```text
infra/compose/
├── compose.yaml                 # shared base services
├── compose.dev.yaml             # local development overrides
├── compose.observability.yaml   # optional observability profile
├── compose.staging.yaml         # staging overrides
└── compose.production.yaml      # production overrides
```

Do not create unnecessary Compose files if profiles and one base file are clearer. Keep the configuration understandable.

### 17.2 Initial containers

Application processes:

- `web`
- `api`
- `simulator`
- `worker-bullmq`
- `consumer-rabbitmq`
- `consumer-kafka`

Infrastructure services:

- `postgres`
- `redis`
- `rabbitmq`
- `kafka` (use KRaft mode; do not introduce ZooKeeper unless a version-specific requirement forces it)
- `nginx`
- `otel-collector`
- `prometheus`
- `grafana`
- `loki`
- `tempo`

Do not start all resource-heavy services on every developer machine by default. Use clear Compose profiles such as `core`, `messaging`, and `observability` where useful. Document the exact command for each profile.

### 17.3 Docker standards

- Use multi-stage builds.
- Run containers as non-root where practical.
- Use small, maintained base images.
- Pin base-image versions/digests according to the release policy.
- Add `.dockerignore` files.
- Do not copy `.env` or secrets into images.
- Use health checks where reliable.
- Set restart policies intentionally.
- Set resource limits/reservations where supported and appropriate.
- Use named volumes for persistent state.
- Keep internal dependencies on private Docker networks.
- Expose only necessary ports to the host/public interface.
- Avoid exposing PostgreSQL, Redis, RabbitMQ, or Kafka publicly.
- Ensure graceful shutdown signals reach Node.js processes.

### 17.4 Resource planning

Kafka, databases, message brokers, telemetry storage, and application containers can consume significant RAM, CPU, and disk. The agent must inspect actual machine limits before recommending a full-stack cloud deployment.

Start locally with a minimal stack, then enable RabbitMQ, Kafka, and observability incrementally. For OCI, estimate resource usage, configure log/metric retention, and avoid running resource-intensive simulations on a small VM.

---

## 18. Environment configuration and secrets

Provide `.env.example` with documented placeholder values only.

Likely configuration groups:

```text
NODE_ENV
PORT
PUBLIC_APP_URL
API_BASE_URL
CORS_ORIGINS

DATABASE_URL
REDIS_URL
RABBITMQ_URL
KAFKA_BROKERS

ACCESS_TOKEN_SECRET_OR_KEY_CONFIG
ACCESS_TOKEN_TTL
REFRESH_TOKEN_TTL
COOKIE_DOMAIN
COOKIE_SECURE
COOKIE_SAME_SITE

OTEL_SERVICE_NAME
OTEL_EXPORTER_OTLP_ENDPOINT

SIMULATION_ENABLED
SIMULATION_ALLOWED_ENVIRONMENTS
SIMULATION_MAX_CONCURRENCY
SIMULATION_MAX_RPS
SIMULATION_MAX_DURATION_SECONDS
SIMULATION_GLOBAL_KILL_SWITCH

FAULT_INJECTION_ENABLED
FAULT_INJECTION_ALLOWED_ENVIRONMENTS
FAULT_INJECTION_MAX_DURATION_SECONDS

EMAIL_PROVIDER
EMAIL_FROM
EMAIL_PROVIDER_CREDENTIALS

OCI_REGISTRY
IMAGE_TAG
DEPLOY_ENVIRONMENT
```

The actual variable names may evolve. Validate all environment variables at startup and fail fast with a clear, secret-free error when required configuration is missing.

Rules:

- `.env` files are ignored by Git.
- `.env.example` contains no real secrets.
- Production secrets belong in an appropriate secret manager or protected deployment environment.
- Never print secret values in logs.
- Use different secrets for local, staging, and production.
- Rotate credentials if they are accidentally exposed.

---

## 19. Development phases and exit criteria

Follow the order below. Do not jump ahead simply because a technology is interesting. A phase can be split into smaller deliverable slices.

### Phase 0 — Architecture and project foundation

**Deliverables**

- Finalize product scope and role matrix.
- Create HLD, module map, ERD, event catalog, and deployment diagram.
- Initialize monorepo and package manager.
- Configure TypeScript, linting, formatting, environment validation, and test framework.
- Establish Docker Compose core development dependencies.
- Add health endpoints and a minimal API/web shell.
- Add GitHub repository branch and protection plan.

**Exit criteria**

- Local web and API start using documented commands.
- PostgreSQL connection and first migration work.
- CI can install, lint, type-check, test, and build.
- Architecture docs match the code.

### Phase 1 — Core SaaS and identity

**Deliverables**

- Users and tenants.
- Memberships and roles/permissions.
- Authentication and refresh token rotation.
- Tenant isolation middleware/repository rules.
- Customer CRUD and search.
- Teams and membership.
- Ticket creation, listing, viewing, assignment, comments, resolve/reopen.
- Tenant portal and platform Super Admin shell.
- Audit logging for privileged operations.

**Exit criteria**

- All main user roles can sign in and access only permitted features.
- Cross-tenant negative tests pass.
- Ticket journey works end-to-end.
- Critical domain rules have automated tests.

### Phase 2 — Redis and background jobs

**Deliverables**

- Redis connection and health checks.
- Cache-aside customer/tenant read paths.
- Cache invalidation.
- Rate limiting.
- BullMQ queues and workers.
- Async notifications.
- Delayed SLA reminders.
- Job retries, idempotency, and failed-job handling.

**Exit criteria**

- Ticket creation remains available when optional cache reads fail safely.
- Background work is not performed inside the HTTP request when asynchronous behavior is intended.
- Jobs survive normal worker restarts according to configured Redis persistence/availability.
- Duplicate job processing does not duplicate business side effects.

### Phase 3 — RabbitMQ and Kafka

**Deliverables**

- Transactional outbox.
- Outbox relay with per-destination publication tracking.
- RabbitMQ topology and operational consumers.
- Kafka topics, producers, and consumer groups.
- Versioned event contracts.
- Retries, dead-letter paths, and idempotent consumers.
- Queue/consumer health metrics.

**Exit criteria**

- Ticket event is committed with the ticket.
- Broker outage does not silently lose the committed event.
- Relay recovers and publishes after dependency recovery.
- Duplicate event delivery is safe.
- A Kafka consumer can replay retained events into a disposable/read model without corrupting canonical business records.

### Phase 4 — Customer simulator

**Deliverables**

- Simulator process and scenario engine.
- Persona model.
- Configured traffic profiles.
- Simulation API and Super Admin controls.
- Run lifecycle, cancellation, and hard limits.
- Simulation result summaries.

**Exit criteria**

- A bounded test run can generate a realistic ticket workflow.
- Start/stop works reliably.
- Run metrics and requests are correlated.
- The simulator cannot target external URLs or exceed server-side limits.

### Phase 5 — Observability and live request flow

**Deliverables**

- OpenTelemetry across API and workers.
- Context propagation through HTTP, jobs, RabbitMQ, and Kafka.
- Prometheus metrics.
- Grafana dashboards.
- Loki structured logs.
- Tempo traces.
- Live Traffic UI with real trace/request detail.

**Exit criteria**

- A simulated ticket can be traced from simulator through asynchronous processing.
- API and worker metrics update from actual instrumentation.
- Dashboard does not fabricate traffic or show synthetic animations as real telemetry.
- High-cardinality data is not used as Prometheus labels.

### Phase 6 — Fault injection and resilience

**Deliverables**

- Experiment catalog and environment gate.
- Safe pause/degradation controls for selected workers/dependencies.
- Automatic expiry and emergency kill switch.
- Audit and result records.
- Recovery verification.

**Exit criteria**

- Experiments are impossible in production by default.
- Unauthorized users cannot initiate experiments.
- A worker pause creates measurable backlog and recovery drains it safely.
- Retry and idempotency behavior is tested.

### Phase 7 — CI/CD and OCI deployment

**Deliverables**

- Branch protection and required checks.
- GitHub Actions CI.
- Docker image builds and scans.
- OCIR image push.
- Staging deployment from `development`.
- Production release from `master`.
- Environment/secrets separation.
- Health checks, smoke tests, deployment records, and rollback.

**Exit criteria**

- A feature merged to development reaches staging after checks pass.
- An approved release merged to master reaches production through the release workflow.
- Deployment uses a pinned image tag/digest.
- Failed health check does not produce a false success status.
- Rollback is practiced in staging.

### Phase 8 — Advanced operations

**Possible deliverables**

- Terraform for OCI infrastructure.
- Backup/restore automation and restore drills.
- Worker autoscaling experiments.
- Read replicas or database performance exercises.
- Blue-green/rolling deployment experiments.
- Kubernetes migration as a separate learning project.
- Advanced Kafka Streams processing.
- Advanced analytics/read models and CQRS exercises.

**Exit criteria**

- Every advanced addition has a documented problem it solves and a tested operational procedure.

---

## 20. Operational runbooks and expected documentation

Maintain these documents as the project grows:

```text
docs/
├── architecture/
│   ├── overview.md
│   ├── hld.md
│   ├── module-boundaries.md
│   ├── database-erd.md
│   ├── event-flow.md
│   └── deployment-architecture.md
├── decisions/
│   ├── ADR-001-modular-monolith.md
│   ├── ADR-002-postgresql-primary-database.md
│   ├── ADR-003-redis-bullmq-rabbitmq-kafka.md
│   └── ...
├── api/
│   └── api-conventions.md
├── messaging/
│   ├── event-catalog.md
│   ├── rabbitmq-topology.md
│   └── kafka-topics.md
├── operations/
│   ├── local-development.md
│   ├── staging-deployment.md
│   ├── production-deployment.md
│   ├── rollback.md
│   ├── backup-restore.md
│   ├── incident-response.md
│   └── fault-experiments.md
└── testing/
    ├── test-strategy.md
    └── load-testing.md
```

Create documents when their content becomes actionable. Avoid leaving empty files as placeholders.

### 20.1 Architecture Decision Records (ADRs)

Use ADRs for consequential decisions. Each ADR should include:

- Title and status.
- Context/problem.
- Decision.
- Alternatives considered.
- Consequences/trade-offs.
- Date and related implementation.

### 20.2 Runbook expectations

For each deployable process or critical dependency, document:

- How to start/stop it safely.
- Health/readiness check.
- Logs and metrics to inspect.
- Common failure modes.
- Recovery steps.
- Data-loss or duplicate-processing risks.
- How to verify recovery.

---

## 21. Definition of done

A feature is not complete merely because code was generated.

A feature is done when:

- The requested behavior exists and is connected to the real application flow.
- Authorization and tenant isolation are enforced server-side.
- Inputs are validated and errors are handled consistently.
- Relevant unit/integration/E2E tests are added or updated.
- Tests, lint, type-check, and build have been run where applicable.
- Logs and telemetry are useful without exposing secrets/PII.
- Failure and retry behavior is considered for asynchronous work.
- Documentation and `.env.example` are updated where needed.
- No secrets or generated artifacts are accidentally committed.
- The agent reports exactly what was tested and what was not tested.

For infrastructure/deployment work, also require:

- Environment isolation.
- Health checks/readiness checks.
- Persistent storage and backup considerations.
- Resource usage review.
- Rollback/recovery path.
- No public exposure of internal brokers/databases.

---

## 22. Initial implementation priorities

When starting from an empty repository, do not try to create the entire target architecture in one operation.

Recommended first implementation sequence:

1. Inspect the workspace and confirm whether a Git repository already exists.
2. Create or validate the monorepo skeleton and package manager.
3. Bootstrap a small Express + TypeScript API and React + TypeScript web app.
4. Add PostgreSQL and Prisma with the first migration.
5. Add health/readiness endpoints and environment validation.
6. Add user, tenant, membership, role, and permission models.
7. Implement secure login/refresh/logout and RBAC middleware.
8. Implement the first tenant-scoped customer and ticket workflows.
9. Add meaningful tests before adding more infrastructure.
10. Only then introduce Redis and BullMQ, followed by RabbitMQ, Kafka, simulator, observability, fault experiments, and deployment.

The first user-visible milestone should be a working multi-tenant customer/ticket application, not a blank dashboard full of mocked metrics.

---

## 23. Important project constraints and preferences

- Project name: **OpsPulse** (working name; user may rename it).
- Primary language: TypeScript across frontend, API, workers, and simulator where practical.
- Backend: Node.js + Express.
- Database: PostgreSQL as the primary source of truth.
- ORM: Prisma initially, with raw SQL for justified learning/performance cases.
- Cache/job state: Redis.
- Job processing: BullMQ.
- Messaging: RabbitMQ.
- Streaming: Kafka.
- Containerization: Docker and Docker Compose.
- Cloud: Oracle Cloud Infrastructure.
- CI/CD: GitHub Actions.
- Branches: `development` and `master` are the primary long-lived branches.
- Deployment target: OCI compute instance(s) and OCIR, subject to checking actual current resource state and capacity.
- Architecture: modular monolith + independently runnable workers/consumers first; extract microservices only when justified.
- Simulation: synthetic customers and API traffic, with strict limits and environment allowlists.
- Monitoring: actual telemetry, not fabricated UI values.
- Learning objective: understand not only how to integrate each technology, but why it is used, how it fails, and how the system recovers.
- Cost awareness: keep the local/cloud stack resource-conscious; do not deploy every heavy component to a small VM without measuring requirements.

---

## 24. Glossary

| Term | Meaning in this project |
|---|---|
| Tenant | A business/workspace using OpsPulse |
| Platform Super Admin | Operator with platform-wide privileges |
| RBAC | Role-based access control |
| BullMQ | Redis-backed job queue for delayed/retriable background work |
| RabbitMQ | Message broker for operational routing between processes |
| Kafka | Event-streaming platform for durable event history and independent consumers |
| Outbox | Database table storing events in the same transaction as business changes |
| Inbox/idempotency store | Durable record preventing duplicate side effects from repeated messages |
| Event | A fact that has happened, e.g. `ticket.created` |
| Command | An instruction to perform work, e.g. `notification.send` |
| Consumer lag | Difference between latest available Kafka records and consumer progress |
| DLQ | Dead-letter queue/path for messages that cannot be processed normally |
| Trace | End-to-end causal view of work across processes |
| Span | One timed operation within a trace |
| Correlation ID | Application-level identifier linking related activity |
| Simulation run | One bounded synthetic workload execution |
| Fault experiment | One approved, time-limited non-production failure test |
| Staging | Pre-production integration environment |
| Production | Stable release environment; fault injection and high-load simulation disabled |
| OCIR | Oracle Cloud Infrastructure Container Registry |

---

## 25. Agent task checklist

Before implementing a task, ask internally:

- [ ] Have I read the relevant parts of `agent.md` and inspected the actual code?
- [ ] Which product/domain requirement does this implement?
- [ ] Which process owns this behavior?
- [ ] Is this synchronous, a background job, a broker message, or a stream event—and why?
- [ ] What is the source of truth?
- [ ] What authorization and tenant checks are required?
- [ ] What happens on timeout, duplicate delivery, retry, and dependency outage?
- [ ] What telemetry will make the behavior observable?
- [ ] What tests prove both success and failure behavior?
- [ ] Does the change increase infrastructure cost or operational complexity?
- [ ] Have I kept the implementation within the current phase?

Before reporting completion:

- [ ] Run relevant formatting/lint/type-check/tests/build.
- [ ] Inspect the final diff for unrelated changes and secrets.
- [ ] Update documentation and environment examples if needed.
- [ ] State which commands actually ran and their outcomes.
- [ ] Clearly identify anything not verified locally or in the target environment.

---

## 26. Change log

Record material, user-approved changes here. Keep entries concise.

| Date | Change | Reason / impact |
|---|---|---|
| 2026-11-30 | Initial OpsPulse project brief created | Establishes product scope, architecture, learning goals, simulator, safety boundaries, and CI/CD direction |

---

**End of project context.** The next concrete task should normally be to inspect the repository and complete **Phase 0 — Architecture and Project Foundation**, not to implement all phases at once.
