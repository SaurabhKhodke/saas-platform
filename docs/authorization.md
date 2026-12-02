# OpsPulse — Authorization & Multi-Tenant Isolation

## Scope Separation

OpsPulse strictly separates **Platform** authorization (`PLATFORM`) from **Tenant** authorization (`TENANT`):

- **Platform Super Admin** (`PLATFORM_SUPER_ADMIN`): Assigned via `users.platform_role_id`. Has zero tenant memberships and is restricted to `/api/v1/platform/*` and `/api/v1/tenants` read routes.
- **Tenant Roles** (`TENANT_OWNER`, `TENANT_ADMIN`, `MANAGER`, `AGENT`, `CUSTOMER`): Assigned per workspace via `memberships` + `membership_roles` -> `role_permissions` -> `permissions`.

## Permission Matrix Summary

| Role | Scope | Key Capabilities |
|---|---|---|
| `PLATFORM_SUPER_ADMIN` | `PLATFORM` | `platform.overview.read`, `platform.tenants.*`, `platform.users.*`, `platform.simulations.*`, `platform.audit.read` |
| `TENANT_OWNER` | `TENANT` | Full tenant management, users, teams, customers (including archive), tickets, workflows, reports |
| `TENANT_ADMIN` | `TENANT` | Tenant users/roles, teams, customers (including archive), tickets (create/assign/update/resolve/internal notes), reports |
| `MANAGER` | `TENANT` | Teams, customer read/create/update, ticket assign/update/resolve/internal notes, reports |
| `AGENT` | `TENANT` | Teams read, customer read/create/update, ticket create/update/resolve/internal notes |
| `CUSTOMER` | `TENANT` | Self-scoped profile read (`customers.read`), self-scoped ticket create/read, public replies only |

## Tenant Isolation Safeguards

1. **Server-Resolved Tenant Context:** `req.auth.tenantId` is resolved strictly from verified JWT claims validated against active DB memberships. Forged `X-Tenant-Id` headers or body `tenantId` fields are ignored.
2. **Scoped Repositories:** Every CRM and support repository method requires `tenantId` and queries using `where: { tenantId, ... }` or composite unique keys (`tenantId_id`). Cross-tenant resource IDs return `404 Not Found`.
3. **Customer Self-Scoping:** Accounts holding only the `CUSTOMER` role are constrained to `auth.customerProfileId`, prevented from reading other customers (`403`), prevented from reading `isInternal: true` ticket comments, and forbidden from posting internal notes or resolving tickets (`403`).
4. **PostgreSQL Composite Foreign Keys:** `tickets`, `team_members`, `customer_tag_assignments`, and `customer_activities` enforce matching `tenant_id` in PostgreSQL constraints.
