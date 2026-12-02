# OpsPulse — Domain Event Catalog (v1)

Versioned event contracts are defined in `@opspulse/event-contracts` ([index.ts](file:///Users/saurabh/Desktop/opsflow-backend/packages/event-contracts/src/index.ts)).

## Envelope Structure (Version 1)

```json
{
  "eventId": "uuid",
  "eventType": "ticket.created",
  "eventVersion": 1,
  "occurredAt": "2026-11-30T10:00:00.000Z",
  "tenantId": "uuid",
  "aggregateType": "ticket",
  "aggregateId": "uuid",
  "correlationId": "request-id",
  "causationId": null,
  "actor": {
    "type": "user",
    "id": "uuid"
  },
  "data": {}
}
```

## Events Emitted to Transactional Outbox (`outbox_events`)

In Milestone 1, domain mutations write these envelopes transactionally into `outbox_events` (`status = PENDING`). Relay workers publishing to RabbitMQ and Kafka will be implemented in Phase 3.

| Event Type | Aggregate | Emitted By |
|---|---|---|
| `customer.created` | `customer` | `POST /api/v1/customers` |
| `customer.updated` | `customer` | `PATCH /api/v1/customers/:id` |
| `customer.archived` | `customer` | `DELETE /api/v1/customers/:id` |
| `ticket.created` | `ticket` | `POST /api/v1/tickets` |
| `ticket.assigned` | `ticket` | `POST /api/v1/tickets/:id/assign` |
| `ticket.comment_added` | `ticket` | `POST /api/v1/tickets/:id/comments` |
| `ticket.resolved` | `ticket` | `POST /api/v1/tickets/:id/resolve` |
