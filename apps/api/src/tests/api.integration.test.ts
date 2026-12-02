import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { disconnectDatabase, prisma } from '../infrastructure/database/prisma.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'OpsPulse!Dev2026';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

describe('OpsPulse API Integration, RBAC, Tenant Isolation & E2E Journey', () => {
  const app = createApp();
  let acmeTenantId = '';
  let northstarTenantId = '';
  let northstarCustomerId = '';
  let northstarTicketId = '';
  let northstarAgentId = '';
  let acmeAgent1Id = '';

  beforeAll(async () => {
    execSync('./node_modules/.bin/tsx prisma/seed.ts', {
      cwd: repoRoot,
      stdio: 'pipe',
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL,
      },
    });

    const acme = await prisma.tenant.findUniqueOrThrow({ where: { slug: 'acme' } });
    const northstar = await prisma.tenant.findUniqueOrThrow({ where: { slug: 'northstar' } });
    acmeTenantId = acme.id;
    northstarTenantId = northstar.id;

    const nsCustomer = await prisma.customer.findFirstOrThrow({
      where: { tenantId: northstarTenantId },
    });
    northstarCustomerId = nsCustomer.id;

    const nsTicket = await prisma.ticket.findFirstOrThrow({
      where: { tenantId: northstarTenantId },
    });
    northstarTicketId = nsTicket.id;

    const nsAgent = await prisma.user.findUniqueOrThrow({
      where: { email: 'agent1@northstar.opspulse.local' },
    });
    northstarAgentId = nsAgent.id;

    const acmeAgent = await prisma.user.findUniqueOrThrow({
      where: { email: 'agent1@acme.opspulse.local' },
    });
    acmeAgent1Id = acmeAgent.id;
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  async function loginAs(email: string, password = DEMO_PASSWORD) {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password });
    return res;
  }

  describe('Health Endpoints', () => {
    it('returns healthy status from /health, /health/live, and /health/ready', async () => {
      const [h, live, ready] = await Promise.all([
        request(app).get('/health'),
        request(app).get('/health/live'),
        request(app).get('/health/ready'),
      ]);

      expect(h.status).toBe(200);
      expect(h.body.status).toBe('healthy');
      expect(h.body.dependencies.postgres.status).toBe('up');
      expect(live.status).toBe(200);
      expect(ready.status).toBe(200);
      expect(ready.body.checks.database).toBe('ok');
    });
  });

  describe('Authentication & Refresh Token Rotation', () => {
    it('rejects invalid credentials without leaking internals', async () => {
      const res = await loginAs('admin@acme.opspulse.local', 'WrongPassword123!');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(res.body.error.stack).toBeUndefined();
    });

    it('logs in, rotates refresh token, detects token reuse, and revokes on logout', async () => {
      const loginRes = await loginAs('admin@acme.opspulse.local');
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.accessToken).toBeTypeOf('string');
      expect(loginRes.body.data.user.passwordHash).toBeUndefined();

      const cookies = loginRes.headers['set-cookie'];
      expect(cookies).toBeDefined();
      const firstCookie = Array.isArray(cookies) ? cookies[0]! : String(cookies);
      expect(firstCookie).toContain('HttpOnly');

      // Rotate refresh token once
      const refreshRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', firstCookie);
      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.data.accessToken).toBeTypeOf('string');

      const rotatedCookies = refreshRes.headers['set-cookie'];
      const secondCookie = Array.isArray(rotatedCookies)
        ? rotatedCookies[0]!
        : String(rotatedCookies);

      // Replaying already-rotated firstCookie triggers reuse detection and revokes family
      const reuseRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', firstCookie);
      expect(reuseRes.status).toBe(401);
      expect(reuseRes.body.error.code).toBe('REFRESH_TOKEN_REUSED');

      // Now secondCookie in the same family must also be revoked
      const postReuseRes = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', secondCookie);
      expect(postReuseRes.status).toBe(401);

      // Fresh login + logout revokes token
      const freshLogin = await loginAs('owner@acme.opspulse.local');
      const freshCookie = (freshLogin.headers['set-cookie'] as string[])[0]!;
      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Cookie', freshCookie);
      expect(logoutRes.status).toBe(200);

      const afterLogoutRefresh = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', freshCookie);
      expect(afterLogoutRefresh.status).toBe(401);
    });

    it('rejects disabled user login', async () => {
      const disabledEmail = `disabled-${randomUUID().slice(0, 8)}@acme.opspulse.local`;
      const adminLogin = await loginAs('admin@acme.opspulse.local');
      expect(adminLogin.status).toBe(200);

      const sampleUser = await prisma.user.findUniqueOrThrow({
        where: { email: 'agent4@brightpath.opspulse.local' },
      });

      const tempUser = await prisma.user.create({
        data: {
          email: disabledEmail,
          passwordHash: sampleUser.passwordHash,
          firstName: 'Disabled',
          lastName: 'User',
          status: 'DISABLED',
        },
      });

      try {
        const res = await loginAs(disabledEmail);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
      } finally {
        await prisma.user.delete({ where: { id: tempUser.id } });
      }
    });
  });

  describe('RBAC & Platform Scope Boundaries', () => {
    it('blocks unauthenticated access', async () => {
      const res = await request(app).get('/api/v1/customers');
      expect(res.status).toBe(401);
    });

    it('prevents tenant owner/admin from accessing platform admin APIs', async () => {
      const ownerLogin = await loginAs('owner@acme.opspulse.local');
      const token = ownerLogin.body.data.accessToken as string;

      const overviewRes = await request(app)
        .get('/api/v1/platform/overview')
        .set('Authorization', `Bearer ${token}`);
      expect(overviewRes.status).toBe(403);

      const tenantsRes = await request(app)
        .get('/api/v1/platform/tenants')
        .set('Authorization', `Bearer ${token}`);
      expect(tenantsRes.status).toBe(403);
    });

    it('allows Platform Super Admin to inspect platform overview, tenants, users, audits, and simulations', async () => {
      const saLogin = await loginAs('platform.admin@opspulse.local');
      expect(saLogin.status).toBe(200);
      expect(saLogin.body.data.user.scope).toBe('PLATFORM');
      const token = saLogin.body.data.accessToken as string;

      const [ov, tn, us, au, sim] = await Promise.all([
        request(app).get('/api/v1/platform/overview').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/platform/tenants').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/platform/users').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/platform/audit-logs').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/platform/simulations').set('Authorization', `Bearer ${token}`),
      ]);

      expect(ov.status).toBe(200);
      expect(ov.body.data.kpis.totalTenants).toBeGreaterThanOrEqual(3);
      expect(tn.status).toBe(200);
      expect(us.status).toBe(200);
      expect(au.status).toBe(200);
      expect(sim.status).toBe(200);
      expect(sim.body.data.runs.length).toBeGreaterThanOrEqual(3);
    });

    it('enforces agent and customer role restrictions', async () => {
      const agentLogin = await loginAs('agent2@acme.opspulse.local');
      const agentToken = agentLogin.body.data.accessToken as string;

      // Agent lacks customers.archive and tickets.assign
      const acmeCustomer = await prisma.customer.findFirstOrThrow({
        where: { tenantId: acmeTenantId },
      });
      const archiveAttempt = await request(app)
        .delete(`/api/v1/customers/${acmeCustomer.id}`)
        .set('Authorization', `Bearer ${agentToken}`);
      expect(archiveAttempt.status).toBe(403);

      // Customer portal user isolation
      const custLogin = await loginAs('customer1@acme.opspulse.local');
      expect(custLogin.status).toBe(200);
      const custToken = custLogin.body.data.accessToken as string;
      const ownCustomerId = custLogin.body.data.user.activeTenant.customerProfileId as string;

      // Customer cannot access another customer in the same tenant
      const otherCustomer = await prisma.customer.findFirstOrThrow({
        where: { tenantId: acmeTenantId, id: { not: ownCustomerId } },
      });
      const otherCustRes = await request(app)
        .get(`/api/v1/customers/${otherCustomer.id}`)
        .set('Authorization', `Bearer ${custToken}`);
      expect(otherCustRes.status).toBe(403);

      // Customer viewing own ticket does NOT see internal notes
      const ownTickets = await request(app)
        .get('/api/v1/tickets')
        .set('Authorization', `Bearer ${custToken}`);
      expect(ownTickets.status).toBe(200);
      const firstOwnTicketId = ownTickets.body.data[0].id as string;

      const ticketDetail = await request(app)
        .get(`/api/v1/tickets/${firstOwnTicketId}`)
        .set('Authorization', `Bearer ${custToken}`);
      expect(ticketDetail.status).toBe(200);
      const internalNotes = (
        ticketDetail.body.data.comments as Array<{ isInternal: boolean }>
      ).filter((c) => c.isInternal);
      expect(internalNotes.length).toBe(0);

      // Customer cannot post internal note or resolve ticket
      const internalCommentAttempt = await request(app)
        .post(`/api/v1/tickets/${firstOwnTicketId}/comments`)
        .set('Authorization', `Bearer ${custToken}`)
        .send({ body: 'Attempting internal note', isInternal: true });
      expect(internalCommentAttempt.status).toBe(403);

      const resolveAttempt = await request(app)
        .post(`/api/v1/tickets/${firstOwnTicketId}/resolve`)
        .set('Authorization', `Bearer ${custToken}`)
        .send({});
      expect(resolveAttempt.status).toBe(403);
    });
  });

  describe('Cross-Tenant Isolation (Negative Tests)', () => {
    it('prevents Tenant A (Acme) from reading, modifying, or referencing Tenant B (Northstar) records', async () => {
      const acmeLogin = await loginAs('admin@acme.opspulse.local');
      const acmeToken = acmeLogin.body.data.accessToken as string;

      // 1. Listing customers must return only Acme customers
      const listRes = await request(app)
        .get('/api/v1/customers?pageSize=100')
        .set('Authorization', `Bearer ${acmeToken}`)
        .set('X-Tenant-Id', northstarTenantId); // forged header must be ignored
      expect(listRes.status).toBe(200);
      const tenantIds = new Set(
        (listRes.body.data as Array<{ tenantId: string }>).map((c) => c.tenantId),
      );
      expect(tenantIds.size).toBe(1);
      expect(tenantIds.has(acmeTenantId)).toBe(true);
      expect(tenantIds.has(northstarTenantId)).toBe(false);

      // 2. Reading Northstar customer by ID must fail (404)
      const getNsCust = await request(app)
        .get(`/api/v1/customers/${northstarCustomerId}`)
        .set('Authorization', `Bearer ${acmeToken}`);
      expect(getNsCust.status).toBe(404);

      // 3. Updating or archiving Northstar customer must fail (404)
      const patchNsCust = await request(app)
        .patch(`/api/v1/customers/${northstarCustomerId}`)
        .set('Authorization', `Bearer ${acmeToken}`)
        .send({ company: 'Tampered Corp' });
      expect(patchNsCust.status).toBe(404);

      const delNsCust = await request(app)
        .delete(`/api/v1/customers/${northstarCustomerId}`)
        .set('Authorization', `Bearer ${acmeToken}`);
      expect(delNsCust.status).toBe(404);

      // 4. Reading Northstar ticket by ID must fail (404)
      const getNsTicket = await request(app)
        .get(`/api/v1/tickets/${northstarTicketId}`)
        .set('Authorization', `Bearer ${acmeToken}`);
      expect(getNsTicket.status).toBe(404);

      // 5. Creating an Acme ticket attached to Northstar customer must fail
      const crossTicketCreate = await request(app)
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${acmeToken}`)
        .send({
          customerId: northstarCustomerId,
          subject: 'Cross-tenant attachment attempt',
          description: 'Should be rejected because customer belongs to Northstar',
          priority: 'HIGH',
        });
      expect(crossTicketCreate.status).toBe(404);

      // 6. Assigning an Acme ticket to a Northstar agent must fail
      const acmeTicket = await prisma.ticket.findFirstOrThrow({
        where: { tenantId: acmeTenantId },
      });
      const crossAssign = await request(app)
        .post(`/api/v1/tickets/${acmeTicket.id}/assign`)
        .set('Authorization', `Bearer ${acmeToken}`)
        .send({ assigneeUserId: northstarAgentId });
      expect(crossAssign.status).toBe(400);

      // 7. Fetching Northstar tenant record by ID must be forbidden
      const crossTenantFetch = await request(app)
        .get(`/api/v1/tenants/${northstarTenantId}`)
        .set('Authorization', `Bearer ${acmeToken}`);
      expect(crossTenantFetch.status).toBe(403);

      // 8. Database-level composite FK prevents cross-tenant ticket->customer reference
      await expect(
        prisma.ticket.create({
          data: {
            tenantId: acmeTenantId,
            ticketNumber: `ACM-CROSS-${randomUUID().slice(0, 6)}`,
            customerId: northstarCustomerId,
            subject: 'DB constraint guard test',
            description: 'Must be rejected by PostgreSQL composite foreign key',
          },
        }),
      ).rejects.toThrow();
    });
  });

  describe('End-to-End SaaS Journey', () => {
    it('executes full Tenant Admin -> Customer -> Ticket -> Assign -> Agent Comment & Resolve flow', async () => {
      // 1. Login as Tenant Admin
      const adminLogin = await loginAs('admin@acme.opspulse.local');
      expect(adminLogin.status).toBe(200);
      const adminToken = adminLogin.body.data.accessToken as string;

      // 2. Open Tenant Dashboard & View Customers
      const dashRes = await request(app)
        .get('/api/v1/analytics/dashboard')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(dashRes.status).toBe(200);
      expect(dashRes.body.data.kpis.totalCustomers).toBeGreaterThan(0);

      // 3. Create a Customer
      const uniqueEmail = `e2e.${randomUUID().slice(0, 8)}@acme-test.example`;
      const createCustRes = await request(app)
        .post('/api/v1/customers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'E2E',
          lastName: 'Customer',
          email: uniqueEmail,
          company: 'Integration Test Labs',
          status: 'VIP',
          source: 'WEB_SIGNUP',
        });
      expect(createCustRes.status).toBe(201);
      const createdCustomerId = createCustRes.body.data.id as string;

      // 4. Create a Ticket with Idempotency-Key
      const idempotencyKey = `e2e-ticket-${randomUUID()}`;
      const createTicketPayload = {
        customerId: createdCustomerId,
        subject: 'E2E verification webhook timeout',
        description: 'Automated end-to-end test verifying ticket lifecycle persistence.',
        priority: 'HIGH',
        category: 'Integrations',
      };

      const createTicketRes = await request(app)
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send(createTicketPayload);
      expect(createTicketRes.status).toBe(201);
      const ticketId = createTicketRes.body.data.id as string;

      // Duplicate retry with identical Idempotency-Key must replay without duplicate
      const replayRes = await request(app)
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send(createTicketPayload);
      expect(replayRes.status).toBe(200);
      expect(replayRes.body.data.id).toBe(ticketId);
      expect(replayRes.body.meta.idempotentReplay).toBe(true);

      // 5. Assign Ticket to Agent 1
      const assignRes = await request(app)
        .post(`/api/v1/tickets/${ticketId}/assign`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ assigneeUserId: acmeAgent1Id });
      expect(assignRes.status).toBe(200);
      expect(assignRes.body.data.assigneeUserId).toBe(acmeAgent1Id);

      // 6. Login as Agent 1
      const agentLogin = await loginAs('agent1@acme.opspulse.local');
      expect(agentLogin.status).toBe(200);
      const agentToken = agentLogin.body.data.accessToken as string;

      // 7. View Assigned Ticket
      const viewRes = await request(app)
        .get(`/api/v1/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${agentToken}`);
      expect(viewRes.status).toBe(200);
      expect(viewRes.body.data.assigneeUserId).toBe(acmeAgent1Id);

      // 8. Add Comment
      const commentRes = await request(app)
        .post(`/api/v1/tickets/${ticketId}/comments`)
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ body: 'Investigated logs and applied rate-limit configuration update.', isInternal: false });
      expect(commentRes.status).toBe(201);

      // 9. Resolve Ticket
      const resolveRes = await request(app)
        .post(`/api/v1/tickets/${ticketId}/resolve`)
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ resolutionNote: 'Confirmed webhook delivery restored.' });
      expect(resolveRes.status).toBe(200);
      expect(resolveRes.body.data.status).toBe('RESOLVED');
      expect(resolveRes.body.data.resolvedAt).toBeTruthy();

      // 10. Verify persisted PostgreSQL state (ticket, comments, events, outbox)
      const [dbTicket, dbComments, dbEvents, dbOutbox] = await Promise.all([
        prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
        prisma.ticketComment.count({ where: { ticketId } }),
        prisma.ticketEvent.findMany({ where: { ticketId } }),
        prisma.outboxEvent.findMany({ where: { aggregateId: ticketId } }),
      ]);

      expect(dbTicket.status).toBe('RESOLVED');
      expect(dbTicket.resolvedAt).not.toBeNull();
      expect(dbComments).toBe(2);
      expect(dbEvents.map((e) => e.eventType)).toContain('ticket.created');
      expect(dbEvents.map((e) => e.eventType)).toContain('ticket.assigned');
      expect(dbEvents.map((e) => e.eventType)).toContain('ticket.resolved');
      expect(dbOutbox.length).toBeGreaterThanOrEqual(3);
    });
  });
});
