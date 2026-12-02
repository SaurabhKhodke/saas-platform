import { z } from 'zod';
import {
  CUSTOMER_SOURCES,
  CUSTOMER_STATUSES,
  DEPLOYMENT_STATUSES,
  FAULT_EXPERIMENT_KEYS,
  SIMULATION_SCENARIOS,
  SIMULATION_TRAFFIC_PROFILES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
} from '@opspulse/shared-types';

export const uuidSchema = z.string().uuid('Must be a valid UUID');

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(255),
  password: z.string().min(1, 'Password is required').max(256),
  tenantSlug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Invalid tenant slug')
    .optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const CUSTOMER_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'firstName',
  'lastName',
  'company',
  'status',
] as const;

export const customerListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  status: z.enum(CUSTOMER_STATUSES).optional(),
  source: z.enum(CUSTOMER_SOURCES).optional(),
  tag: z.string().trim().max(64).optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  sortBy: z.enum(CUSTOMER_SORT_FIELDS).default('createdAt'),
});

export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;

export const createCustomerSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  lastName: z.string().trim().min(1, 'Last name is required').max(80),
  email: z.string().trim().email('Valid email is required').max(255),
  phone: z.string().trim().max(40).optional().nullable(),
  company: z.string().trim().max(120).optional().nullable(),
  status: z.enum(CUSTOMER_STATUSES).default('NEW'),
  source: z.enum(CUSTOMER_SOURCES).default('WEB_SIGNUP'),
  ownerUserId: uuidSchema.optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
});

export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

export const updateCustomerSchema = createCustomerSchema.partial();
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

export const TICKET_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'priority',
  'status',
  'dueAt',
  'ticketNumber',
] as const;

export const ticketListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  status: z.enum(TICKET_STATUSES).optional(),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  teamId: uuidSchema.optional(),
  assigneeUserId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  sortBy: z.enum(TICKET_SORT_FIELDS).default('createdAt'),
});

export type TicketListQuery = z.infer<typeof ticketListQuerySchema>;

export const createTicketSchema = z.object({
  customerId: uuidSchema.optional(),
  subject: z.string().trim().min(3, 'Subject must be at least 3 characters').max(200),
  description: z.string().trim().min(5, 'Description must be at least 5 characters').max(5000),
  priority: z.enum(TICKET_PRIORITIES).default('MEDIUM'),
  category: z.string().trim().min(2).max(80).default('General Support'),
  teamId: uuidSchema.optional().nullable(),
  assigneeUserId: uuidSchema.optional().nullable(),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const updateTicketSchema = z
  .object({
    subject: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().min(5).max(5000).optional(),
    status: z.enum(TICKET_STATUSES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    category: z.string().trim().min(2).max(80).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update the ticket',
  });

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;

export const assignTicketSchema = z
  .object({
    teamId: uuidSchema.optional().nullable(),
    assigneeUserId: uuidSchema.optional().nullable(),
  })
  .refine((data) => data.teamId !== undefined || data.assigneeUserId !== undefined, {
    message: 'Provide teamId or assigneeUserId',
  });

export type AssignTicketInput = z.infer<typeof assignTicketSchema>;

export const createTicketCommentSchema = z.object({
  body: z.string().trim().min(1, 'Comment cannot be empty').max(5000),
  isInternal: z.boolean().default(false),
});

export type CreateTicketCommentInput = z.infer<typeof createTicketCommentSchema>;

export const resolveTicketSchema = z.object({
  resolutionNote: z.string().trim().max(2000).optional(),
});

export type ResolveTicketInput = z.infer<typeof resolveTicketSchema>;

export const platformListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
});

export type PlatformListQuery = z.infer<typeof platformListQuerySchema>;

// ============================================================================
// Phase 4: Simulation Validation Schemas
// ============================================================================

export const personaMixSchema = z
  .object({
    normal_customer: z.coerce.number().int().min(0).max(100),
    active_customer: z.coerce.number().int().min(0).max(100),
    high_volume_customer: z.coerce.number().int().min(0).max(100),
    retry_prone_client: z.coerce.number().int().min(0).max(100),
    enterprise_tenant: z.coerce.number().int().min(0).max(100),
    read_heavy_customer: z.coerce.number().int().min(0).max(100),
  })
  .strict()
  .refine(
    (mix) =>
      Object.values(mix).reduce((sum, weight) => sum + weight, 0) === 100,
    {
      message: 'Persona mix weights must sum to exactly 100%.',
    },
  );

export const scenarioMixSchema = z
  .object({
    ticket_lifecycle: z.coerce.number().int().min(0).max(100),
    customer_onboarding: z.coerce.number().int().min(0).max(100),
    read_heavy_crm: z.coerce.number().int().min(0).max(100),
    support_burst: z.coerce.number().int().min(0).max(100),
    notification_workload: z.coerce.number().int().min(0).max(100),
    sla_workload: z.coerce.number().int().min(0).max(100),
    mixed_production: z.coerce.number().int().min(0).max(100),
  })
  .strict()
  .refine(
    (mix) =>
      Object.values(mix).reduce((sum, weight) => sum + weight, 0) === 100,
    {
      message: 'Scenario mix weights must sum to exactly 100%.',
    },
  );

export const createSimulationSchema = z
  .object({
    name: z.string().trim().min(3, 'Run name must be at least 3 characters').max(150),
    scenario: z.enum(SIMULATION_SCENARIOS).default('mixed_production'),
    trafficProfile: z.enum(SIMULATION_TRAFFIC_PROFILES).default('STEADY'),
    virtualUsers: z.coerce.number().int().min(1).max(500),
    targetRps: z.coerce.number().int().min(1).max(1000),
    rampUpSeconds: z.coerce.number().int().min(0).max(600).default(0),
    durationSeconds: z.coerce.number().int().min(5).max(3600),
    tenantCount: z.coerce.number().int().min(1).max(20).default(2),
    customerCount: z.coerce.number().int().min(1).max(1000).default(20),
    personaMix: personaMixSchema.optional(),
    scenarioMix: scenarioMixSchema.optional(),
  })
  .strict()
  .refine((data) => data.rampUpSeconds <= data.durationSeconds, {
    message: 'Ramp-up seconds cannot exceed run duration.',
    path: ['rampUpSeconds'],
  });

export type CreateSimulationInput = z.infer<typeof createSimulationSchema>;

export const stopSimulationSchema = z
  .object({
    reason: z.string().trim().min(2).max(240).optional(),
  })
  .strict();

export type StopSimulationInput = z.infer<typeof stopSimulationSchema>;

export const killSwitchSchema = z
  .object({
    active: z.boolean(),
    reason: z.string().trim().min(2).max(240).optional(),
  })
  .strict();

export type KillSwitchInput = z.infer<typeof killSwitchSchema>;

// ============================================================================
// Phase 6: Fault Injection Validation Schemas
// ============================================================================

export const faultExperimentKeyParamSchema = z.object({
  experimentId: z.enum(FAULT_EXPERIMENT_KEYS),
});

export const faultParametersInputSchema = z
  .object({
    mode: z.enum(['short_circuit', 'timeout_error']).optional(),
    queue: z.enum(['all', 'notifications', 'sla-timers']).optional(),
    failureRatePercent: z.coerce.number().int().min(10).max(100).optional(),
    delayMs: z.coerce.number().int().min(25).max(1500).optional(),
    routeScope: z.enum(['all', 'tickets', 'customers', 'analytics']).optional(),
    failAttemptsBeforeSuccess: z.coerce.number().int().min(1).max(3).optional(),
    targetQueue: z
      .enum(['all', 'ticket.audit', 'ticket.assignment', 'workflow.trigger', 'notification.dispatch'])
      .optional(),
  })
  .strict()
  .optional();

export const startFaultExperimentSchema = z
  .object({
    durationSeconds: z.coerce.number().int().min(5).max(600).optional(),
    hypothesis: z.string().trim().min(10, 'Hypothesis must be at least 10 characters').max(500).optional(),
    simulationRunId: uuidSchema.optional().nullable(),
    parameters: faultParametersInputSchema,
  })
  .strict();

export type StartFaultExperimentInput = z.infer<typeof startFaultExperimentSchema>;

export const stopFaultExperimentSchema = z
  .object({
    reason: z.string().trim().min(2).max(240).optional(),
  })
  .strict();

export type StopFaultExperimentInput = z.infer<typeof stopFaultExperimentSchema>;

export const faultKillSwitchSchema = z
  .object({
    active: z.boolean(),
    reason: z.string().trim().min(2).max(240).optional(),
  })
  .strict();

export type FaultKillSwitchInput = z.infer<typeof faultKillSwitchSchema>;

// ============================================================================
// Phase 7: Deployment Record Validation Schemas
// ============================================================================

export const createDeploymentRecordSchema = z
  .object({
    environment: z.enum(['local', 'staging', 'production']).optional(),
    commitSha: z.string().trim().min(4).max(64),
    imageRegistry: z.string().trim().min(1).max(255).default('local'),
    imageTag: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine((tag) => tag.toLowerCase() !== 'latest', {
        message: 'Immutable commit SHA tags or digests are required; mutable "latest" tags are rejected.',
      }),
    imageDigest: z.string().trim().max(128).optional().nullable(),
    status: z.enum(DEPLOYMENT_STATUSES).default('SUCCEEDED'),
    deployedBy: z.string().trim().min(1).max(120).optional(),
    rollbackFromId: uuidSchema.optional().nullable(),
    smokeTestPassed: z.boolean().default(true),
    notes: z.string().trim().max(400).optional().nullable(),
    healthSummary: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export type CreateDeploymentRecordInput = z.infer<typeof createDeploymentRecordSchema>;

export const visualizerProbeSchema = z.object({
  action: z.enum([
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
  ]),
  keySuffix: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9:._-]{1,64}$/, 'Key suffix must be 1-64 safe alphanumeric characters.')
    .optional(),
  ttlSeconds: z.coerce.number().int().min(5).max(300).default(30),
  routingKey: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]{1,64}$/)
    .optional(),
  delayMs: z.coerce.number().int().min(0).max(10000).optional(),
  count: z.coerce.number().int().min(1).max(10).optional(),
});

export type VisualizerProbeInput = z.infer<typeof visualizerProbeSchema>;
