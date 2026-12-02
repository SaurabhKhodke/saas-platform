import type { AppConfig } from '@opspulse/config';
import {
  DEFAULT_PERSONA_MIX,
  DEFAULT_SCENARIO_MIX,
  REDIS_SIMULATION_KEYS,
  type SimulationPersona,
  type SimulationScenario,
  type SimulationTrafficProfile,
} from '@opspulse/shared-types';
import { getServiceMetrics } from '@opspulse/telemetry';
import type { Redis } from 'ioredis';
import { simulatorLogger } from './logger.js';
import { prisma } from './prisma.js';
import { assertRunSafetyConstraints } from './safety.js';
import {
  runCustomerJourney,
  type ExecutedRequestTelemetry,
} from './scenario-runner.js';
import {
  ensureSyntheticTenants,
  SimulatorSessionPool,
} from './synthetic-tenants.js';
import {
  AdaptiveRateController,
  computeTargetRpsAtElapsed,
  pickWeightedKey,
} from './traffic-profiles.js';

const MAX_LATENCY_RESERVOIR = 10_000;
const MAX_PERSISTED_REQUEST_SAMPLES = 80;

export interface LatencySummaryStats {
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  achievedRps: number;
  errorCategories: Record<string, number>;
}

export function summarizeLatencies(
  samples: readonly number[],
  totalCount: number,
  elapsedMs: number,
  errorCategories: Record<string, number>,
): LatencySummaryStats {
  if (samples.length === 0) {
    return {
      minMs: 0,
      avgMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      achievedRps: 0,
      errorCategories,
    };
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, val) => acc + val, 0);
  const pct = (p: number) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx] ?? 0;
  };
  const elapsedSec = Math.max(0.25, elapsedMs / 1000);

  return {
    minMs: sorted[0] ?? 0,
    avgMs: Math.round((sum / sorted.length) * 10) / 10,
    p50Ms: pct(50),
    p95Ms: pct(95),
    p99Ms: pct(99),
    maxMs: sorted[sorted.length - 1] ?? 0,
    achievedRps: Math.round((totalCount / elapsedSec) * 10) / 10,
    errorCategories,
  };
}

interface ParsedRunConfig {
  tenantCount?: number;
  customerCount?: number;
  scenarioMix?: Partial<Record<SimulationScenario, number>>;
}

export interface ExecuteSimulationOptions {
  runId: string;
  config: AppConfig;
  redis?: Redis | null;
  externalAbortController?: AbortController;
}

export async function executeSimulationRun(
  options: ExecuteSimulationOptions,
): Promise<'COMPLETED' | 'CANCELLED' | 'FAILED' | 'SKIPPED'> {
  const { runId, config, redis } = options;

  const runRecord = await prisma.simulationRun.findUnique({
    where: { id: runId },
  });
  if (!runRecord) {
    return 'SKIPPED';
  }

  const claimed = await prisma.simulationRun.updateMany({
    where: {
      id: runId,
      status: { in: ['QUEUED', 'VALIDATING', 'CREATED'] },
    },
    data: {
      status: 'RUNNING',
      startedAt: new Date(),
    },
  });
  if (claimed.count === 0) {
    return 'SKIPPED';
  }

  const runConfigObj = (runRecord.config ?? {}) as ParsedRunConfig;
  const abortController = options.externalAbortController ?? new AbortController();
  const startedAtMs = Date.now();
  let cancellationReason: string | null = null;
  let completedByDeadline = false;

  const triggerCancel = (reason: string) => {
    if (!cancellationReason && !completedByDeadline) {
      cancellationReason = reason;
    }
    if (!abortController.signal.aborted) {
      abortController.abort();
    }
  };

  let targetBaseUrl: string;
  try {
    const safe = assertRunSafetyConstraints(config, {
      virtualUsers: runRecord.virtualUsers,
      targetRps: runRecord.targetRps,
      durationSeconds: runRecord.durationSeconds,
      environment: runRecord.environment,
    });
    targetBaseUrl = safe.targetBaseUrl;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Simulation safety check failed';
    await prisma.simulationRun.update({
      where: { id: runId },
      data: {
        status: 'FAILED',
        stopReason: message.slice(0, 240),
        endedAt: new Date(),
      },
    });
    simulatorLogger.error({ runId, reason: message }, 'Simulation run rejected by worker safety check');
    return 'FAILED';
  }

  let attemptedCount = 0;
  let succeededCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  const latencies: number[] = [];
  const sampledRequests: ExecutedRequestTelemetry[] = [];
  const errorCategories: Record<string, number> = {};
  const simMetrics = getServiceMetrics('opspulse-simulator');

  const recordTelemetry = (item: ExecutedRequestTelemetry) => {
    attemptedCount += 1;
    simMetrics.recordWorkerOperation({
      component: 'simulator',
      queue: item.persona,
      outcome:
        item.outcome === 'SUCCESS'
          ? 'success'
          : item.outcome === 'CANCELLED'
            ? 'duplicate'
            : 'failed',
      durationMs: item.durationMs,
    });
    if (item.outcome === 'SUCCESS') {
      succeededCount += 1;
    } else if (item.outcome === 'CANCELLED') {
      cancelledCount += 1;
    } else {
      failedCount += 1;
      const cat = item.errorCategory ?? 'UNKNOWN';
      errorCategories[cat] = (errorCategories[cat] ?? 0) + 1;
    }

    if (latencies.length < MAX_LATENCY_RESERVOIR) {
      latencies.push(item.durationMs);
    } else {
      const replaceIdx = Math.floor(Math.random() * attemptedCount);
      if (replaceIdx < MAX_LATENCY_RESERVOIR) {
        latencies[replaceIdx] = item.durationMs;
      }
    }

    if (sampledRequests.length < MAX_PERSISTED_REQUEST_SAMPLES) {
      sampledRequests.push(item);
    } else {
      const replaceIdx = Math.floor(Math.random() * attemptedCount);
      if (replaceIdx < MAX_PERSISTED_REQUEST_SAMPLES) {
        sampledRequests[replaceIdx] = item;
      }
    }
  };

  const deadlineTimer = setTimeout(() => {
    completedByDeadline = true;
    if (!abortController.signal.aborted) {
      abortController.abort();
    }
  }, runRecord.durationSeconds * 1000);

  const checkControlFlags = async () => {
    if (abortController.signal.aborted) return;

    if (config.SIMULATION_GLOBAL_KILL_SWITCH) {
      triggerCancel('Emergency global kill switch active in configuration');
      return;
    }

    if (redis) {
      try {
        const [cancelRaw, killRaw] = await Promise.all([
          redis.get(REDIS_SIMULATION_KEYS.cancelRunKey(runId)),
          redis.get(REDIS_SIMULATION_KEYS.KILL_SWITCH),
        ]);
        if (cancelRaw) {
          const parsed = JSON.parse(cancelRaw) as { reason?: string };
          triggerCancel(parsed.reason ?? 'Stop signal received from Super Admin');
          return;
        }
        if (killRaw) {
          const parsed = JSON.parse(killRaw) as { active?: boolean; reason?: string };
          if (parsed.active) {
            triggerCancel(parsed.reason ?? 'Emergency global kill switch activated');
            return;
          }
        }
      } catch {
        // Fallback cleanly to PostgreSQL status check below
      }
    }

    try {
      const latest = await prisma.simulationRun.findUnique({
        where: { id: runId },
        select: { status: true, stopReason: true },
      });
      if (latest && (latest.status === 'STOPPING' || latest.status === 'CANCELLED')) {
        triggerCancel(latest.stopReason ?? 'Stopped via Platform Control Center');
      }
    } catch {
      // Best-effort status check
    }
  };

  const flushProgress = async () => {
    try {
      const summary = summarizeLatencies(
        latencies,
        attemptedCount,
        Date.now() - startedAtMs,
        errorCategories,
      );
      await prisma.simulationRun.update({
        where: { id: runId },
        data: {
          attemptedCount,
          succeededCount,
          failedCount,
          cancelledCount,
          latencySummary: summary as unknown as Record<string, never>,
        },
      });
    } catch {
      // Transient progress write errors are non-fatal
    }
  };

  const monitorInterval = setInterval(() => {
    void checkControlFlags();
    void flushProgress();
  }, 1000);

  try {
    await checkControlFlags();
    if (abortController.signal.aborted) {
      throw new Error('Cancelled before scenario warmup');
    }

    const tenantCount = Math.min(
      config.SIMULATION_MAX_TENANTS,
      Math.max(1, runConfigObj.tenantCount ?? 2),
    );
    const customerCount = Math.min(
      config.SIMULATION_MAX_CUSTOMERS,
      Math.max(1, runConfigObj.customerCount ?? 20),
    );

    const syntheticTenants = await ensureSyntheticTenants({
      tenantCount,
      customerCount,
    });

    if (syntheticTenants.length === 0) {
      throw new Error('Failed to provision synthetic tenants');
    }

    const sessionPool = new SimulatorSessionPool(
      targetBaseUrl,
      config.simulationAllowedHosts,
    );

    // Warm up primary synthetic tenant admin session once before opening concurrent VUs
    await sessionPool.getAccessToken(
      syntheticTenants[0]!.admin.email,
      abortController.signal,
      runId,
    );

    const personaWeights = (runRecord.personaMix ??
      DEFAULT_PERSONA_MIX) as Partial<Record<SimulationPersona, number>>;
    const scenarioWeights = (runConfigObj.scenarioMix ??
      (runRecord.scenario === 'mixed_production'
        ? DEFAULT_SCENARIO_MIX
        : { [runRecord.scenario]: 100 })) as Partial<Record<SimulationScenario, number>>;

    const rateController = new AdaptiveRateController(() =>
      computeTargetRpsAtElapsed({
        profile: runRecord.trafficProfile as SimulationTrafficProfile,
        targetRps: runRecord.targetRps,
        rampUpSeconds: runRecord.rampUpSeconds,
        durationSeconds: runRecord.durationSeconds,
        elapsedSeconds: (Date.now() - startedAtMs) / 1000,
      }),
    );

    const boundedConcurrency = Math.min(
      runRecord.virtualUsers,
      config.SIMULATION_MAX_CONCURRENCY,
    );

    simulatorLogger.info(
      {
        runId,
        name: runRecord.name,
        profile: runRecord.trafficProfile,
        virtualUsers: boundedConcurrency,
        targetRps: runRecord.targetRps,
        durationSeconds: runRecord.durationSeconds,
        tenantCount: syntheticTenants.length,
        targetBaseUrl,
      },
      'Executing customer simulation workload',
    );

    const vuWorkers: Array<Promise<void>> = [];
    for (let vuIdx = 0; vuIdx < boundedConcurrency; vuIdx++) {
      const tenantCtx = syntheticTenants[vuIdx % syntheticTenants.length]!;
      const actorId = `${runId.slice(0, 8)}-vu-${vuIdx + 1}`;
      vuWorkers.push(
        (async () => {
          while (!abortController.signal.aborted) {
            const persona = pickWeightedKey<SimulationPersona>(
              personaWeights,
              'normal_customer',
            );
            const scenario = pickWeightedKey<SimulationScenario>(
              scenarioWeights,
              'ticket_lifecycle',
            );
            await runCustomerJourney({
              simulationRunId: runId,
              tenantContext: tenantCtx,
              persona,
              scenario,
              actorId,
              targetBaseUrl,
              allowedHosts: config.simulationAllowedHosts,
              sessionPool,
              signal: abortController.signal,
              acquirePermit: () => rateController.waitForPermit(abortController.signal),
              onRecord: recordTelemetry,
            });
          }
        })(),
      );
    }

    await Promise.all(vuWorkers);

    const finalSummary = summarizeLatencies(
      latencies,
      attemptedCount,
      Date.now() - startedAtMs,
      errorCategories,
    );
    const wasCancelled = Boolean(cancellationReason) && !completedByDeadline;
    const finalStatus = wasCancelled ? 'CANCELLED' : 'COMPLETED';
    const stopReason = wasCancelled
      ? cancellationReason
      : `Completed configured duration (${runRecord.durationSeconds}s)`;

    await prisma.$transaction(async (tx) => {
      if (sampledRequests.length > 0) {
        await tx.simulationRequest.createMany({
          data: sampledRequests.map((item) => ({
            simulationRunId: item.simulationRunId,
            tenantId: item.tenantId,
            requestId: item.requestId,
            correlationId: item.correlationId,
            traceId: item.traceId,
            persona: item.persona,
            scenarioStep: item.scenarioStep,
            method: item.method,
            routeTemplate: item.routeTemplate,
            statusCode: item.statusCode,
            durationMs: item.durationMs,
            outcome: item.outcome,
            errorCategory: item.errorCategory ?? null,
            isSeededDemo: false,
            occurredAt: item.occurredAt,
          })),
        });
      }

      await tx.simulationRun.update({
        where: { id: runId },
        data: {
          status: finalStatus,
          attemptedCount,
          succeededCount,
          failedCount,
          cancelledCount,
          latencySummary: finalSummary as unknown as Record<string, never>,
          stopReason: stopReason?.slice(0, 240) ?? null,
          endedAt: new Date(),
        },
      });
    });

    simulatorLogger.info(
      {
        runId,
        finalStatus,
        attemptedCount,
        succeededCount,
        failedCount,
        cancelledCount,
        p95Ms: finalSummary.p95Ms,
      },
      'Simulation run finished',
    );

    return finalStatus;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected simulation error';
    const finalStatus = cancellationReason ? 'CANCELLED' : 'FAILED';
    const finalSummary = summarizeLatencies(
      latencies,
      attemptedCount,
      Date.now() - startedAtMs,
      errorCategories,
    );

    await prisma.simulationRun
      .update({
        where: { id: runId },
        data: {
          status: finalStatus,
          attemptedCount,
          succeededCount,
          failedCount,
          cancelledCount,
          latencySummary: finalSummary as unknown as Record<string, never>,
          stopReason: (cancellationReason ?? message).slice(0, 240),
          endedAt: new Date(),
        },
      })
      .catch(() => undefined);

    if (finalStatus === 'FAILED') {
      simulatorLogger.error({ runId, err: message }, 'Simulation run failed');
    }
    return finalStatus;
  } finally {
    clearTimeout(deadlineTimer);
    clearInterval(monitorInterval);
  }
}
