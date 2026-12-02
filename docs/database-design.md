# OpsPulse — Database Design

The schema in [schema.prisma](file:///Users/saurabh/Desktop/opsflow-backend/prisma/schema.prisma) defines **32 PostgreSQL tables** grouped across 6 domains. See [database-erd.md](file:///Users/saurabh/Desktop/opsflow-backend/docs/database-erd.md) for the full Mermaid ER diagram.

## Core Design Standards

- **UUID Primary Keys:** Every table uses `@id @default(uuid()) @db.Uuid`.
- **UTC Timestamps:** Stored in `TIMESTAMPTZ(6)` (`TZ=UTC`, `PGTZ=UTC` in Docker).
- **Migrations Only:** Managed exclusively via `prisma migrate dev` and `prisma migrate deploy`. Initial migration: `20261130102604_init_opspulse_schema`.
- **Composite Tenant Foreign Keys:** Tenant-owned tables define `@@unique([tenantId, id])` or `@@unique([tenantId, userId])` and reference those composite keys from dependent tables (`tickets`, `ticket_comments`, `ticket_events`, `team_members`, `customer_tag_assignments`, `customer_activities`, `workflow_executions`). PostgreSQL rejects cross-tenant references at the database constraint layer.

## Table Groups

1. **Identity & Authentication (9 tables):** `users`, `tenants`, `memberships`, `roles`, `permissions`, `role_permissions`, `membership_roles`, `refresh_tokens`, `invitations`.
2. **CRM & Customer Management (4 tables):** `customers`, `customer_tags`, `customer_tag_assignments`, `customer_activities`.
3. **Teams & Support (6 tables):** `teams`, `team_members`, `sla_policies`, `tickets`, `ticket_comments`, `ticket_events`.
4. **Workflow Automation (3 tables):** `workflows`, `workflow_executions`, `workflow_execution_steps`.
5. **Notifications (2 tables):** `notifications`, `notification_attempts`.
6. **Platform & Distributed Systems Foundation (8 tables):** `outbox_events`, `inbox_processed_messages`, `idempotency_keys`, `audit_logs`, `platform_settings`, `simulation_runs`, `simulation_requests`, `fault_experiment_runs`.

## Outbox & Seed Safety

- Real ticket and customer mutations atomically write `outbox_events` (`status = PENDING`) within the same PostgreSQL transaction so future relay workers (Phase 3) can publish without dual-write race conditions.
- `prisma/seed.ts` intentionally **does not** seed pending `outbox_events` or active simulation runs.
