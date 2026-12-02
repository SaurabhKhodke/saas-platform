export const AUTH_SCOPES = ['PLATFORM', 'TENANT'] as const;
export type AuthScope = (typeof AUTH_SCOPES)[number];

export const ROLE_CODES = [
  'PLATFORM_SUPER_ADMIN',
  'TENANT_OWNER',
  'TENANT_ADMIN',
  'MANAGER',
  'AGENT',
  'CUSTOMER',
] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export const PERMISSIONS = {
  // Platform scope
  PLATFORM_OVERVIEW_READ: 'platform.overview.read',
  PLATFORM_TENANTS_READ: 'platform.tenants.read',
  PLATFORM_TENANTS_MANAGE: 'platform.tenants.manage',
  PLATFORM_USERS_READ: 'platform.users.read',
  PLATFORM_USERS_MANAGE: 'platform.users.manage',
  PLATFORM_SIMULATIONS_READ: 'platform.simulations.read',
  PLATFORM_SIMULATIONS_CREATE: 'platform.simulations.create',
  PLATFORM_SIMULATIONS_STOP: 'platform.simulations.stop',
  PLATFORM_FAULTS_EXECUTE: 'platform.faults.execute',
  PLATFORM_INFRASTRUCTURE_READ: 'platform.infrastructure.read',
  PLATFORM_AUDIT_READ: 'platform.audit.read',

  // Tenant scope
  TENANT_READ: 'tenant.read',
  TENANT_MANAGE: 'tenant.manage',
  TENANT_USERS_READ: 'tenant.users.read',
  TENANT_USERS_INVITE: 'tenant.users.invite',
  TENANT_ROLES_MANAGE: 'tenant.roles.manage',
  TEAMS_READ: 'teams.read',
  TEAMS_MANAGE: 'teams.manage',
  CUSTOMERS_CREATE: 'customers.create',
  CUSTOMERS_READ: 'customers.read',
  CUSTOMERS_UPDATE: 'customers.update',
  CUSTOMERS_ARCHIVE: 'customers.archive',
  TICKETS_CREATE: 'tickets.create',
  TICKETS_READ: 'tickets.read',
  TICKETS_ASSIGN: 'tickets.assign',
  TICKETS_UPDATE: 'tickets.update',
  TICKETS_RESOLVE: 'tickets.resolve',
  TICKETS_COMMENT_INTERNAL: 'tickets.comment.internal',
  WORKFLOWS_READ: 'workflows.read',
  WORKFLOWS_MANAGE: 'workflows.manage',
  REPORTS_READ: 'reports.read',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: ReadonlyArray<{
  code: PermissionCode;
  scope: AuthScope;
  description: string;
}> = [
  { code: PERMISSIONS.PLATFORM_OVERVIEW_READ, scope: 'PLATFORM', description: 'View platform control center overview' },
  { code: PERMISSIONS.PLATFORM_TENANTS_READ, scope: 'PLATFORM', description: 'List and inspect all platform tenants' },
  { code: PERMISSIONS.PLATFORM_TENANTS_MANAGE, scope: 'PLATFORM', description: 'Create or update platform tenants' },
  { code: PERMISSIONS.PLATFORM_USERS_READ, scope: 'PLATFORM', description: 'List and inspect platform users' },
  { code: PERMISSIONS.PLATFORM_USERS_MANAGE, scope: 'PLATFORM', description: 'Manage platform users' },
  { code: PERMISSIONS.PLATFORM_SIMULATIONS_READ, scope: 'PLATFORM', description: 'View simulation runs and history' },
  { code: PERMISSIONS.PLATFORM_SIMULATIONS_CREATE, scope: 'PLATFORM', description: 'Start synthetic traffic simulations' },
  { code: PERMISSIONS.PLATFORM_SIMULATIONS_STOP, scope: 'PLATFORM', description: 'Stop active traffic simulations' },
  { code: PERMISSIONS.PLATFORM_FAULTS_EXECUTE, scope: 'PLATFORM', description: 'Execute allowlisted non-prod fault experiments' },
  { code: PERMISSIONS.PLATFORM_INFRASTRUCTURE_READ, scope: 'PLATFORM', description: 'View platform infrastructure health' },
  { code: PERMISSIONS.PLATFORM_AUDIT_READ, scope: 'PLATFORM', description: 'View platform-wide audit logs' },

  { code: PERMISSIONS.TENANT_READ, scope: 'TENANT', description: 'View current tenant workspace details' },
  { code: PERMISSIONS.TENANT_MANAGE, scope: 'TENANT', description: 'Manage current tenant settings' },
  { code: PERMISSIONS.TENANT_USERS_READ, scope: 'TENANT', description: 'List members in current tenant' },
  { code: PERMISSIONS.TENANT_USERS_INVITE, scope: 'TENANT', description: 'Invite new members to current tenant' },
  { code: PERMISSIONS.TENANT_ROLES_MANAGE, scope: 'TENANT', description: 'Manage member roles in current tenant' },
  { code: PERMISSIONS.TEAMS_READ, scope: 'TENANT', description: 'View teams and members in current tenant' },
  { code: PERMISSIONS.TEAMS_MANAGE, scope: 'TENANT', description: 'Create and update tenant teams' },
  { code: PERMISSIONS.CUSTOMERS_CREATE, scope: 'TENANT', description: 'Create customer profiles' },
  { code: PERMISSIONS.CUSTOMERS_READ, scope: 'TENANT', description: 'Read customer profiles and activity' },
  { code: PERMISSIONS.CUSTOMERS_UPDATE, scope: 'TENANT', description: 'Update customer profiles' },
  { code: PERMISSIONS.CUSTOMERS_ARCHIVE, scope: 'TENANT', description: 'Archive customer profiles' },
  { code: PERMISSIONS.TICKETS_CREATE, scope: 'TENANT', description: 'Create support tickets' },
  { code: PERMISSIONS.TICKETS_READ, scope: 'TENANT', description: 'View support tickets' },
  { code: PERMISSIONS.TICKETS_ASSIGN, scope: 'TENANT', description: 'Assign tickets to teams and agents' },
  { code: PERMISSIONS.TICKETS_UPDATE, scope: 'TENANT', description: 'Update ticket details, priority, and status' },
  { code: PERMISSIONS.TICKETS_RESOLVE, scope: 'TENANT', description: 'Resolve or reopen support tickets' },
  { code: PERMISSIONS.TICKETS_COMMENT_INTERNAL, scope: 'TENANT', description: 'Read and create internal ticket notes' },
  { code: PERMISSIONS.WORKFLOWS_READ, scope: 'TENANT', description: 'View automation workflows' },
  { code: PERMISSIONS.WORKFLOWS_MANAGE, scope: 'TENANT', description: 'Manage automation workflows' },
  { code: PERMISSIONS.REPORTS_READ, scope: 'TENANT', description: 'View tenant operational dashboards and reports' },
];

export const ROLE_PERMISSIONS_MAP: Record<RoleCode, readonly PermissionCode[]> = {
  PLATFORM_SUPER_ADMIN: [
    PERMISSIONS.PLATFORM_OVERVIEW_READ,
    PERMISSIONS.PLATFORM_TENANTS_READ,
    PERMISSIONS.PLATFORM_TENANTS_MANAGE,
    PERMISSIONS.PLATFORM_USERS_READ,
    PERMISSIONS.PLATFORM_USERS_MANAGE,
    PERMISSIONS.PLATFORM_SIMULATIONS_READ,
    PERMISSIONS.PLATFORM_SIMULATIONS_CREATE,
    PERMISSIONS.PLATFORM_SIMULATIONS_STOP,
    PERMISSIONS.PLATFORM_FAULTS_EXECUTE,
    PERMISSIONS.PLATFORM_INFRASTRUCTURE_READ,
    PERMISSIONS.PLATFORM_AUDIT_READ,
  ],
  TENANT_OWNER: [
    PERMISSIONS.TENANT_READ,
    PERMISSIONS.TENANT_MANAGE,
    PERMISSIONS.TENANT_USERS_READ,
    PERMISSIONS.TENANT_USERS_INVITE,
    PERMISSIONS.TENANT_ROLES_MANAGE,
    PERMISSIONS.TEAMS_READ,
    PERMISSIONS.TEAMS_MANAGE,
    PERMISSIONS.CUSTOMERS_CREATE,
    PERMISSIONS.CUSTOMERS_READ,
    PERMISSIONS.CUSTOMERS_UPDATE,
    PERMISSIONS.CUSTOMERS_ARCHIVE,
    PERMISSIONS.TICKETS_CREATE,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_ASSIGN,
    PERMISSIONS.TICKETS_UPDATE,
    PERMISSIONS.TICKETS_RESOLVE,
    PERMISSIONS.TICKETS_COMMENT_INTERNAL,
    PERMISSIONS.WORKFLOWS_READ,
    PERMISSIONS.WORKFLOWS_MANAGE,
    PERMISSIONS.REPORTS_READ,
  ],
  TENANT_ADMIN: [
    PERMISSIONS.TENANT_READ,
    PERMISSIONS.TENANT_USERS_READ,
    PERMISSIONS.TENANT_USERS_INVITE,
    PERMISSIONS.TENANT_ROLES_MANAGE,
    PERMISSIONS.TEAMS_READ,
    PERMISSIONS.TEAMS_MANAGE,
    PERMISSIONS.CUSTOMERS_CREATE,
    PERMISSIONS.CUSTOMERS_READ,
    PERMISSIONS.CUSTOMERS_UPDATE,
    PERMISSIONS.CUSTOMERS_ARCHIVE,
    PERMISSIONS.TICKETS_CREATE,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_ASSIGN,
    PERMISSIONS.TICKETS_UPDATE,
    PERMISSIONS.TICKETS_RESOLVE,
    PERMISSIONS.TICKETS_COMMENT_INTERNAL,
    PERMISSIONS.WORKFLOWS_READ,
    PERMISSIONS.WORKFLOWS_MANAGE,
    PERMISSIONS.REPORTS_READ,
  ],
  MANAGER: [
    PERMISSIONS.TENANT_READ,
    PERMISSIONS.TENANT_USERS_READ,
    PERMISSIONS.TEAMS_READ,
    PERMISSIONS.CUSTOMERS_CREATE,
    PERMISSIONS.CUSTOMERS_READ,
    PERMISSIONS.CUSTOMERS_UPDATE,
    PERMISSIONS.TICKETS_CREATE,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_ASSIGN,
    PERMISSIONS.TICKETS_UPDATE,
    PERMISSIONS.TICKETS_RESOLVE,
    PERMISSIONS.TICKETS_COMMENT_INTERNAL,
    PERMISSIONS.WORKFLOWS_READ,
    PERMISSIONS.REPORTS_READ,
  ],
  AGENT: [
    PERMISSIONS.TENANT_READ,
    PERMISSIONS.TENANT_USERS_READ,
    PERMISSIONS.TEAMS_READ,
    PERMISSIONS.CUSTOMERS_CREATE,
    PERMISSIONS.CUSTOMERS_READ,
    PERMISSIONS.CUSTOMERS_UPDATE,
    PERMISSIONS.TICKETS_CREATE,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_UPDATE,
    PERMISSIONS.TICKETS_RESOLVE,
    PERMISSIONS.TICKETS_COMMENT_INTERNAL,
    PERMISSIONS.REPORTS_READ,
  ],
  CUSTOMER: [
    PERMISSIONS.TENANT_READ,
    PERMISSIONS.CUSTOMERS_READ,
    PERMISSIONS.TICKETS_CREATE,
    PERMISSIONS.TICKETS_READ,
  ],
};

export const TENANT_STATUSES = ['ACTIVE', 'SUSPENDED', 'TRIAL'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const USER_STATUSES = ['ACTIVE', 'DISABLED', 'INVITED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const MEMBERSHIP_STATUSES = ['ACTIVE', 'SUSPENDED', 'INVITED'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const CUSTOMER_STATUSES = [
  'NEW',
  'ACTIVE',
  'VIP',
  'ENTERPRISE',
  'INACTIVE',
  'ARCHIVED',
] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const CUSTOMER_SOURCES = [
  'WEB_SIGNUP',
  'SALES_OUTREACH',
  'REFERRAL',
  'SUPPORT_PORTAL',
  'PARTNER',
  'IMPORT',
] as const;
export type CustomerSource = (typeof CUSTOMER_SOURCES)[number];

export const TICKET_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'PENDING',
  'ESCALATED',
  'RESOLVED',
  'CLOSED',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const ALLOWED_TICKET_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  OPEN: ['IN_PROGRESS', 'PENDING', 'ESCALATED', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['OPEN', 'PENDING', 'ESCALATED', 'RESOLVED', 'CLOSED'],
  PENDING: ['OPEN', 'IN_PROGRESS', 'ESCALATED', 'RESOLVED', 'CLOSED'],
  ESCALATED: ['IN_PROGRESS', 'PENDING', 'RESOLVED', 'CLOSED'],
  RESOLVED: ['OPEN', 'IN_PROGRESS', 'CLOSED'],
  CLOSED: ['OPEN'],
};

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T, M = Record<string, unknown>> {
  data: T;
  meta: {
    requestId: string;
  } & M;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
  code?: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
    requestId: string;
  };
}

export interface AuthenticatedTenantSummary {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  status: TenantStatus;
  roles: RoleCode[];
  membershipId: string;
  customerProfileId: string | null;
}

export interface AuthenticatedUserSummary {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  status: UserStatus;
  scope: AuthScope;
  platformRole: RoleCode | null;
  activeTenant: AuthenticatedTenantSummary | null;
  permissions: PermissionCode[];
}

// ============================================================================
// Phase 4: Customer Simulation Engine Contracts
// ============================================================================

export const SIMULATION_STATUSES = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'RUNNING',
  'STOPPING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const;
export type SimulationStatus = (typeof SIMULATION_STATUSES)[number];

export const SIMULATION_ACTIVE_STATUSES: readonly SimulationStatus[] = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'RUNNING',
  'STOPPING',
];

export const SIMULATION_TRAFFIC_PROFILES = [
  'STEADY',
  'RAMP_UP',
  'SPIKE',
  'WAVE',
  'SOAK',
  'RECOVERY',
] as const;
export type SimulationTrafficProfile = (typeof SIMULATION_TRAFFIC_PROFILES)[number];

export const SIMULATION_PERSONAS = [
  'normal_customer',
  'active_customer',
  'high_volume_customer',
  'retry_prone_client',
  'enterprise_tenant',
  'read_heavy_customer',
] as const;
export type SimulationPersona = (typeof SIMULATION_PERSONAS)[number];

export const SIMULATION_SCENARIOS = [
  'ticket_lifecycle',
  'customer_onboarding',
  'read_heavy_crm',
  'support_burst',
  'notification_workload',
  'sla_workload',
  'mixed_production',
] as const;
export type SimulationScenario = (typeof SIMULATION_SCENARIOS)[number];

export type PersonaMix = Record<SimulationPersona, number>;
export type ScenarioMix = Record<SimulationScenario, number>;

export const DEFAULT_PERSONA_MIX: PersonaMix = {
  normal_customer: 25,
  active_customer: 20,
  high_volume_customer: 15,
  retry_prone_client: 10,
  enterprise_tenant: 10,
  read_heavy_customer: 20,
};

export const DEFAULT_SCENARIO_MIX: ScenarioMix = {
  ticket_lifecycle: 25,
  customer_onboarding: 15,
  read_heavy_crm: 20,
  support_burst: 15,
  notification_workload: 10,
  sla_workload: 5,
  mixed_production: 10,
};

export const SIMULATION_PERSONA_CATALOG: ReadonlyArray<{
  key: SimulationPersona;
  label: string;
  description: string;
}> = [
  {
    key: 'normal_customer',
    label: 'Normal customer',
    description: 'Views dashboard, occasionally creates a ticket, checks ticket status.',
  },
  {
    key: 'active_customer',
    label: 'Active customer',
    description: 'Creates tickets, adds comments, checks notifications, updates profile.',
  },
  {
    key: 'high_volume_customer',
    label: 'High-volume customer',
    description: 'Performs repeated bounded ticket and comment operations.',
  },
  {
    key: 'retry_prone_client',
    label: 'Retry-prone client',
    description: 'Replays POST requests using identical Idempotency-Key headers.',
  },
  {
    key: 'enterprise_tenant',
    label: 'Enterprise tenant',
    description: 'Onboards customers and triggers concurrent multi-ticket workflows.',
  },
  {
    key: 'read_heavy_customer',
    label: 'Read-heavy customer',
    description: 'Repeatedly reads dashboard, customer, and ticket endpoints (Redis cache).',
  },
];

export const SIMULATION_SCENARIO_CATALOG: ReadonlyArray<{
  key: SimulationScenario;
  label: string;
  description: string;
  expectedOutcome: string;
}> = [
  {
    key: 'ticket_lifecycle',
    label: 'Ticket Lifecycle',
    description: 'Create ticket -> view ticket -> assign -> comment -> resolve.',
    expectedOutcome: 'Full ticket state machine persisted with comments, outbox events & notifications.',
  },
  {
    key: 'customer_onboarding',
    label: 'Customer Onboarding',
    description: 'Create customer -> inspect profile -> update profile -> open first ticket.',
    expectedOutcome: 'Tenant customer created, activity logged, and welcome ticket tracked.',
  },
  {
    key: 'read_heavy_crm',
    label: 'Read-heavy CRM',
    description: 'List/search customers -> inspect customer detail -> read activity & dashboard.',
    expectedOutcome: 'High read throughput exercising Redis cache-aside hits.',
  },
  {
    key: 'support_burst',
    label: 'Support Burst',
    description: 'Create tickets across synthetic tenants with varied LOW/MEDIUM/HIGH/URGENT priority.',
    expectedOutcome: 'Async routing, workflow automation, and event projections across brokers.',
  },
  {
    key: 'notification_workload',
    label: 'Notification Workload',
    description: 'Create ticket -> add comment -> list notifications -> mark notification read.',
    expectedOutcome: 'Exercises BullMQ + RabbitMQ async notification pipeline end to end.',
  },
  {
    key: 'sla_workload',
    label: 'SLA Workload',
    description: 'Create HIGH/URGENT tickets and inspect due timestamps and escalation state.',
    expectedOutcome: 'Schedules delayed SLA warning jobs and verifies policy dueAt windows.',
  },
  {
    key: 'mixed_production',
    label: 'Mixed Production-like Traffic',
    description: 'Weighted blend of reads, onboarding, ticket lifecycles, bursts, and retries.',
    expectedOutcome: 'Realistic background baseline across HTTP API, cache, DB, queues & streams.',
  },
];

export const SIMULATION_PROFILE_CATALOG: ReadonlyArray<{
  key: SimulationTrafficProfile;
  label: string;
  description: string;
}> = [
  { key: 'STEADY', label: 'Steady', description: 'Constant pacing at target RPS.' },
  { key: 'RAMP_UP', label: 'Ramp-Up', description: 'Gradual linear increase to target RPS.' },
  { key: 'SPIKE', label: 'Spike', description: 'Baseline rate with controlled mid-run burst.' },
  { key: 'WAVE', label: 'Wave', description: 'Periodic sinusoidal oscillation of load.' },
  { key: 'SOAK', label: 'Soak', description: 'Sustained moderate throughput across run duration.' },
  { key: 'RECOVERY', label: 'Recovery', description: 'Steady verification traffic after remediation.' },
];

export const REDIS_SIMULATION_KEYS = {
  HEARTBEAT: 'opspulse:worker:simulator:heartbeat',
  COMMANDS_QUEUE: 'opspulse:simulation:commands',
  CONTROL_CHANNEL: 'opspulse:simulation:control',
  KILL_SWITCH: 'opspulse:simulation:kill_switch',
  cancelRunKey: (runId: string) => `opspulse:simulation:cancel:${runId}`,
} as const;

// ============================================================================
// Phase 5: Observability, Tracing & Live Traffic Contracts
// ============================================================================

export const REDIS_TELEMETRY_KEYS = {
  LIVE_CHANNEL: 'opspulse:telemetry:live',
  RECENT_TRACES: 'opspulse:telemetry:recent',
  MAX_RECENT_EVENTS: 240,
} as const;

export type TelemetryComponent =
  | 'simulator'
  | 'api'
  | 'postgres'
  | 'redis'
  | 'outbox-relay'
  | 'bullmq'
  | 'rabbitmq'
  | 'kafka';

export interface TelemetrySpanStage {
  stage: string;
  component: TelemetryComponent;
  operation: string;
  durationMs: number;
  status: 'ok' | 'error';
  retryCount?: number;
  brokerOrQueue?: string;
  safeDetail?: string;
  startedAt: string;
}

export interface TelemetryTraceStageEvent {
  id: string;
  traceId: string;
  requestId: string;
  correlationId: string;
  simulationRunId?: string;
  timestamp: string;
  component: TelemetryComponent;
  stage: string;
  method?: string;
  routeTemplate?: string;
  tenantRef?: string;
  statusCode?: number;
  outcome: 'SUCCESS' | 'ERROR' | 'RETRIED' | 'DEAD_LETTERED';
  durationMs: number;
  retryCount?: number;
  brokerOrQueue?: string;
  errorCategory?: string;
  safeErrorSummary?: string;
  spans?: TelemetrySpanStage[];
}

// ============================================================================
// Phase 6: Fault Injection & Resilience Laboratory Contracts
// ============================================================================

export const FAULT_EXPERIMENT_KEYS = [
  'redis_cache_unavailable',
  'bullmq_worker_paused',
  'rabbitmq_consumer_paused',
  'kafka_consumer_paused',
  'notification_provider_degraded',
  'artificial_api_latency',
  'db_query_delay',
  'partial_message_failure',
] as const;
export type FaultExperimentKey = (typeof FAULT_EXPERIMENT_KEYS)[number];

export const FAULT_EXPERIMENT_STATUSES = [
  'PROPOSED',
  'VALIDATING',
  'SCHEDULED',
  'REJECTED',
  'RUNNING',
  'STOPPING',
  'EXPIRED',
  'COMPLETED',
  'FAILED',
] as const;
export type FaultExperimentStatus = (typeof FAULT_EXPERIMENT_STATUSES)[number];

export const FAULT_ACTIVE_STATUSES: readonly FaultExperimentStatus[] = [
  'PROPOSED',
  'VALIDATING',
  'SCHEDULED',
  'RUNNING',
  'STOPPING',
];

export const REDIS_FAULT_KEYS = {
  ACTIVE_STATE: 'opspulse:fault:active',
  CONTROL_CHANNEL: 'opspulse:fault:control',
  KILL_SWITCH: 'opspulse:fault:kill_switch',
} as const;

export interface ActiveFaultStateEntry {
  runId: string;
  experimentKey: FaultExperimentKey;
  environment: string;
  targetComponent: string;
  parameters: Record<string, unknown>;
  startedAt: string;
  expiresAt: string;
}

export interface FaultParameterDescriptor {
  key: string;
  label: string;
  type: 'number' | 'select';
  defaultValue: number | string;
  min?: number;
  max?: number;
  unit?: string;
  options?: ReadonlyArray<{ value: string; label: string }>;
  description: string;
}

export interface FaultExperimentCatalogItem {
  key: FaultExperimentKey;
  name: string;
  category: 'cache' | 'worker' | 'messaging' | 'api' | 'database';
  targetComponent: string;
  safeMechanism: string;
  hypothesisTemplate: string;
  expectedImpact: string;
  abortCondition: string;
  recoveryProcedure: string;
  expectedSignals: readonly string[];
  supportedEnvironments: readonly ('local' | 'staging')[];
  defaultDurationSeconds: number;
  maxDurationSeconds: number;
  parameters: readonly FaultParameterDescriptor[];
}

export const FAULT_EXPERIMENT_CATALOG: readonly FaultExperimentCatalogItem[] = [
  {
    key: 'redis_cache_unavailable',
    name: 'Redis Cache Unavailable',
    category: 'cache',
    targetComponent: 'redis-cache',
    safeMechanism:
      'Application-level Redis cache adapter bypasses/rejects cache-aside reads & writes in non-production without touching BullMQ queues or rate-limit state.',
    hypothesisTemplate:
      'Customer and tenant analytics APIs fall back cleanly to PostgreSQL with 200 OK availability while cache fallback/error telemetry increments.',
    expectedImpact:
      'Moderate increase in PostgreSQL read queries and slightly elevated read p95 latency; zero failed customer or ticket requests.',
    abortCondition:
      'PostgreSQL probe latency rises above 500ms or API 5xx error rate exceeds 2%.',
    recoveryProcedure:
      'Stop experiment or let TTL expire; subsequent cache reads repopulate Redis automatically with configured TTL.',
    expectedSignals: [
      'opspulse_cache_operations_total{outcome="fallback"|"error"} rises',
      'opspulse_db_queries_total{operation="findMany"|"findUnique"} increases',
      'Live Traffic spans show api.redis.fault bypassed -> api.postgres',
    ],
    supportedEnvironments: ['local', 'staging'],
    defaultDurationSeconds: 45,
    maxDurationSeconds: 180,
    parameters: [
      {
        key: 'mode',
        label: 'Failure Mode',
        type: 'select',
        defaultValue: 'short_circuit',
        options: [
          { value: 'short_circuit', label: 'Short-circuit unavailable (fallback)' },
          { value: 'timeout_error', label: 'Simulated cache read error' },
        ],
        description: 'How the cache adapter degrades during the experiment.',
      },
    ],
  },
  {
    key: 'bullmq_worker_paused',
    name: 'BullMQ Worker Paused',
    category: 'worker',
    targetComponent: 'worker-bullmq',
    safeMechanism:
      'Signals @opspulse/worker-bullmq to invoke official worker.pause(true) on non-prod queues so jobs accumulate safely in Redis.',
    hypothesisTemplate:
      'Ticket creation stays healthy and responsive while notification and SLA jobs accumulate in waiting/delayed BullMQ state and drain cleanly on resume.',
    expectedImpact:
      'Notification dispatch and SLA timer execution pause temporarily; API write latency and durability remain unaffected.',
    abortCondition:
      'Waiting backlog exceeds safe local memory capacity or exceeds scheduled test window.',
    recoveryProcedure:
      'Stop/expire resumes BullMQ workers via worker.resume(); inbox_processed_messages guarantees zero duplicate deliveries.',
    expectedSignals: [
      'BullMQ waiting/delayed counts increase in Queue Explorer & Analytics',
      'Ticket POST /api/v1/tickets returns 201 Created normally',
      'Waiting queue drains to 0 after experiment stop/expiry',
    ],
    supportedEnvironments: ['local', 'staging'],
    defaultDurationSeconds: 45,
    maxDurationSeconds: 180,
    parameters: [
      {
        key: 'queue',
        label: 'Target Queue Scope',
        type: 'select',
        defaultValue: 'all',
        options: [
          { value: 'all', label: 'All BullMQ workers (notifications + sla-timers)' },
          { value: 'notifications', label: 'Notifications worker only' },
          { value: 'sla-timers', label: 'SLA timers worker only' },
        ],
        description: 'Select which BullMQ worker loop pauses during the experiment.',
      },
    ],
  },
  {
    key: 'rabbitmq_consumer_paused',
    name: 'RabbitMQ Consumer Paused',
    category: 'messaging',
    targetComponent: 'consumer-rabbitmq',
    safeMechanism:
      'Cancels AMQP channel consumer tags cleanly in @opspulse/consumer-rabbitmq while keeping queues, bindings, and outbox publishing intact.',
    hypothesisTemplate:
      'Outbox Relay continues publishing operational events to RabbitMQ exchanges with queue depth accumulating safely and draining upon consumer resume.',
    expectedImpact:
      'Ticket auto-assignment, workflow triggers, and RabbitMQ audit rows queue in RabbitMQ brokers rather than completing synchronously.',
    abortCondition:
      'RabbitMQ ready message depth rises unexpectedly beyond capacity or consumer fails to re-attach on stop.',
    recoveryProcedure:
      'Clearing the experiment re-subscribes channel.consume across all 4 operational queues and drains backlog with inbox deduplication.',
    expectedSignals: [
      'RabbitMQ messagesReady rises across ticket.assignment, workflow.trigger, ticket.audit',
      'Outbox events continue transitioning to PUBLISHED',
      'Backlog drains to 0 ready/unacked once consumer resumes',
    ],
    supportedEnvironments: ['local', 'staging'],
    defaultDurationSeconds: 45,
    maxDurationSeconds: 180,
    parameters: [],
  },
  {
    key: 'kafka_consumer_paused',
    name: 'Kafka Consumer Paused',
    category: 'messaging',
    targetComponent: 'consumer-kafka',
    safeMechanism:
      'Calls KafkaJS consumer.pause() on analytics consumer partitions without disconnecting the group member.',
    hypothesisTemplate:
      'Core API and Outbox Relay continue committing events to Kafka topics while consumer lag grows and catches up cleanly from committed offsets on resume.',
    expectedImpact:
      'Analytics event projection counts lag behind newly emitted ticket/customer events until pause clears.',
    abortCondition: 'Lag window exceeds test duration.',
    recoveryProcedure:
      'Stop/expire invokes consumer.resume() so the consumer catches up from its committed offsets safely.',
    expectedSignals: [
      'Kafka partition offsets stay healthy while consumer projection updates pause',
      'Live Traffic shows outbox.relay stages completing before consumer.kafka',
      'Analytics projections catch up cleanly once resumed',
    ],
    supportedEnvironments: ['local', 'staging'],
    defaultDurationSeconds: 45,
    maxDurationSeconds: 180,
    parameters: [],
  },
  {
    key: 'notification_provider_degraded',
    name: 'Notification Provider Degraded',
    category: 'worker',
    targetComponent: 'mock-email-provider',
    safeMechanism:
      'Configured dev email sink in @opspulse/worker-bullmq returns controlled transient errors in non-prod at the specified failure rate.',
    hypothesisTemplate:
      'Ticket API stays <50ms p95 and available while BullMQ records failed NotificationAttempt rows, retries with exponential backoff, and recovers without duplicates.',
    expectedImpact:
      'BullMQ notification attempts retry or enter FAILED state if retries exhaust during sustained 100% failure windows.',
    abortCondition: 'Notification queue failure ratio rises above expected drill window.',
    recoveryProcedure:
      'Clear fault; remaining BullMQ retry attempts succeed automatically and mark notification status SENT.',
    expectedSignals: [
      'notification_attempts table records attemptNumber & DELIVERY_FAILED error entries',
      'Live Traffic emits RETRIED BullMQ stages',
      'Ticket POST endpoints continue returning 201 Created',
    ],
    supportedEnvironments: ['local', 'staging'],
    defaultDurationSeconds: 45,
    maxDurationSeconds: 180,
    parameters: [
      {
        key: 'failureRatePercent',
        label: 'Failure Rate (%)',
        type: 'number',
        defaultValue: 100,
        min: 10,
        max: 100,
        unit: '%',
        description: 'Percentage of email deliveries returning controlled transient failures.',
      },
    ],
  },
  {
    key: 'artificial_api_latency',
    name: 'Artificial API Latency',
    category: 'api',
    targetComponent: 'api-http',
    safeMechanism:
      'Non-blocking cancellable delay middleware in Express for business routes only (never blocks /health, /auth, /metrics, or /fault-experiments).',
    hypothesisTemplate:
      'Target business endpoints exhibit bounded p95/p99 latency elevation in Tempo & System Analytics while control-plane stop/kill-switch endpoints stay instantaneous.',
    expectedImpact:
      'Elevated HTTP duration histograms and visible api.fault.latency spans on selected routes.',
    abortCondition: 'Client/simulator request timeouts exceed threshold or error rate spikes.',
    recoveryProcedure:
      'Stop/expire removes middleware delay immediately; in-flight abort listeners cancel pending sleep timers.',
    expectedSignals: [
      'System Analytics p95/p99 latency increases by ~delayMs',
      'Tempo & Live Traffic traces display api.fault.latency child span',
      'Control-plane /fault-experiments/*/stop remains <50ms',
    ],
    supportedEnvironments: ['local', 'staging'],
    defaultDurationSeconds: 30,
    maxDurationSeconds: 120,
    parameters: [
      {
        key: 'delayMs',
        label: 'Injected Delay (ms)',
        type: 'number',
        defaultValue: 250,
        min: 50,
        max: 1500,
        unit: 'ms',
        description: 'Bounded per-request artificial delay in milliseconds (50-1500ms).',
      },
      {
        key: 'routeScope',
        label: 'Target Route Group',
        type: 'select',
        defaultValue: 'all',
        options: [
          { value: 'all', label: 'All tenant business APIs (customers, tickets, analytics)' },
          { value: 'tickets', label: 'Tickets routes (/api/v1/tickets*)' },
          { value: 'customers', label: 'Customers routes (/api/v1/customers*)' },
          { value: 'analytics', label: 'Analytics routes (/api/v1/analytics*)' },
        ],
        description: 'Safely scoped route subset (auth, health, metrics, and fault controls are excluded).',
      },
    ],
  },
  {
    key: 'db_query_delay',
    name: 'Application-Level DB Query Delay',
    category: 'database',
    targetComponent: 'postgres-adapter',
    safeMechanism:
      'Adds a bounded async delay before selected business model Prisma operations in non-prod (never runs destructive SQL or delays health/auth/fault/audit writes).',
    hypothesisTemplate:
      'Elevated PostgreSQL adapter latency increases Ticket/Customer request duration without triggering PostgreSQL locks or interrupting health/stop endpoints.',
    expectedImpact:
      'db.postgresql.* child spans lengthen proportionally to configured delayMs.',
    abortCondition: 'Connection pool queuing or request timeouts increase.',
    recoveryProcedure:
      'Stop/expire clears the Prisma extension delay immediately.',
    expectedSignals: [
      'Live Traffic shows lengthened api.postgres stages',
      'Tempo db.postgresql.* span durations reflect delayMs',
      'PostgreSQL health probe & control-plane mutations stay unblocked',
    ],
    supportedEnvironments: ['local', 'staging'],
    defaultDurationSeconds: 30,
    maxDurationSeconds: 120,
    parameters: [
      {
        key: 'delayMs',
        label: 'Query Delay (ms)',
        type: 'number',
        defaultValue: 120,
        min: 25,
        max: 1000,
        unit: 'ms',
        description: 'Bounded delay added in application ORM adapter per business query (25-1000ms).',
      },
    ],
  },
  {
    key: 'partial_message_failure',
    name: 'Partial Message Failure (Retry & DLQ)',
    category: 'messaging',
    targetComponent: 'consumer-rabbitmq',
    safeMechanism:
      'Causes non-prod RabbitMQ consumer handler to fail deterministically on early delivery attempts so retry headers and dead-letter exchanges can be observed.',
    hypothesisTemplate:
      'RabbitMQ requeues transient failures with incremented x-retry-count headers and routes exhausted messages to *.dlq while inbox_processed_messages prevents duplicate side effects.',
    expectedImpact:
      'Selected messages emit RETRIED telemetry events and, when failAttemptsBeforeSuccess > maxRetries (2), route to *.dlq.',
    abortCondition: 'Unexpected DLQ buildup outside the bounded drill window.',
    recoveryProcedure:
      'Stop/expire clears injected failures; retries succeed immediately with atomic inbox deduplication.',
    expectedSignals: [
      'Live Traffic displays outcome=RETRIED or DEAD_LETTERED for consumer.rabbitmq',
      'Queue Explorer shows RabbitMQ DLQ depth when failAttemptsBeforeSuccess=3',
      'Zero duplicate audit_log or ticket_event rows per eventId',
    ],
    supportedEnvironments: ['local', 'staging'],
    defaultDurationSeconds: 45,
    maxDurationSeconds: 180,
    parameters: [
      {
        key: 'failAttemptsBeforeSuccess',
        label: 'Failures Before Success',
        type: 'select',
        defaultValue: '1',
        options: [
          { value: '1', label: '1 failure -> retry & recover cleanly' },
          { value: '3', label: '3 failures -> exhaust retries & route to *.dlq' },
        ],
        description: 'Controls whether RabbitMQ recovers via retry (1) or exhausts retries into DLQ (3).',
      },
      {
        key: 'targetQueue',
        label: 'Target RabbitMQ Queue',
        type: 'select',
        defaultValue: 'ticket.audit',
        options: [
          { value: 'ticket.audit', label: 'ticket.audit' },
          { value: 'ticket.assignment', label: 'ticket.assignment' },
          { value: 'workflow.trigger', label: 'workflow.trigger' },
          { value: 'all', label: 'All RabbitMQ operational queues' },
        ],
        description: 'Allowlisted RabbitMQ consumer queue scope.',
      },
    ],
  },
];

// ============================================================================
// Phase 7: Deployments & Release Metadata Contracts
// ============================================================================

export const DEPLOYMENT_STATUSES = [
  'IN_PROGRESS',
  'SUCCEEDED',
  'FAILED',
  'ROLLED_BACK',
] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];

// ============================================================================
// Phase 8: Live Infrastructure Flow Visualizer Contracts
// ============================================================================

export const VISUALIZER_TECHNOLOGIES = [
  'unified',
  'redis',
  'postgres',
  'rabbitmq',
  'kafka',
  'bullmq',
] as const;
export type VisualizerTechnology = (typeof VISUALIZER_TECHNOLOGIES)[number];

export type VisualizerEventTechnology = Exclude<VisualizerTechnology, 'unified'> | 'api' | 'outbox';

export const VISUALIZER_EVENT_STATUSES = [
  'pending',
  'processing',
  'success',
  'retrying',
  'error',
  'hit',
  'miss',
  'expired',
  'evicted',
  'dead_lettered',
  'unrouted',
] as const;
export type VisualizerEventStatus = (typeof VISUALIZER_EVENT_STATUSES)[number];

export const REDIS_VISUALIZER_KEYS = {
  LIVE_CHANNEL: 'opspulse:visualizer:live',
  RECENT_EVENTS: 'opspulse:visualizer:recent',
  RECENT_BY_TECH_PREFIX: 'opspulse:visualizer:recent:tech:',
  SEQUENCE_KEY: 'opspulse:visualizer:seq',
  MAX_RECENT_EVENTS: 600,
  MAX_PER_TECH_EVENTS: 200,
} as const;

export interface VisualizerEvent {
  eventId: string;
  sequence: number;
  traceId: string;
  correlationId: string;
  technology: VisualizerEventTechnology;
  eventType: string;
  timestamp: string;
  environment: string;
  source: string;
  destination: string;
  edgeId?: string;
  operationId: string;
  status: VisualizerEventStatus;
  durationMs?: number;
  label?: string;
  metadata: Record<string, unknown>;
}

export const VISUALIZER_PROBE_ACTIONS = [
  'redis_cache_lookup',
  'redis_cache_invalidate',
  'redis_ops_lab',
  'postgres_indexed_lookup',
  'postgres_slow_query',
  'rabbitmq_topic_routing',
  'rabbitmq_unmatched_direct',
  'kafka_partition_produce',
  'bullmq_demo_job',
  'ticket_full_flow',
] as const;
export type VisualizerProbeAction = (typeof VISUALIZER_PROBE_ACTIONS)[number];
