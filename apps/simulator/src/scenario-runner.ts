import { randomBytes, randomUUID } from 'node:crypto';
import type { SimulationPersona, SimulationScenario } from '@opspulse/shared-types';
import { assertAllowedRequestUrl } from './safety.js';
import type { SimulatorSessionPool, SyntheticTenantContext } from './synthetic-tenants.js';

export interface ExecutedRequestTelemetry {
  simulationRunId: string;
  tenantId: string;
  requestId: string;
  correlationId: string;
  traceId: string;
  persona: SimulationPersona;
  scenarioStep: string;
  method: string;
  routeTemplate: string;
  statusCode: number;
  durationMs: number;
  outcome: 'SUCCESS' | 'ERROR' | 'CANCELLED';
  errorCategory?: string;
  occurredAt: Date;
}

interface HttpStepParams {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  routeTemplate: string;
  scenarioStep: string;
  actorEmail: string;
  tenantContext: SyntheticTenantContext;
  persona: SimulationPersona;
  simulationRunId: string;
  actorId: string;
  correlationId: string;
  traceId: string;
  targetBaseUrl: string;
  allowedHosts: readonly string[];
  sessionPool: SimulatorSessionPool;
  signal: AbortSignal;
  body?: Record<string, unknown>;
  idempotencyKey?: string;
  acquirePermit?: () => Promise<boolean>;
  onRecord: (telemetry: ExecutedRequestTelemetry) => void;
}

function createTraceparent(traceId: string): string {
  const spanId = randomBytes(8).toString('hex');
  return `00-${traceId}-${spanId}-01`;
}

function classifyHttpError(statusCode: number): string {
  if (statusCode === 401 || statusCode === 403) return 'AUTH_ERROR';
  if (statusCode === 404) return 'NOT_FOUND';
  if (statusCode === 429) return 'RATE_LIMITED';
  if (statusCode >= 500) return 'SERVER_ERROR';
  if (statusCode >= 400) return 'CLIENT_VALIDATION';
  return 'UNKNOWN';
}

async function performApiStep<T = Record<string, unknown>>(
  params: HttpStepParams,
): Promise<{ ok: boolean; status: number; data?: T }> {
  if (params.signal.aborted) {
    return { ok: false, status: 0 };
  }
  if (params.acquirePermit) {
    const allowed = await params.acquirePermit();
    if (!allowed || params.signal.aborted) {
      return { ok: false, status: 0 };
    }
  }

  const requestId = randomUUID();
  const startedAt = performance.now();
  let statusCode = 0;

  try {
    const token = await params.sessionPool.getAccessToken(
      params.actorEmail,
      params.signal,
      params.simulationRunId,
    );
    const fullUrl = assertAllowedRequestUrl(
      params.targetBaseUrl,
      params.path,
      params.allowedHosts,
    );

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'X-Request-Id': requestId,
      'X-Correlation-Id': params.correlationId,
      'X-Simulation-Run-Id': params.simulationRunId,
      'X-Simulation-Actor-Id': params.actorId,
      traceparent: createTraceparent(params.traceId),
    };
    if (params.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (params.idempotencyKey) {
      headers['Idempotency-Key'] = params.idempotencyKey;
    }

    const res = await fetch(fullUrl, {
      method: params.method,
      headers,
      body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
      signal: params.signal,
    });
    statusCode = res.status;
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    const json = (await res.json().catch(() => ({}))) as { data?: T };

    params.onRecord({
      simulationRunId: params.simulationRunId,
      tenantId: params.tenantContext.tenantId,
      requestId,
      correlationId: params.correlationId,
      traceId: params.traceId,
      persona: params.persona,
      scenarioStep: params.scenarioStep,
      method: params.method,
      routeTemplate: params.routeTemplate,
      statusCode,
      durationMs,
      outcome: res.ok ? 'SUCCESS' : 'ERROR',
      errorCategory: res.ok ? undefined : classifyHttpError(statusCode),
      occurredAt: new Date(),
    });

    return { ok: res.ok, status: statusCode, data: json.data };
  } catch (err) {
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    const isAbort =
      params.signal.aborted ||
      (err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted')));

    params.onRecord({
      simulationRunId: params.simulationRunId,
      tenantId: params.tenantContext.tenantId,
      requestId,
      correlationId: params.correlationId,
      traceId: params.traceId,
      persona: params.persona,
      scenarioStep: params.scenarioStep,
      method: params.method,
      routeTemplate: params.routeTemplate,
      statusCode,
      durationMs,
      outcome: isAbort ? 'CANCELLED' : 'ERROR',
      errorCategory: isAbort ? 'CANCELLED' : 'NETWORK_ERROR',
      occurredAt: new Date(),
    });
    return { ok: false, status: statusCode };
  }
}

export interface RunScenarioContext {
  simulationRunId: string;
  tenantContext: SyntheticTenantContext;
  persona: SimulationPersona;
  scenario: SimulationScenario;
  actorId: string;
  targetBaseUrl: string;
  allowedHosts: readonly string[];
  sessionPool: SimulatorSessionPool;
  signal: AbortSignal;
  acquirePermit?: () => Promise<boolean>;
  onRecord: (telemetry: ExecutedRequestTelemetry) => void;
}

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

export async function runCustomerJourney(ctx: RunScenarioContext): Promise<void> {
  const correlationId = `sim-${ctx.simulationRunId.slice(0, 8)}-${randomUUID().slice(0, 8)}`;
  const traceId = randomBytes(16).toString('hex');
  const customerId = pickRandom(ctx.tenantContext.customerIds);

  const baseStep = {
    tenantContext: ctx.tenantContext,
    persona: ctx.persona,
    simulationRunId: ctx.simulationRunId,
    actorId: ctx.actorId,
    correlationId,
    traceId,
    targetBaseUrl: ctx.targetBaseUrl,
    allowedHosts: ctx.allowedHosts,
    sessionPool: ctx.sessionPool,
    signal: ctx.signal,
    acquirePermit: ctx.acquirePermit,
    onRecord: ctx.onRecord,
  };

  if (ctx.persona === 'retry_prone_client') {
    const retryKey = `sim-idem-${randomUUID()}`;
    const payload = {
      customerId,
      subject: `Simulated Idempotent Timeout Retry (${ctx.persona})`,
      description: 'Verifying client retry semantics using stable Idempotency-Key.',
      priority: 'HIGH',
      category: 'Integrations',
    };
    const first = await performApiStep<{ id: string }>({
      ...baseStep,
      actorEmail: ctx.tenantContext.admin.email,
      method: 'POST',
      path: '/api/v1/tickets',
      routeTemplate: '/api/v1/tickets',
      scenarioStep: 'retry_create_attempt_1',
      idempotencyKey: retryKey,
      body: payload,
    });
    await performApiStep({
      ...baseStep,
      actorEmail: ctx.tenantContext.admin.email,
      method: 'POST',
      path: '/api/v1/tickets',
      routeTemplate: '/api/v1/tickets',
      scenarioStep: 'retry_create_attempt_2_replay',
      idempotencyKey: retryKey,
      body: payload,
    });
    if (first.ok && first.data?.id) {
      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'GET',
        path: `/api/v1/tickets/${first.data.id}`,
        routeTemplate: '/api/v1/tickets/:id',
        scenarioStep: 'verify_idempotent_ticket',
      });
    }
    return;
  }

  switch (ctx.scenario) {
    case 'ticket_lifecycle': {
      const created = await performApiStep<{ id: string }>({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'POST',
        path: '/api/v1/tickets',
        routeTemplate: '/api/v1/tickets',
        scenarioStep: 'create_ticket',
        idempotencyKey: `sim-tl-${randomUUID()}`,
        body: {
          customerId,
          subject: `Simulated Lifecycle Issue ${randomUUID().slice(0, 6)}`,
          description: 'Generated by Phase 4 customer simulator exercising ticket lifecycle.',
          priority: 'HIGH',
          category: 'Platform Support',
        },
      });
      if (!created.ok || !created.data?.id) return;
      const ticketId = created.data.id;

      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'GET',
        path: `/api/v1/tickets/${ticketId}`,
        routeTemplate: '/api/v1/tickets/:id',
        scenarioStep: 'view_ticket',
      });

      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'POST',
        path: `/api/v1/tickets/${ticketId}/assign`,
        routeTemplate: '/api/v1/tickets/:id/assign',
        scenarioStep: 'assign_ticket',
        body: {
          teamId: ctx.tenantContext.teamIds[0],
          assigneeUserId: ctx.tenantContext.agent.userId,
        },
      });

      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.agent.email,
        method: 'POST',
        path: `/api/v1/tickets/${ticketId}/comments`,
        routeTemplate: '/api/v1/tickets/:id/comments',
        scenarioStep: 'add_comment',
        body: {
          body: 'Synthetic agent diagnostics completed cleanly.',
          isInternal: false,
        },
      });

      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.agent.email,
        method: 'POST',
        path: `/api/v1/tickets/${ticketId}/resolve`,
        routeTemplate: '/api/v1/tickets/:id/resolve',
        scenarioStep: 'resolve_ticket',
        body: { resolutionNote: 'Resolved during simulated lifecycle workflow.' },
      });
      return;
    }

    case 'customer_onboarding': {
      const uniqueTag = randomUUID().slice(0, 8);
      const createdCustomer = await performApiStep<{ id: string }>({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'POST',
        path: '/api/v1/customers',
        routeTemplate: '/api/v1/customers',
        scenarioStep: 'create_customer',
        body: {
          firstName: 'Onboarded',
          lastName: `Sim ${uniqueTag}`,
          email: `onboard.${uniqueTag}@${ctx.tenantContext.slug}.example`,
          company: `Sim Client ${uniqueTag}`,
          status: ctx.persona === 'enterprise_tenant' ? 'ENTERPRISE' : 'NEW',
          source: 'WEB_SIGNUP',
        },
      });
      if (!createdCustomer.ok || !createdCustomer.data?.id) return;
      const newCustId = createdCustomer.data.id;

      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'GET',
        path: `/api/v1/customers/${newCustId}`,
        routeTemplate: '/api/v1/customers/:id',
        scenarioStep: 'inspect_customer_profile',
      });

      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'PATCH',
        path: `/api/v1/customers/${newCustId}`,
        routeTemplate: '/api/v1/customers/:id',
        scenarioStep: 'activate_customer_profile',
        body: { status: 'ACTIVE' },
      });

      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'POST',
        path: '/api/v1/tickets',
        routeTemplate: '/api/v1/tickets',
        scenarioStep: 'create_onboarding_ticket',
        idempotencyKey: `sim-ob-${randomUUID()}`,
        body: {
          customerId: newCustId,
          subject: 'Welcome Onboarding Check-in',
          description: 'Initial onboarding verification ticket created by simulator.',
          priority: 'MEDIUM',
          category: 'Onboarding',
        },
      });
      return;
    }

    case 'read_heavy_crm': {
      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'GET',
        path: '/api/v1/analytics/dashboard',
        routeTemplate: '/api/v1/analytics/dashboard',
        scenarioStep: 'read_dashboard',
      });
      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'GET',
        path: '/api/v1/customers?page=1&pageSize=10',
        routeTemplate: '/api/v1/customers',
        scenarioStep: 'list_customers',
      });
      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'GET',
        path: `/api/v1/customers/${customerId}`,
        routeTemplate: '/api/v1/customers/:id',
        scenarioStep: 'read_customer_detail',
      });
      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'GET',
        path: `/api/v1/customers/${customerId}/activity`,
        routeTemplate: '/api/v1/customers/:id/activity',
        scenarioStep: 'read_customer_activity',
      });
      return;
    }

    case 'support_burst': {
      const priorities = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
      const priority = pickRandom(priorities);
      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.customerActor.email,
        method: 'POST',
        path: '/api/v1/tickets',
        routeTemplate: '/api/v1/tickets',
        scenarioStep: 'burst_create_ticket',
        idempotencyKey: `sim-burst-${randomUUID()}`,
        body: {
          subject: `Support Burst Incident ${randomUUID().slice(0, 6)}`,
          description: 'Customer portal burst ticket exercising async event pipelines.',
          priority,
          category: 'Service Availability',
        },
      });
      await performApiStep({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'GET',
        path: '/api/v1/tickets?page=1&pageSize=10',
        routeTemplate: '/api/v1/tickets',
        scenarioStep: 'burst_list_tickets',
      });
      return;
    }

    case 'notification_workload': {
      const created = await performApiStep<{ id: string }>({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'POST',
        path: '/api/v1/tickets',
        routeTemplate: '/api/v1/tickets',
        scenarioStep: 'create_ticket_for_notification',
        idempotencyKey: `sim-notif-${randomUUID()}`,
        body: {
          customerId,
          subject: `Notification Pipeline Test ${randomUUID().slice(0, 6)}`,
          description: 'Triggering notification enqueue and comment delivery.',
          priority: 'HIGH',
          category: 'Notifications',
          assigneeUserId: ctx.tenantContext.agent.userId,
        },
      });
      if (created.ok && created.data?.id) {
        await performApiStep({
          ...baseStep,
          actorEmail: ctx.tenantContext.agent.email,
          method: 'POST',
          path: `/api/v1/tickets/${created.data.id}/comments`,
          routeTemplate: '/api/v1/tickets/:id/comments',
          scenarioStep: 'trigger_comment_notification',
          body: { body: 'Following up to exercise async alert delivery.', isInternal: false },
        });
      }
      const notifRes = await performApiStep<Array<{ id: string; readAt: string | null }>>({
        ...baseStep,
        actorEmail: ctx.tenantContext.agent.email,
        method: 'GET',
        path: '/api/v1/notifications?page=1&pageSize=10',
        routeTemplate: '/api/v1/notifications',
        scenarioStep: 'list_notifications',
      });
      const unread = Array.isArray(notifRes.data)
        ? notifRes.data.find((n) => !n.readAt)
        : undefined;
      if (unread) {
        await performApiStep({
          ...baseStep,
          actorEmail: ctx.tenantContext.agent.email,
          method: 'POST',
          path: `/api/v1/notifications/${unread.id}/read`,
          routeTemplate: '/api/v1/notifications/:id/read',
          scenarioStep: 'mark_notification_read',
        });
      }
      return;
    }

    case 'sla_workload': {
      const created = await performApiStep<{ id: string }>({
        ...baseStep,
        actorEmail: ctx.tenantContext.admin.email,
        method: 'POST',
        path: '/api/v1/tickets',
        routeTemplate: '/api/v1/tickets',
        scenarioStep: 'create_urgent_sla_ticket',
        idempotencyKey: `sim-sla-${randomUUID()}`,
        body: {
          customerId,
          subject: `Urgent SLA Watch ${randomUUID().slice(0, 6)}`,
          description: 'High/Urgent ticket scheduling delayed SLA timer jobs in BullMQ.',
          priority: 'URGENT',
          category: 'SLA Critical',
        },
      });
      if (created.ok && created.data?.id) {
        await performApiStep({
          ...baseStep,
          actorEmail: ctx.tenantContext.admin.email,
          method: 'GET',
          path: `/api/v1/tickets/${created.data.id}`,
          routeTemplate: '/api/v1/tickets/:id',
          scenarioStep: 'verify_sla_due_window',
        });
      }
      return;
    }

    case 'mixed_production':
    default: {
      if (ctx.persona === 'read_heavy_customer' || ctx.persona === 'normal_customer') {
        await performApiStep({
          ...baseStep,
          actorEmail: ctx.tenantContext.admin.email,
          method: 'GET',
          path: '/api/v1/analytics/dashboard',
          routeTemplate: '/api/v1/analytics/dashboard',
          scenarioStep: 'mixed_dashboard_read',
        });
        await performApiStep({
          ...baseStep,
          actorEmail: ctx.tenantContext.customerActor.email,
          method: 'GET',
          path: '/api/v1/tickets?page=1&pageSize=10',
          routeTemplate: '/api/v1/tickets',
          scenarioStep: 'mixed_ticket_check',
        });
      } else {
        await performApiStep({
          ...baseStep,
          actorEmail: ctx.tenantContext.admin.email,
          method: 'POST',
          path: '/api/v1/tickets',
          routeTemplate: '/api/v1/tickets',
          scenarioStep: 'mixed_create_ticket',
          idempotencyKey: `sim-mix-${randomUUID()}`,
          body: {
            customerId,
            subject: `Mixed Traffic Ticket ${randomUUID().slice(0, 6)}`,
            description: 'Synthetic production-mix ticket workflow.',
            priority: ctx.persona === 'high_volume_customer' ? 'HIGH' : 'MEDIUM',
            category: 'General Support',
          },
        });
      }
    }
  }
}
