import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PERSONA_MIX,
  DEFAULT_SCENARIO_MIX,
  FAULT_EXPERIMENT_CATALOG,
  PERMISSIONS,
  ROLE_PERMISSIONS_MAP,
  SIMULATION_PERSONA_CATALOG,
  SIMULATION_PROFILE_CATALOG,
  SIMULATION_SCENARIO_CATALOG,
  type AuthenticatedUserSummary,
} from '@opspulse/shared-types';
import { AppRoutes } from '@/App';
import { AuthProvider } from '@/features/auth/AuthContext';
import { setAccessToken } from '@/lib/api-client';

const tenantAdminUser: AuthenticatedUserSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@acme.opspulse.local',
  firstName: 'Alex',
  lastName: 'Admin',
  status: 'ACTIVE',
  scope: 'TENANT',
  platformRole: null,
  activeTenant: {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Acme Support Solutions',
    slug: 'acme',
    domain: 'acme.opspulse.local',
    status: 'ACTIVE',
    roles: ['TENANT_ADMIN'],
    membershipId: '33333333-3333-4333-8333-333333333333',
    customerProfileId: null,
  },
  permissions: [...ROLE_PERMISSIONS_MAP.TENANT_ADMIN],
};

const superAdminUser: AuthenticatedUserSummary = {
  id: '44444444-4444-4444-8444-444444444444',
  email: 'platform.admin@opspulse.local',
  firstName: 'System',
  lastName: 'Operator',
  status: 'ACTIVE',
  scope: 'PLATFORM',
  platformRole: 'PLATFORM_SUPER_ADMIN',
  activeTenant: null,
  permissions: [...ROLE_PERMISSIONS_MAP.PLATFORM_SUPER_ADMIN],
};

function jsonResponse(data: unknown, status = 200, extraMeta: Record<string, unknown> = {}) {
  return Promise.resolve(
    new Response(
      JSON.stringify({
        data,
        meta: { requestId: 'req-test-1', ...extraMeta },
      }),
      {
        status,
        headers: { 'Content-Type': 'application/json' },
      },
    ),
  );
}

describe('OpsPulse Frontend Application', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setAccessToken(null);
  });

  it('renders login page and surfaces API authentication error state', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid email or password.',
            requestId: 'req-1',
          },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider skipInitialRefresh>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText('Sign in to your workspace')).toBeInTheDocument();
    expect(screen.getByText('Seeded Demo Accounts')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email address'), 'admin@acme.opspulse.local');
    await user.type(screen.getByLabelText('Password'), 'wrongpass');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password.');
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('loads Tenant Dashboard with real API data', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      jsonResponse({
        kpis: {
          totalCustomers: 18,
          totalTickets: 24,
          openTickets: 14,
          resolvedTickets: 10,
          highPriorityTickets: 6,
        },
        ticketsByStatus: [{ status: 'OPEN', count: 6 }],
        ticketsByPriority: [{ priority: 'HIGH', count: 8 }],
        teamWorkload: [
          {
            teamId: 't1',
            teamName: 'Technical Support',
            memberCount: 3,
            openTickets: 9,
            resolvedTickets: 5,
            highPriorityOpen: 4,
            totalTickets: 14,
          },
        ],
        recentActivity: [],
      }),
    );

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider initialUser={tenantAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Operational Overview')).toBeInTheDocument();
    });
    expect(screen.getByText('18')).toBeInTheDocument();
    expect(screen.getByText('Technical Support')).toBeInTheDocument();
  });

  it('retrieves and displays Customers table and handles API errors', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 'INTERNAL_SERVER_ERROR', message: 'Database unavailable', requestId: 'r2' },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockImplementationOnce(() =>
        jsonResponse(
          [
            {
              id: 'c1',
              firstName: 'Elena',
              lastName: 'Vance',
              email: 'elena@vertex.test',
              phone: '+1-555-0100',
              company: 'Vertex Cloud Systems',
              status: 'VIP',
              source: 'WEB_SIGNUP',
              notes: null,
              tags: [{ id: 'tag1', name: 'VIP', color: '#8b5cf6' }],
              owner: null,
              ticketCount: 3,
              createdAt: '2026-11-29T10:00:00.000Z',
              updatedAt: '2026-11-29T10:00:00.000Z',
            },
          ],
          200,
          { pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 } },
        ),
      );

    render(
      <MemoryRouter initialEntries={['/customers']}>
        <AuthProvider initialUser={tenantAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Database unavailable');
    });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => {
      expect(screen.getByText('Elena Vance')).toBeInTheDocument();
    });
    expect(screen.getByText('Vertex Cloud Systems')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retrieves and displays Tickets table', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      jsonResponse(
        [
          {
            id: 'tk1',
            ticketNumber: 'ACM-1001',
            customerId: 'c1',
            customer: {
              id: 'c1',
              firstName: 'Elena',
              lastName: 'Vance',
              email: 'elena@vertex.test',
              company: 'Vertex Cloud Systems',
            },
            subject: 'Unable to access account',
            description: 'Locked out',
            status: 'OPEN',
            priority: 'URGENT',
            category: 'Authentication',
            teamId: null,
            team: { id: 'tm1', name: 'Technical Support' },
            assigneeUserId: null,
            assignee: null,
            dueAt: '2026-12-01T12:00:00.000Z',
            resolvedAt: null,
            commentCount: 2,
            createdAt: '2026-11-30T10:00:00.000Z',
          },
        ],
        200,
        { pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 } },
      ),
    );

    render(
      <MemoryRouter initialEntries={['/tickets']}>
        <AuthProvider initialUser={tenantAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('ACM-1001')).toBeInTheDocument();
    });
    expect(screen.getByText('Unable to access account')).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('URGENT')).toBeInTheDocument();
  });

  it('blocks unauthorized role navigation and renders Super Admin Overview for platform admin', async () => {
    render(
      <MemoryRouter initialEntries={['/platform/overview']}>
        <AuthProvider initialUser={tenantAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText('Access Restricted')).toBeInTheDocument();

    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      jsonResponse({
        kpis: {
          totalTenants: 3,
          activeTenants: 3,
          totalUsers: 31,
          totalCustomers: 54,
          totalTickets: 72,
          historicalSimulations: 3,
        },
        tenantDistribution: [
          {
            id: 't1',
            name: 'Acme Support Solutions',
            slug: 'acme',
            plan: 'enterprise',
            status: 'ACTIVE',
            users: 10,
            customers: 18,
            tickets: 24,
            teams: 3,
          },
        ],
        ticketDistribution: {
          byStatus: [{ status: 'OPEN', count: 18 }],
          byPriority: [{ priority: 'HIGH', count: 20 }],
        },
        recentActivity: [],
      }),
    );

    expect(superAdminUser.permissions).toContain(PERMISSIONS.PLATFORM_OVERVIEW_READ);

    render(
      <MemoryRouter initialEntries={['/platform/overview']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Platform Overview')).toBeInTheDocument();
    });
    expect(screen.getByText('54')).toBeInTheDocument();
    expect(screen.getByText('72')).toBeInTheDocument();
  });

  it('renders live Infrastructure Health and BullMQ Queue Explorer views for Super Admin', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/platform/infrastructure')) {
        return jsonResponse({
          environment: 'local',
          apiProcess: {
            status: 'up',
            uptimeSeconds: 120,
            rssBytes: 64 * 1024 * 1024,
            heapUsedBytes: 28 * 1024 * 1024,
            heapTotalBytes: 42 * 1024 * 1024,
            nodeVersion: 'v24.15.0',
          },
          dependencies: [
            { name: 'PostgreSQL', role: 'Canonical store', status: 'up', latencyMs: 1.2, phase: 'Phase 1' },
            { name: 'Redis', role: 'Cache & BullMQ', status: 'up', latencyMs: 0.8, phase: 'Phase 2' },
            { name: 'BullMQ Worker', role: 'Background jobs', status: 'up', queues: ['notifications', 'sla-timers'], phase: 'Phase 2' },
            { name: 'Customer Simulator Engine', role: 'Synthetic traffic generator', status: 'up', queues: ['simulation-control', 'traffic-engine'], phase: 'Phase 4' },
          ],
          cacheStats: { hits: 12, misses: 3, errors: 0, invalidations: 2 },
        });
      }
      return jsonResponse({
        bullmq: [
          {
            name: 'notifications',
            status: 'available',
            isPaused: false,
            counts: { waiting: 0, active: 0, delayed: 0, completed: 5, failed: 0 },
            recentJobs: [],
          },
          {
            name: 'sla-timers',
            status: 'available',
            isPaused: false,
            counts: { waiting: 0, active: 0, delayed: 2, completed: 1, failed: 0 },
            recentJobs: [],
          },
        ],
        rabbitmq: {
          status: 'available',
          queues: [
            {
              name: 'ticket.assignment',
              isDlq: false,
              messagesReady: 0,
              messagesUnacknowledged: 0,
              messagesTotal: 0,
              consumers: 1,
              state: 'running',
            },
          ],
        },
        kafka: {
          status: 'available',
          consumerGroup: 'opspulse-analytics-projection-v1',
          topics: [
            {
              name: 'opspulse.ticket-events.v1',
              partitions: 3,
              totalMessages: 4,
              committedMessages: 4,
              consumerLag: 0,
            },
          ],
        },
        outbox: {
          counts: { pending: 0, published: 4, failed: 0 },
          recentEvents: [],
          projections: [],
        },
      });
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/platform/infrastructure']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Dependency Status Grid')).toBeInTheDocument();
    });
    expect(screen.getByText('Redis Cache Hits')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter initialEntries={['/platform/queues']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('BullMQ: notifications')).toBeInTheDocument();
    });
    expect(screen.getByText('BullMQ: sla-timers')).toBeInTheDocument();
    expect(screen.getByText('ticket.assignment')).toBeInTheDocument();
    expect(screen.getByText('opspulse.ticket-events.v1')).toBeInTheDocument();
  });

  it('renders interactive Customer Simulation Lab controls and triggers run creation for Super Admin', async () => {
    const mockConfig = {
      enabled: true,
      allowed: true,
      blockReason: null,
      environment: 'local',
      allowedEnvironments: ['local', 'staging'],
      allowedHosts: ['localhost', '127.0.0.1'],
      targetBaseUrl: 'http://localhost:4000',
      limits: {
        maxConcurrency: 100,
        maxRps: 200,
        maxDurationSeconds: 300,
        maxTenants: 5,
        maxCustomers: 200,
        maxActiveRuns: 1,
      },
      killSwitch: { active: false, source: 'none' },
      activeRunCount: 0,
      simulatorWorker: {
        status: 'up',
        lastSeenAt: '2026-11-30T12:00:00.000Z',
        queues: ['simulation-control', 'traffic-engine'],
      },
      catalogs: {
        personas: SIMULATION_PERSONA_CATALOG,
        scenarios: SIMULATION_SCENARIO_CATALOG,
        trafficProfiles: SIMULATION_PROFILE_CATALOG,
        defaultPersonaMix: DEFAULT_PERSONA_MIX,
        defaultScenarioMix: DEFAULT_SCENARIO_MIX,
      },
    };

    const createdRun = {
      id: '99999999-9999-4999-8999-999999999999',
      name: 'Phase 4 Live Workload Run',
      scenario: 'mixed_production',
      status: 'QUEUED',
      trafficProfile: 'STEADY',
      virtualUsers: 10,
      targetRps: 20,
      rampUpSeconds: 3,
      durationSeconds: 20,
      environment: 'local',
      personaMix: DEFAULT_PERSONA_MIX,
      attemptedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      stopReason: null,
      isSeededDemo: false,
      startedAt: null,
      endedAt: null,
      createdAt: '2026-11-30T12:00:00.000Z',
      tenant: null,
      latencySummary: {},
      requests: [],
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (method === 'POST' && url.endsWith('/platform/simulations')) {
        return jsonResponse(createdRun, 201);
      }
      if (url.includes('/platform/simulations/99999999-9999-4999-8999-999999999999')) {
        return jsonResponse({ ...createdRun, status: 'RUNNING', attemptedCount: 12, succeededCount: 12 });
      }
      return jsonResponse({
        runs: [],
        faultExperiments: [],
        config: mockConfig,
      });
    });

    render(
      <MemoryRouter initialEntries={['/platform/simulations']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Customer Simulation Lab')).toBeInTheDocument();
    });
    expect(screen.getByText('Simulator Worker: UP')).toBeInTheDocument();
    expect(screen.getByText('Total: 100%')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Start Simulation' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/platform/simulations'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('renders Live Traffic SSE Explorer and System Analytics views for Super Admin', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/platform/telemetry/traces')) {
        return jsonResponse({
          traces: [
            {
              traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
              requestId: 'req-live-1',
              correlationId: 'corr-live-1',
              simulationRunId: '99999999-9999-4999-8999-999999999999',
              timestamp: '2026-11-30T12:15:00.000Z',
              method: 'POST',
              routeTemplate: '/api/v1/tickets',
              tenantRef: 'acme',
              statusCode: 201,
              outcome: 'SUCCESS',
              totalDurationMs: 28,
              retryCount: 0,
              brokerOrQueueSummary: ['ticket.assignment'],
              stages: [
                {
                  stage: 'api.http',
                  component: 'api',
                  operation: 'POST /api/v1/tickets',
                  durationMs: 28,
                  status: 'ok',
                  startedAt: '2026-11-30T12:15:00.000Z',
                },
                {
                  stage: 'api.postgres',
                  component: 'postgres',
                  operation: 'PostgreSQL INSERT',
                  durationMs: 7,
                  status: 'ok',
                  startedAt: '2026-11-30T12:15:00.005Z',
                },
              ],
            },
          ],
          apiMetrics: {
            rps1m: 3.4,
            rpm1m: 204,
            windowRequestCount: 204,
            errorRatePercent: 0,
            activeRequests: 1,
            latencyMs: { p50: 12, p95: 38, p99: 46 },
          },
          activeSimulation: null,
          queueSummary: {
            outbox: { pending: 0, published: 12, failed: 0 },
            activeWorkflows: 0,
            recentFailed: 0,
          },
          observabilityLinks: {
            grafanaUrl: 'http://localhost:3001',
            prometheusUrl: 'http://localhost:9090',
            tempoUrl: 'http://localhost:3200',
            lokiUrl: 'http://localhost:3100',
            otelEnabled: true,
          },
        });
      }

      if (url.includes('/platform/telemetry/stream')) {
        return Promise.resolve(new Response(null, { status: 200 }));
      }

      return jsonResponse({
        measuredWindowSeconds: 60,
        semantics: 'Measured 60s rolling window semantics test.',
        api: {
          rps1m: 4.5,
          rpm1m: 270,
          totalRequestsRecorded: 450,
          windowRequestCount: 270,
          errorCountWindow: 1,
          errorRatePercent: 0.37,
          activeRequests: 2,
          rateLimitedTotal: 0,
          timeoutsTotal: 0,
          latencyMs: { p50: 14, p90: 30, p95: 42, p99: 68, avg: 18 },
          eventLoopLagMs: { mean: 1.2, p95: 3.1, max: 5.4 },
          routeBreakdown: [
            { method: 'POST', route: '/api/v1/tickets', count: 120, errorCount: 0, avgMs: 22, p95Ms: 44 },
          ],
          dbOperations: { total: 800, errors: 0 },
        },
        nodeRuntime: {
          environment: 'local',
          nodeVersion: 'v24.15.0',
          uptimeSeconds: 300,
          rssBytes: 85 * 1024 * 1024,
          heapUsedBytes: 34 * 1024 * 1024,
          heapTotalBytes: 60 * 1024 * 1024,
        },
        database: { status: 'up', probeLatencyMs: 1.5 },
        redis: {
          status: 'up',
          probeLatencyMs: 0.9,
          usedMemoryBytes: 3 * 1024 * 1024,
          connectedClients: 6,
          cacheStats: { hits: 80, misses: 20, errors: 0, invalidations: 5 },
          cacheHitRatePercent: 80,
        },
        business: {
          totalTenants: 4,
          activeUsers: 35,
          totalCustomers: 60,
          totalTickets: 95,
          openBacklog: 30,
          resolvedTickets: 65,
          slaOverdueCount: 2,
          notificationsSent: 40,
          notificationsFailed: 0,
          avgResolutionMinutes: 48.5,
          kafkaProjectedEvents: 95,
        },
        observabilityLinks: {
          grafanaUrl: 'http://localhost:3001',
          prometheusUrl: 'http://localhost:9090',
          tempoUrl: 'http://localhost:3200',
          lokiUrl: 'http://localhost:3100',
          otelEnabled: true,
        },
      });
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={['/platform/live-traffic']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Live Traffic & Distributed Traces')).toBeInTheDocument();
    });
    expect(screen.getByText('/api/v1/tickets')).toBeInTheDocument();
    await user.click(screen.getByText('/api/v1/tickets'));
    await waitFor(() => {
      expect(screen.getByText('PostgreSQL INSERT')).toBeInTheDocument();
    });
    unmount();

    render(
      <MemoryRouter initialEntries={['/platform/analytics']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Platform & System Analytics')).toBeInTheDocument();
    });
    expect(screen.getByText('80% cache hit rate')).toBeInTheDocument();
    expect(screen.getByText('Grafana')).toBeInTheDocument();
  });

  it('renders Fault Injection Lab with prominent environment badge, confirmation dialog, and runs allowlisted experiment', async () => {
    const startFetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.includes('/platform/fault-experiments/catalog')) {
        return jsonResponse({
          config: {
            enabled: true,
            allowed: true,
            blockReason: null,
            environment: 'local',
            allowedEnvironments: ['local', 'staging'],
            limits: { maxDurationSeconds: 300, maxActiveRuns: 2 },
            killSwitch: { active: false, source: 'none' },
            activeRunCount: 0,
          },
          catalog: FAULT_EXPERIMENT_CATALOG,
          activeFaults: [],
          runs: [
            {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              experimentKey: 'notification_provider_degraded',
              name: 'Demo: Notification Provider Degraded Drill',
              hypothesis: 'Ticket creation remains healthy.',
              environment: 'local',
              status: 'COMPLETED',
              targetComponent: 'mock-email-provider',
              durationSeconds: 45,
              maxDurationSeconds: 180,
              parameters: { failureRatePercent: 25 },
              isSeededDemo: true,
              abortReason: null,
              startedAt: '2026-11-30T10:00:00.000Z',
              expiresAt: '2026-11-30T10:03:00.000Z',
              endedAt: '2026-11-30T10:01:00.000Z',
              createdAt: '2026-11-30T10:00:00.000Z',
              simulationRun: null,
              resultSummary: {},
            },
          ],
        });
      }

      if (url.includes('/platform/simulations')) {
        return jsonResponse({ runs: [] });
      }

      if (url.includes('/platform/fault-experiments/runs/')) {
        return jsonResponse({
          run: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            experimentKey: 'notification_provider_degraded',
            name: 'Demo: Notification Provider Degraded Drill',
            hypothesis: 'Ticket creation remains healthy.',
            environment: 'local',
            status: 'COMPLETED',
            targetComponent: 'mock-email-provider',
            durationSeconds: 45,
            maxDurationSeconds: 180,
            parameters: { failureRatePercent: 25 },
            isSeededDemo: true,
            abortReason: null,
            startedAt: '2026-11-30T10:00:00.000Z',
            expiresAt: '2026-11-30T10:03:00.000Z',
            endedAt: '2026-11-30T10:01:00.000Z',
            createdAt: '2026-11-30T10:00:00.000Z',
            simulationRun: null,
            resultSummary: {},
          },
          audits: [],
        });
      }

      if (url.includes('/platform/fault-experiments/redis_cache_unavailable/start') && method === 'POST') {
        return jsonResponse(
          {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            experimentKey: 'redis_cache_unavailable',
            name: 'Redis Cache Unavailable',
            hypothesis: 'Cache fallback test',
            environment: 'local',
            status: 'RUNNING',
            targetComponent: 'redis-cache',
            durationSeconds: 45,
            maxDurationSeconds: 180,
            parameters: { mode: 'short_circuit' },
            isSeededDemo: false,
            abortReason: null,
            startedAt: '2026-11-30T12:00:00.000Z',
            expiresAt: '2026-11-30T12:00:45.000Z',
            endedAt: null,
            createdAt: '2026-11-30T12:00:00.000Z',
            simulationRun: null,
            resultSummary: {},
          },
          201,
        );
      }

      return jsonResponse({});
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(startFetchMock);

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/platform/fault-injection']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Fault Injection & Resilience Lab')).toBeInTheDocument();
    });

    expect(screen.getByText('Target Env: LOCAL')).toBeInTheDocument();
    expect(screen.getByText('Allowlisted Experiment Catalog')).toBeInTheDocument();
    expect(
      screen.getAllByText('Demo: Notification Provider Degraded Drill').length,
    ).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: /Review & Start Experiment/i }));

    await waitFor(() => {
      expect(screen.getByText('Start Fault Experiment in LOCAL?')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Confirm & Start Experiment' }));

    await waitFor(() => {
      expect(startFetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/platform/fault-experiments/redis_cache_unavailable/start'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('prevents tenant admin users from opening Fault Injection Lab route', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      jsonResponse({
        kpis: {
          totalCustomers: 1,
          totalTickets: 1,
          openTickets: 1,
          resolvedTickets: 0,
          highPriorityTickets: 0,
        },
        ticketsByStatus: [],
        ticketsByPriority: [],
        recentActivity: [],
      }),
    );

    render(
      <MemoryRouter initialEntries={['/platform/fault-injection']}>
        <AuthProvider initialUser={tenantAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.queryByText('Fault Injection & Resilience Lab')).not.toBeInTheDocument();
    });
  });

  it('renders Deployments & Releases page for Super Admin and submits pinned release audit record', async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.includes('/platform/deployments') && method === 'GET') {
        return jsonResponse({
          current: {
            environment: 'staging',
            commitSha: 'deadbeef1234',
            ociRegistry: 'iad.ocir.io/demo',
            imageTag: 'sha-deadbeef',
            imageDigest: 'sha256:abc123',
            deployedAt: '2026-12-01T04:00:00.000Z',
            deployedBy: 'github-actions-staging',
            uptimeSeconds: 120,
            nodeVersion: 'v24.15.0',
            safetyPosture: {
              isProduction: false,
              simulationAllowed: true,
              faultInjectionAllowed: false,
              cookieSecure: true,
              corsOriginsCount: 1,
            },
          },
          branches: { integrationBranch: 'development', releaseBranch: 'master' },
          history: [
            {
              id: 'dep-1',
              environment: 'staging',
              commitSha: 'deadbeef1234',
              imageRegistry: 'iad.ocir.io/demo',
              imageTag: 'sha-deadbeef',
              imageDigest: 'sha256:abc123',
              status: 'SUCCEEDED',
              deployedBy: 'github-actions-staging',
              rollbackFromId: null,
              smokeTestPassed: true,
              notes: 'Staging rollout verified',
              isSeededBaseline: false,
              deployedAt: '2026-12-01T04:00:00.000Z',
            },
          ],
        });
      }

      if (url.includes('/platform/deployments') && method === 'POST') {
        return jsonResponse({ id: 'dep-2' }, 201);
      }

      return jsonResponse({});
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/platform/deployments']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Deployments & Releases')).toBeInTheDocument();
    });
    expect(screen.getByText('Active Env: STAGING')).toBeInTheDocument();
    expect(screen.getAllByText('sha-deadbeef').length).toBeGreaterThanOrEqual(1);

    await user.type(screen.getByLabelText('Commit SHA'), 'cafebabe99');
    await user.type(screen.getByLabelText('Pinned Image Tag'), 'sha-cafebabe');
    await user.click(screen.getByRole('button', { name: 'Record Deployment Event' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/platform/deployments'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('renders Live Infrastructure Flow Visualizer for Super Admin, supports mode switching and timeline step controls', async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.includes('/platform/visualizer/state')) {
        return jsonResponse({
          snapshot: {
            timestamp: '2026-12-01T10:00:00.000Z',
            environment: 'local',
            visualizerEnabled: true,
            probeSafety: { allowed: true, reason: null },
            activeSimulations: 0,
            activeFaults: [],
            apiMetrics: {
              rps1m: 12,
              p95Ms: 42,
              p50Ms: 14,
              errorRatePercent: 0,
              dbOperationsTotal: 19,
              dbOperationsErrors: 0,
            },
            postgres: {
              status: 'available',
              latencyMs: 3.4,
              activeConnections: 2,
              idleConnections: 6,
              totalConnections: 8,
              maxConnections: 100,
            },
            outbox: { pending: 0, published: 14, failed: 0 },
            redis: {
              status: 'available',
              latencyMs: 1.2,
              usedMemoryBytes: 1024000,
              connectedClients: 4,
              dbSize: 12,
              cacheStats: { hits: 8, misses: 3, errors: 0, invalidations: 1 },
              sampleKeys: [{ key: 'opspulse:cache:visualizer:probe:default', ttlSeconds: 25 }],
            },
            bullmq: {
              workerConcurrency: 5,
              prefix: 'opspulse',
              queues: [
                {
                  name: 'notifications',
                  status: 'available',
                  isPaused: false,
                  counts: { waiting: 0, active: 0, delayed: 0, completed: 5, failed: 0 },
                },
                {
                  name: 'sla-timers',
                  status: 'available',
                  isPaused: false,
                  counts: { waiting: 0, active: 0, delayed: 2, completed: 0, failed: 0 },
                },
              ],
            },
            rabbitmq: {
              status: 'available',
              prefetch: 10,
              exchanges: [
                {
                  name: 'opspulse.domain.events',
                  type: 'topic',
                  bindings: [{ pattern: 'ticket.created', queue: 'ticket.assignment' }],
                },
              ],
              queues: [
                {
                  name: 'ticket.assignment',
                  isDlq: false,
                  messagesReady: 0,
                  messagesUnacknowledged: 0,
                  messagesTotal: 0,
                  consumers: 1,
                  state: 'running',
                },
              ],
            },
            kafka: {
              status: 'available',
              consumerGroup: 'opspulse-analytics-projection-v1',
              groupState: 'Stable',
              members: [{ memberId: 'member-1', clientId: 'opspulse-kafka-consumer', clientHost: '127.0.0.1' }],
              topics: [
                {
                  name: 'opspulse.ticket-events.v1',
                  partitions: [
                    { partition: 0, low: '0', high: '5', committedOffset: '5', lag: 0, leader: 0, replicas: [0], isr: [0] },
                  ],
                },
              ],
            },
            instrumentationLimitations: {
              redis: 'Redis client instrumentation note.',
              postgres: 'Prisma query hook note.',
              rabbitmq: 'RabbitMQ client instrumentation note.',
              kafka: 'Kafka RecordMetadata instrumentation note.',
              bullmq: 'BullMQ worker event instrumentation note.',
            },
          },
          events: [
            {
              eventId: 'vis-evt-1',
              sequence: 101,
              traceId: 'trace-vis-1234',
              correlationId: 'corr-vis-1234',
              technology: 'redis',
              eventType: 'redis.cache_hit',
              timestamp: '2026-12-01T10:00:00.000Z',
              environment: 'local',
              source: 'redis-keyspace',
              destination: 'app',
              operationId: 'op-redis-1',
              status: 'hit',
              durationMs: 1.1,
              label: 'HIT (1.1ms) -> App',
              metadata: { command: 'GET', key: 'opspulse:cache:visualizer:probe:default', outcome: 'HIT' },
            },
            {
              eventId: 'vis-evt-2',
              sequence: 102,
              traceId: 'trace-vis-5678',
              correlationId: 'corr-vis-5678',
              technology: 'kafka',
              eventType: 'partition.appended',
              timestamp: '2026-12-01T10:00:01.000Z',
              environment: 'local',
              source: 'kafka-broker',
              destination: 'partition:opspulse.ticket-events.v1:0',
              operationId: 'op-kafka-1',
              status: 'success',
              durationMs: 2.3,
              label: 'P0 @ offset 4',
              metadata: { topic: 'opspulse.ticket-events.v1', partition: 0, offset: '4' },
            },
          ],
        });
      }

      if (url.includes('/platform/visualizer/stream')) {
        return Promise.resolve(new Response(null, { status: 200 }));
      }

      if (url.includes('/platform/visualizer/probe') && method === 'POST') {
        return jsonResponse({ action: 'redis_cache_lookup', cacheHit: false, ttlSeconds: 30 });
      }

      if (url.includes('/platform/fault-experiments/catalog')) {
        return jsonResponse({
          config: {
            enabled: true,
            allowed: true,
            blockReason: null,
            limits: { maxDurationSeconds: 120, maxActiveRuns: 2 },
            killSwitch: { active: false },
            activeRunCount: 0,
          },
          catalog: [],
          activeFaults: [],
          runs: [],
        });
      }

      return jsonResponse({});
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/platform/visualizer']}>
        <AuthProvider initialUser={superAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Live Infrastructure Flow Visualizer')).toBeInTheDocument();
    });
    // Guided Learn is the default beginner entry point
    expect(screen.getByTestId('guided-learn-section')).toBeInTheDocument();
    expect(screen.getByTestId('guided-lesson-card')).toBeInTheDocument();
    expect(screen.getByTestId('visualizer-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-row-redis.cache_hit')).toBeInTheDocument();

    // Trigger Guided Lesson Experiment and answer Quiz question
    await user.click(screen.getByTestId('lesson-run-experiment-btn'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/platform/visualizer/probe'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(screen.getByTestId('lesson-quiz-box')).toBeInTheDocument();

    // Switch to Architecture Labs mode
    await user.click(screen.getByTestId('mode-tab-labs'));
    expect(screen.getByTestId('architecture-labs-section')).toBeInTheDocument();

    // Switch to Failure Lab mode and inspect beginner fault presets + comparison table
    await user.click(screen.getByTestId('mode-tab-failure-lab'));
    await waitFor(() => {
      expect(screen.getByTestId('failure-lab-panel')).toBeInTheDocument();
    });
    expect(screen.getByTestId('failure-impact-table')).toBeInTheDocument();

    // Switch to Live Trace & Explorer mode and inspect topology + event explanation
    await user.click(screen.getByTestId('mode-tab-explorer'));
    await user.click(screen.getByRole('button', { name: 'Redis' }));
    expect(screen.getByTestId('topology-node-redis-keyspace')).toBeInTheDocument();

    // Click timeline row to pause and verify both plain-English explanation and correlation ID
    await user.click(screen.getByTestId('timeline-row-redis.cache_hit'));
    expect(screen.getByTestId('visualizer-step-explanation')).toBeInTheDocument();
    expect(screen.getByTestId('visualizer-inspector')).toHaveTextContent('corr-vis-1234');

    // Trigger real Redis probe button from Explorer toolbar
    await user.click(screen.getByRole('button', { name: 'Redis GET (Miss → SET → Hit)' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/platform/visualizer/probe'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('prevents tenant admin users from opening Infrastructure Visualizer route', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => jsonResponse({}));

    render(
      <MemoryRouter initialEntries={['/platform/visualizer']}>
        <AuthProvider initialUser={tenantAdminUser}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.queryByText('Live Infrastructure Flow Visualizer')).not.toBeInTheDocument();
    });
  });
});
