# OpsPulse — API Overview (v1)

Interactive OpenAPI 3.0 documentation is served by the running API at:

- Swagger UI: `GET /api/v1/docs`
- OpenAPI JSON: `GET /api/v1/openapi.json`

## Standard Envelopes

**Success:**
```json
{
  "data": {},
  "meta": {
    "requestId": "uuid",
    "pagination": { "page": 1, "pageSize": 20, "total": 54, "totalPages": 3 }
  }
}
```

**Error:**
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request could not be validated.",
    "details": [],
    "requestId": "uuid"
  }
}
```

## Implemented Endpoints

### Health
- `GET /health` — Overall service + PostgreSQL latency check (`200` or `503`)
- `GET /health/live` — Process liveness (`200`)
- `GET /health/ready` — Database readiness check (`200` or `503`)

### Authentication (`/api/v1/auth`)
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout`
- `GET /api/v1/auth/me`

### Tenants, Users & Teams
- `GET /api/v1/tenants`
- `GET /api/v1/tenants/:tenantId`
- `GET /api/v1/users/me`
- `GET /api/v1/users`
- `GET /api/v1/teams`

### Customers (`/api/v1/customers`)
- `GET /api/v1/customers` (pagination, search, status/source/tag filters, allowlisted sorting)
- `POST /api/v1/customers`
- `GET /api/v1/customers/:id`
- `GET /api/v1/customers/:id/activity`
- `PATCH /api/v1/customers/:id`
- `DELETE /api/v1/customers/:id` (soft-archive)

### Tickets (`/api/v1/tickets`)
- `GET /api/v1/tickets` (pagination, search, status/priority/team/assignee/customer filters)
- `POST /api/v1/tickets` (transactional creation + SLA calculation + outbox row + optional `Idempotency-Key` header)
- `GET /api/v1/tickets/:id`
- `PATCH /api/v1/tickets/:id`
- `POST /api/v1/tickets/:id/comments`
- `POST /api/v1/tickets/:id/assign`
- `POST /api/v1/tickets/:id/resolve`

### Tenant Analytics (`/api/v1/analytics`)
- `GET /api/v1/analytics/dashboard`

### Platform Super Admin (`/api/v1/platform`)
- `GET /api/v1/platform/overview`
- `GET /api/v1/platform/tenants`
- `GET /api/v1/platform/users`
- `GET /api/v1/platform/audit-logs`
- `GET /api/v1/platform/simulations`
