import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import {
  faultRuntime,
  publishVisualizerBatch,
  withSpan,
  type PublishVisualizerInput,
} from '@opspulse/telemetry';
import { getConfig } from '../../config/env.js';
import { getCacheRedis } from '../cache/redis.js';
import {
  apiMetrics,
  getTelemetryCorrelationContext,
  recordActiveRequestStage,
} from '../telemetry/telemetry.js';

const PG_VISUALIZER_MODELS = new Set([
  'Customer',
  'Ticket',
  'TicketComment',
  'TicketEvent',
  'OutboxEvent',
  'WorkflowExecution',
  'AnalyticsEventProjection',
]);

const PG_WRITE_OPS = new Set([
  'create',
  'createMany',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
]);

const config = getConfig();

const DB_FAULT_BUSINESS_MODELS = new Set([
  'Customer',
  'CustomerTag',
  'CustomerTagAssignment',
  'CustomerActivity',
  'Team',
  'TeamMember',
  'SlaPolicy',
  'Ticket',
  'TicketComment',
  'TicketEvent',
  'Notification',
  'NotificationAttempt',
  'AnalyticsEventProjection',
  'Workflow',
  'WorkflowExecution',
]);

async function maybeInjectDbQueryDelay(model: string | undefined): Promise<void> {
  if (!model || !DB_FAULT_BUSINESS_MODELS.has(model)) {
    return;
  }
  const dbFault = faultRuntime.getActiveFault('db_query_delay');
  if (!dbFault) {
    return;
  }
  const rawDelay = Number(dbFault.parameters.delayMs ?? 120);
  const boundedDelayMs = Number.isFinite(rawDelay)
    ? Math.min(1000, Math.max(25, Math.round(rawDelay)))
    : 120;

  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, boundedDelayMs);
    timer.unref();
  });
}

function createInstrumentedPrisma(): PrismaClient {
  const base = new PrismaClient({
    datasources: {
      db: {
        url: config.DATABASE_URL,
      },
    },
    log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

  const extended = base.$extends({
    query: {
      $allOperations: async ({ model, operation, args, query }) => {
        const opLabel = model ? `${model}.${operation}` : operation;
        const startedAt = performance.now();
        const startedIso = new Date().toISOString();
        let ok = true;

        try {
          return await withSpan(
            `db.postgresql.${opLabel}`,
            {
              attributes: {
                'db.system.name': 'postgresql',
                'db.operation.name': operation,
                ...(model ? { 'db.collection.name': model } : {}),
              },
            },
            async () => {
              await maybeInjectDbQueryDelay(model);
              return query(args);
            },
          );
        } catch (err) {
          ok = false;
          throw err;
        } finally {
          const durationMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
          apiMetrics.recordDbOperation(operation, durationMs, ok);
          recordActiveRequestStage({
            stage: 'api.postgres',
            component: 'postgres',
            operation: `PostgreSQL ${opLabel}`,
            durationMs,
            status: ok ? 'ok' : 'error',
            startedAt: startedIso,
          });

          if (model && PG_VISUALIZER_MODELS.has(model) && process.env.NODE_ENV !== 'test') {
            const { traceId, correlationId } = getTelemetryCorrelationContext();
            const opId = randomUUID();
            const isWrite = PG_WRITE_OPS.has(operation);
            const delayedFault = faultRuntime.getActiveFault('db_query_delay');
            const isSlow = durationMs >= 45 || Boolean(delayedFault);
            const batch: PublishVisualizerInput[] = [
              {
                traceId,
                correlationId,
                technology: 'postgres',
                eventType: isSlow
                  ? 'postgres.slow_query'
                  : isWrite
                    ? 'postgres.mutation'
                    : 'postgres.query',
                source: 'pg-pool',
                destination: model === 'OutboxEvent' ? 'postgres-outbox' : 'postgres-storage',
                operationId: opId,
                status: !ok ? 'error' : isSlow ? 'retrying' : 'success',
                durationMs,
                label: `${opLabel} (${durationMs}ms${delayedFault ? ' +delay' : ''})`,
                metadata: {
                  model,
                  operation,
                  write: isWrite,
                  slowFaultActive: Boolean(delayedFault),
                  durationMs,
                },
              },
            ];
            const redis = getCacheRedis();
            void publishVisualizerBatch(batch, redis.status === 'ready' ? redis : null);
          }
        }
      },
    },
  });

  return extended as unknown as PrismaClient;
}

export const prisma: PrismaClient = createInstrumentedPrisma();

export async function getPostgresVisualizerStats(): Promise<{
  status: 'available' | 'unavailable';
  activeConnections: number;
  idleConnections: number;
  totalConnections: number;
  maxConnections: number;
}> {
  try {
    const [activityRows, maxRows] = await Promise.all([
      prisma.$queryRaw<Array<{ state: string | null; count: bigint }>>`
        SELECT state, count(*)::bigint AS count
        FROM pg_stat_activity
        WHERE datname = current_database()
        GROUP BY state
      `,
      prisma.$queryRaw<Array<{ max_connections: string }>>`SHOW max_connections`,
    ]);

    let active = 0;
    let idle = 0;
    let total = 0;
    for (const row of activityRows) {
      const c = Number(row.count);
      total += c;
      if (row.state === 'active') active += c;
      else if (row.state === 'idle') idle += c;
    }

    return {
      status: 'available',
      activeConnections: active,
      idleConnections: idle,
      totalConnections: total,
      maxConnections: Number(maxRows[0]?.max_connections ?? 100),
    };
  } catch {
    return {
      status: 'unavailable',
      activeConnections: 0,
      idleConnections: 0,
      totalConnections: 0,
      maxConnections: 0,
    };
  }
}

export async function checkDatabaseHealth(): Promise<{ ok: boolean; latencyMs: number }> {
  const startedAt = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return {
      ok: true,
      latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  } catch {
    return {
      ok: false,
      latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
