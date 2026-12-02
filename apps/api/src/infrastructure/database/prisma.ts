import { PrismaClient } from '@prisma/client';
import { faultRuntime, withSpan } from '@opspulse/telemetry';
import { getConfig } from '../../config/env.js';
import { apiMetrics, recordActiveRequestStage } from '../telemetry/telemetry.js';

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
        }
      },
    },
  });

  return extended as unknown as PrismaClient;
}

export const prisma: PrismaClient = createInstrumentedPrisma();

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
