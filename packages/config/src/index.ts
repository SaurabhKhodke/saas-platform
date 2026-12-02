import { config as loadDotenv } from 'dotenv';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DEPLOY_ENVIRONMENT: z.enum(['local', 'staging', 'production']).default('local'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  PUBLIC_APP_URL: z.string().url().default('http://localhost:5173'),
  API_BASE_URL: z.string().url().default('http://localhost:4000'),
  CORS_ORIGINS: z.string().min(1).default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379/0'),
  TEST_REDIS_URL: z.string().optional(),
  REDIS_CACHE_TTL_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
  BULLMQ_PREFIX: z.string().min(1).max(32).default('opspulse'),
  BULLMQ_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  EMAIL_PROVIDER: z.enum(['dev-sink']).default('dev-sink'),
  EMAIL_FROM: z.string().email().default('noreply@opspulse.local'),
  RABBITMQ_URL: z.string().min(1).default('amqp://opspulse:opspulse_local_dev_password@localhost:5672'),
  RABBITMQ_MANAGEMENT_URL: z.string().url().default('http://localhost:15672'),
  RABBITMQ_USER: z.string().default('opspulse'),
  RABBITMQ_PASSWORD: z.string().default('opspulse_local_dev_password'),
  KAFKA_BROKERS: z.string().min(1).default('localhost:9092'),
  KAFKA_CONSUMER_GROUP: z.string().min(1).default('opspulse-analytics-projection-v1'),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(1500),
  OUTBOX_MAX_RETRIES: z.coerce.number().int().min(1).max(50).default(8),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(200).default(25),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters long'),
  ACCESS_TOKEN_TTL: z.string().min(2).default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((val) => val === 'true'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  COOKIE_DOMAIN: z.string().optional(),
  RATE_LIMIT_LOGIN_WINDOW_MS: z.coerce.number().int().min(1000).default(900000),
  RATE_LIMIT_LOGIN_MAX: z.coerce.number().int().min(1).default(20),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SIMULATION_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((val) => val === 'true'),
  SIMULATION_ALLOWED_ENVIRONMENTS: z.string().min(1).default('local,staging'),
  SIMULATION_ALLOWED_HOSTS: z.string().min(1).default('localhost,127.0.0.1,::1,api,nginx'),
  SIMULATION_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(500).default(100),
  SIMULATION_MAX_RPS: z.coerce.number().int().min(1).max(1000).default(200),
  SIMULATION_MAX_DURATION_SECONDS: z.coerce.number().int().min(5).max(3600).default(300),
  SIMULATION_MAX_TENANTS: z.coerce.number().int().min(1).max(20).default(5),
  SIMULATION_MAX_CUSTOMERS: z.coerce.number().int().min(1).max(1000).default(200),
  SIMULATION_MAX_ACTIVE_RUNS: z.coerce.number().int().min(1).max(5).default(1),
  SIMULATION_GLOBAL_KILL_SWITCH: z
    .enum(['true', 'false'])
    .default('false')
    .transform((val) => val === 'true'),
  SIMULATION_POLL_INTERVAL_MS: z.coerce.number().int().min(200).max(10000).default(1000),
  OTEL_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((val) => val === 'true'),
  OTEL_SERVICE_NAME: z.string().min(1).default('opspulse-api'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().default('http://localhost:4318'),
  OTEL_COLLECTOR_HEALTH_URL: z.string().url().default('http://localhost:13133'),
  PROMETHEUS_URL: z.string().url().default('http://localhost:9090'),
  TEMPO_URL: z.string().url().default('http://localhost:3200'),
  LOKI_URL: z.string().url().optional(),
  GRAFANA_URL: z.string().url().default('http://localhost:3001'),
  WORKER_METRICS_PORT: z.coerce.number().int().min(1024).max(65535).optional(),
  FAULT_INJECTION_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((val) => val === 'true'),
  FAULT_INJECTION_ALLOWED_ENVIRONMENTS: z.string().min(1).default('local,staging'),
  FAULT_INJECTION_MAX_DURATION_SECONDS: z.coerce.number().int().min(5).max(600).default(300),
  FAULT_INJECTION_MAX_ACTIVE_RUNS: z.coerce.number().int().min(1).max(5).default(2),
  FAULT_INJECTION_GLOBAL_KILL_SWITCH: z
    .enum(['true', 'false'])
    .default('false')
    .transform((val) => val === 'true'),
  OCI_REGISTRY: z.string().min(1).default('local'),
  IMAGE_TAG: z.string().min(1).default('dev-local'),
  IMAGE_DIGEST: z.string().optional(),
  GIT_COMMIT_SHA: z.string().min(4).max(64).default('local-workspace'),
  DEPLOYED_AT: z.string().optional(),
  DEPLOYED_BY: z.string().default('local-developer'),
  VISUALIZER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((val) => val === 'true'),
  VISUALIZER_ALLOWED_PROBE_ENVIRONMENTS: z.string().min(1).default('local,staging'),
});

export type AppConfig = z.infer<typeof envSchema> & {
  corsOriginList: string[];
  kafkaBrokerList: string[];
  simulationAllowedEnvironments: string[];
  simulationAllowedHosts: string[];
  faultInjectionAllowedEnvironments: string[];
  visualizerAllowedProbeEnvironments: string[];
};

let envLoaded = false;

export function loadRootEnv(): void {
  if (envLoaded) {
    return;
  }
  const candidates = [
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), '../.env'),
    resolve(process.cwd(), '../../.env'),
    resolve(process.cwd(), '../../../.env'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate });
      break;
    }
  }
  envLoaded = true;
}

export function parseEnvConfig(rawEnv: Record<string, string | undefined> = process.env): AppConfig {
  loadRootEnv();
  const effectiveEnv = { ...rawEnv };
  if (effectiveEnv.NODE_ENV === 'test' && effectiveEnv.TEST_DATABASE_URL) {
    effectiveEnv.DATABASE_URL = effectiveEnv.TEST_DATABASE_URL;
  }
  if (effectiveEnv.NODE_ENV === 'test' && effectiveEnv.TEST_REDIS_URL) {
    effectiveEnv.REDIS_URL = effectiveEnv.TEST_REDIS_URL;
  }

  const parsed = envSchema.safeParse(effectiveEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const corsOriginList = parsed.data.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const kafkaBrokerList = parsed.data.KAFKA_BROKERS.split(',')
    .map((broker) => broker.trim())
    .filter(Boolean);

  const simulationAllowedEnvironments = parsed.data.SIMULATION_ALLOWED_ENVIRONMENTS.split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  const simulationAllowedHosts = parsed.data.SIMULATION_ALLOWED_HOSTS.split(',')
    .map((item) => item.trim().toLowerCase().replace(/^\[|\]$/g, ''))
    .filter(Boolean);

  const faultInjectionAllowedEnvironments = parsed.data.FAULT_INJECTION_ALLOWED_ENVIRONMENTS.split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  const visualizerAllowedProbeEnvironments = parsed.data.VISUALIZER_ALLOWED_PROBE_ENVIRONMENTS.split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  return {
    ...parsed.data,
    corsOriginList,
    kafkaBrokerList,
    simulationAllowedEnvironments,
    simulationAllowedHosts,
    faultInjectionAllowedEnvironments,
    visualizerAllowedProbeEnvironments,
  };
}

export interface SimulationSafetyEvaluation {
  allowed: boolean;
  targetBaseUrl: string | null;
  reason?: string;
}

export function evaluateSimulationSafety(config: AppConfig): SimulationSafetyEvaluation {
  if (!config.SIMULATION_ENABLED) {
    return {
      allowed: false,
      targetBaseUrl: null,
      reason: 'Customer simulation engine is disabled by configuration (SIMULATION_ENABLED=false).',
    };
  }

  const deployEnv = config.DEPLOY_ENVIRONMENT.toLowerCase();
  if (deployEnv === 'production') {
    return {
      allowed: false,
      targetBaseUrl: null,
      reason: 'Simulations are strictly prohibited in the production environment.',
    };
  }

  if (!config.simulationAllowedEnvironments.includes(deployEnv)) {
    return {
      allowed: false,
      targetBaseUrl: null,
      reason: `Environment "${config.DEPLOY_ENVIRONMENT}" is not in SIMULATION_ALLOWED_ENVIRONMENTS.`,
    };
  }

  if (config.SIMULATION_GLOBAL_KILL_SWITCH) {
    return {
      allowed: false,
      targetBaseUrl: null,
      reason: 'Emergency global simulation kill switch is active in server configuration.',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(config.API_BASE_URL);
  } catch {
    return {
      allowed: false,
      targetBaseUrl: null,
      reason: 'Configured API_BASE_URL is invalid.',
    };
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return {
      allowed: false,
      targetBaseUrl: null,
      reason: 'Configured API_BASE_URL must use http or https protocol.',
    };
  }

  if (parsedUrl.username || parsedUrl.password) {
    return {
      allowed: false,
      targetBaseUrl: null,
      reason: 'Configured API_BASE_URL must not contain embedded credentials.',
    };
  }

  const normalizedHost = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!config.simulationAllowedHosts.includes(normalizedHost)) {
    return {
      allowed: false,
      targetBaseUrl: null,
      reason: `Target host "${parsedUrl.hostname}" is not permitted by SIMULATION_ALLOWED_HOSTS.`,
    };
  }

  return {
    allowed: true,
    targetBaseUrl: parsedUrl.origin,
  };
}

export function resolveAllowedSimulationTargetUrl(config: AppConfig): string {
  const evaluation = evaluateSimulationSafety(config);
  if (!evaluation.allowed || !evaluation.targetBaseUrl) {
    throw new Error(evaluation.reason ?? 'Simulation target URL is not permitted.');
  }
  return evaluation.targetBaseUrl;
}

export interface FaultInjectionSafetyEvaluation {
  allowed: boolean;
  reason?: string;
}

export function evaluateFaultInjectionSafety(config: AppConfig): FaultInjectionSafetyEvaluation {
  const deployEnv = config.DEPLOY_ENVIRONMENT.toLowerCase();
  if (deployEnv === 'production') {
    return {
      allowed: false,
      reason: 'Fault injection experiments are strictly prohibited in the production environment.',
    };
  }

  if (!config.FAULT_INJECTION_ENABLED) {
    return {
      allowed: false,
      reason: 'Fault injection lab is disabled by configuration (FAULT_INJECTION_ENABLED=false).',
    };
  }

  if (!config.faultInjectionAllowedEnvironments.includes(deployEnv)) {
    return {
      allowed: false,
      reason: `Environment "${config.DEPLOY_ENVIRONMENT}" is not in FAULT_INJECTION_ALLOWED_ENVIRONMENTS.`,
    };
  }

  if (config.FAULT_INJECTION_GLOBAL_KILL_SWITCH) {
    return {
      allowed: false,
      reason: 'Emergency fault injection kill switch is active in server configuration.',
    };
  }

  return { allowed: true };
}

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|cookie|credential|apiKey|privateKey/i;

export function redactSensitiveFields<T>(input: T): T {
  if (input === null || input === undefined) {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveFields(item)) as unknown as T;
  }
  if (typeof input === 'object' && !(input instanceof Date)) {
    const record = input as Record<string, unknown>;
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = redactSensitiveFields(value);
      }
    }
    return sanitized as T;
  }
  return input;
}
