import { Router, type Router as ExpressRouter } from 'express';
import swaggerUi from 'swagger-ui-express';

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'OpsPulse API',
    version: '0.1.0',
    description:
      'Multi-tenant Customer Operations SaaS & Distributed Systems Platform API (Milestone 1).',
  },
  servers: [
    { url: '/api/v1', description: 'API v1' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Authenticate user and issue access token + HttpOnly refresh cookie',
        security: [],
        responses: { '200': { description: 'Authenticated' }, '401': { description: 'Invalid credentials' } },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate HttpOnly refresh token cookie and issue a fresh access token',
        security: [],
        responses: { '200': { description: 'Refreshed' }, '401': { description: 'Invalid or reused token' } },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke refresh token and clear session cookie',
        security: [],
        responses: { '200': { description: 'Logged out' } },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Get authenticated principal, active tenant, roles, and permissions',
        responses: { '200': { description: 'Current user summary' } },
      },
    },
    '/tenants': {
      get: { tags: ['Tenants'], summary: 'List accessible tenants', responses: { '200': { description: 'Tenant list' } } },
    },
    '/tenants/{tenantId}': {
      get: { tags: ['Tenants'], summary: 'Get tenant details by ID', responses: { '200': { description: 'Tenant' } } },
    },
    '/users/me': {
      get: { tags: ['Users'], summary: 'Current user profile', responses: { '200': { description: 'User profile' } } },
    },
    '/users': {
      get: { tags: ['Users'], summary: 'List users in the current tenant', responses: { '200': { description: 'User list' } } },
    },
    '/teams': {
      get: { tags: ['Teams'], summary: 'List support teams and members in the current tenant', responses: { '200': { description: 'Teams list' } } },
    },
    '/customers': {
      get: { tags: ['Customers'], summary: 'List tenant-scoped customers with search, filters, and pagination', responses: { '200': { description: 'Customers list' } } },
      post: { tags: ['Customers'], summary: 'Create a customer in the current tenant', responses: { '201': { description: 'Customer created' } } },
    },
    '/customers/{id}': {
      get: { tags: ['Customers'], summary: 'Get customer details and activity', responses: { '200': { description: 'Customer detail' } } },
      patch: { tags: ['Customers'], summary: 'Update a customer in the current tenant', responses: { '200': { description: 'Customer updated' } } },
      delete: { tags: ['Customers'], summary: 'Archive a customer in the current tenant', responses: { '200': { description: 'Customer archived' } } },
    },
    '/customers/{id}/activity': {
      get: { tags: ['Customers'], summary: 'Get customer activity timeline', responses: { '200': { description: 'Customer activity timeline' } } },
    },
    '/tickets': {
      get: { tags: ['Tickets'], summary: 'List tenant-scoped tickets', responses: { '200': { description: 'Tickets list' } } },
      post: { tags: ['Tickets'], summary: 'Create a ticket transactionally (supports Idempotency-Key)', responses: { '201': { description: 'Ticket created' } } },
    },
    '/tickets/{id}': {
      get: { tags: ['Tickets'], summary: 'Get ticket detail with comments and event timeline', responses: { '200': { description: 'Ticket detail' } } },
      patch: { tags: ['Tickets'], summary: 'Update ticket fields or validate status transition', responses: { '200': { description: 'Ticket updated' } } },
    },
    '/tickets/{id}/comments': {
      post: { tags: ['Tickets'], summary: 'Add public reply or internal note to a ticket', responses: { '201': { description: 'Comment added' } } },
    },
    '/tickets/{id}/assign': {
      post: { tags: ['Tickets'], summary: 'Assign ticket to a team or agent within the same tenant', responses: { '200': { description: 'Ticket assigned' } } },
    },
    '/tickets/{id}/resolve': {
      post: { tags: ['Tickets'], summary: 'Resolve a ticket', responses: { '200': { description: 'Ticket resolved' } } },
    },
    '/notifications': {
      get: { tags: ['Notifications'], summary: 'List current user in-app notifications', responses: { '200': { description: 'Notifications list' } } },
    },
    '/notifications/{id}/read': {
      post: { tags: ['Notifications'], summary: 'Mark a notification as read', responses: { '200': { description: 'Notification updated' } } },
    },
    '/analytics/dashboard': {
      get: { tags: ['Analytics'], summary: 'Get real database-backed tenant dashboard KPIs and team workload', responses: { '200': { description: 'Dashboard summary' } } },
    },
    '/platform/overview': {
      get: { tags: ['Platform Admin'], summary: 'Platform-wide KPIs and distributions (Super Admin only)', responses: { '200': { description: 'Platform overview' } } },
    },
    '/platform/infrastructure': {
      get: { tags: ['Platform Admin'], summary: 'Live dependency health (PostgreSQL, Redis, RabbitMQ, Kafka, workers, simulator)', responses: { '200': { description: 'Infrastructure status' } } },
    },
    '/platform/queues': {
      get: { tags: ['Platform Admin'], summary: 'Live BullMQ, RabbitMQ, Kafka, and Outbox inspection', responses: { '200': { description: 'Queue explorer' } } },
    },
    '/platform/queues/kafka/replay': {
      post: { tags: ['Platform Admin'], summary: 'Audited replay of retained Kafka domain events into disposable analytics projection', responses: { '200': { description: 'Replay complete' } } },
    },
    '/platform/tenants': {
      get: { tags: ['Platform Admin'], summary: 'List all platform tenants', responses: { '200': { description: 'Tenants' } } },
    },
    '/platform/users': {
      get: { tags: ['Platform Admin'], summary: 'List all platform users', responses: { '200': { description: 'Users' } } },
    },
    '/platform/audit-logs': {
      get: { tags: ['Platform Admin'], summary: 'List platform and tenant audit logs', responses: { '200': { description: 'Audit logs' } } },
    },
    '/platform/simulations/config': {
      get: { tags: ['Simulation Lab'], summary: 'Get validated simulator safety limits, kill switch status, and catalogs', responses: { '200': { description: 'Simulation configuration' } } },
    },
    '/platform/simulations': {
      get: { tags: ['Simulation Lab'], summary: 'List live & historical simulation runs, fault experiments, and limits', responses: { '200': { description: 'Simulations' } } },
      post: { tags: ['Simulation Lab'], summary: 'Validate safety caps and queue a new synthetic traffic simulation run', responses: { '201': { description: 'Simulation queued' }, '403': { description: 'Disabled or kill switch active' } } },
    },
    '/platform/simulations/{id}': {
      get: { tags: ['Simulation Lab'], summary: 'Get simulation run metrics and sampled request traces', responses: { '200': { description: 'Simulation detail' }, '404': { description: 'Run not found' } } },
    },
    '/platform/simulations/{id}/stop': {
      post: { tags: ['Simulation Lab'], summary: 'Gracefully stop or cancel a queued/running simulation', responses: { '200': { description: 'Stop requested' } } },
    },
    '/platform/simulations/kill-switch': {
      post: { tags: ['Simulation Lab'], summary: 'Activate or clear the emergency global simulation kill switch', responses: { '200': { description: 'Kill switch updated' } } },
    },
    '/platform/telemetry/traces': {
      get: { tags: ['Observability'], summary: 'List correlated live request and worker trace stages', responses: { '200': { description: 'Trace summaries' } } },
    },
    '/platform/telemetry/stream': {
      get: { tags: ['Observability'], summary: 'Server-Sent Events (SSE) stream of live traces, KPIs, and worker events', responses: { '200': { description: 'SSE stream' } } },
    },
    '/platform/analytics': {
      get: { tags: ['Observability'], summary: 'Measured Prometheus API KPIs, Node runtime, cache, queues, and SLA/business analytics', responses: { '200': { description: 'System & business analytics' } } },
    },
    '/platform/fault-experiments/catalog': {
      get: { tags: ['Fault Injection Lab'], summary: 'List allowlisted fault experiments, environment gate config, active faults, and history', responses: { '200': { description: 'Fault catalog & state' } } },
    },
    '/platform/fault-experiments/runs': {
      get: { tags: ['Fault Injection Lab'], summary: 'List fault experiment runs and active fault runtime state', responses: { '200': { description: 'Fault runs' } } },
    },
    '/platform/fault-experiments/runs/{runId}': {
      get: { tags: ['Fault Injection Lab'], summary: 'Get fault experiment run details, baseline/post metrics, and audit trail', responses: { '200': { description: 'Fault run detail' }, '404': { description: 'Run not found' } } },
    },
    '/platform/fault-experiments/runs/{runId}/verify': {
      post: { tags: ['Fault Injection Lab'], summary: 'Verify post-experiment queue drain and service recovery', responses: { '200': { description: 'Recovery verified' } } },
    },
    '/platform/fault-experiments/{experimentId}/start': {
      post: { tags: ['Fault Injection Lab'], summary: 'Start an allowlisted non-production fault experiment with bounded auto-expiry', responses: { '201': { description: 'Experiment started' }, '403': { description: 'Disabled in production or kill switch active' } } },
    },
    '/platform/fault-experiments/{runId}/stop': {
      post: { tags: ['Fault Injection Lab'], summary: 'Stop an active fault experiment and run post-experiment recovery check', responses: { '200': { description: 'Experiment stopped' } } },
    },
    '/platform/fault-experiments/kill-switch': {
      post: { tags: ['Fault Injection Lab'], summary: 'Activate or clear the emergency global fault injection kill switch', responses: { '200': { description: 'Fault kill switch updated' } } },
    },
    '/platform/deployments': {
      get: { tags: ['Deployments'], summary: 'Get active deployment metadata, security posture, and release/rollback history', responses: { '200': { description: 'Deployment status and history' } } },
      post: { tags: ['Deployments'], summary: 'Record a verified immutable deployment or rollback event', responses: { '201': { description: 'Deployment record created' } } },
    },
    '/platform/visualizer/state': {
      get: { tags: ['Infrastructure Visualizer'], summary: 'Get live Redis, RabbitMQ, Kafka, and BullMQ topology snapshot and recent visualizer events', responses: { '200': { description: 'Visualizer topology and events' } } },
    },
    '/platform/visualizer/stream': {
      get: { tags: ['Infrastructure Visualizer'], summary: 'Super Admin SSE stream of normalized live infrastructure flow events and topology snapshots', responses: { '200': { description: 'SSE event stream' } } },
    },
    '/platform/visualizer/probe': {
      post: { tags: ['Infrastructure Visualizer'], summary: 'Run safe non-production infrastructure operations (Redis lookup/DEL/ops, RabbitMQ unmatched route) to inspect live flows', responses: { '200': { description: 'Probe executed' }, '403': { description: 'Blocked in production' } } },
    },
  },
};

export const docsRouter: ExpressRouter = Router();

docsRouter.get('/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});

docsRouter.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
