import { randomUUID } from 'node:crypto';
import { evaluateFaultInjectionSafety } from '@opspulse/config';
import {
  FAULT_EXPERIMENT_CATALOG,
  type FaultExperimentCatalogItem,
  type FaultExperimentKey,
} from '@opspulse/shared-types';
import { faultRuntime, publishLiveTelemetryEvent } from '@opspulse/telemetry';
import type {
  FaultKillSwitchInput,
  StartFaultExperimentInput,
} from '@opspulse/validation';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { getConfig } from '../../config/env.js';
import { ensureCacheRedisConnected } from '../../infrastructure/cache/redis.js';
import { apiMetrics } from '../../infrastructure/telemetry/telemetry.js';
import {
  faultExperimentsControl,
  type FaultMetricSnapshot,
} from './fault-experiments.control.js';
import { faultExperimentsRepository } from './fault-experiments.repository.js';

function getCatalogItem(experimentKey: string): FaultExperimentCatalogItem {
  const found = FAULT_EXPERIMENT_CATALOG.find((item) => item.key === experimentKey);
  if (!found) {
    throw new NotFoundError(`Unknown fault experiment "${experimentKey}".`, 'FAULT_EXPERIMENT_UNKNOWN');
  }
  return found;
}

function resolveValidatedParameters(
  catalogItem: FaultExperimentCatalogItem,
  rawParams?: Record<string, unknown>,
): Record<string, unknown> {
  const input = rawParams ?? {};
  const resolved: Record<string, unknown> = {};
  const violations: Array<{ field: string; message: string }> = [];

  for (const paramDef of catalogItem.parameters) {
    const rawVal = input[paramDef.key];
    if (rawVal === undefined) {
      resolved[paramDef.key] = paramDef.defaultValue;
      continue;
    }

    if (paramDef.type === 'number') {
      const numeric = Number(rawVal);
      if (!Number.isFinite(numeric)) {
        violations.push({
          field: `parameters.${paramDef.key}`,
          message: `${paramDef.label} must be a valid number.`,
        });
        continue;
      }
      const rounded = Math.round(numeric);
      if (paramDef.min !== undefined && rounded < paramDef.min) {
        violations.push({
          field: `parameters.${paramDef.key}`,
          message: `${paramDef.label} (${rounded}) is below minimum (${paramDef.min}).`,
        });
        continue;
      }
      if (paramDef.max !== undefined && rounded > paramDef.max) {
        violations.push({
          field: `parameters.${paramDef.key}`,
          message: `${paramDef.label} (${rounded}) exceeds server cap (${paramDef.max}).`,
        });
        continue;
      }
      resolved[paramDef.key] = rounded;
      continue;
    }

    if (paramDef.type === 'select') {
      const strVal = String(rawVal);
      const allowedValues = (paramDef.options ?? []).map((opt) => opt.value);
      if (!allowedValues.includes(strVal)) {
        violations.push({
          field: `parameters.${paramDef.key}`,
          message: `${paramDef.label} must be one of: ${allowedValues.join(', ')}.`,
        });
        continue;
      }
      resolved[paramDef.key] = strVal;
    }
  }

  if (violations.length > 0) {
    throw new ValidationError('Invalid fault experiment parameters.', violations);
  }

  return resolved;
}

function buildRecoveryEvaluation(params: {
  experimentKey: string;
  baseline: FaultMetricSnapshot | null;
  post: FaultMetricSnapshot;
  terminationMode: 'MANUAL_STOP' | 'EXPIRED' | 'KILL_SWITCH' | 'POST_VERIFY';
}) {
  const faultCleared = faultRuntime.getActiveFault(params.experimentKey as FaultExperimentKey) === null;
  const baseline = params.baseline;
  const cacheErrorDelta = baseline ? Math.max(0, params.post.cacheErrors - baseline.cacheErrors) : 0;
  const notifSentDelta = baseline
    ? Math.max(0, params.post.notificationsSent - baseline.notificationsSent)
    : 0;
  const notifFailedDelta = baseline
    ? Math.max(0, params.post.notificationsFailed - baseline.notificationsFailed)
    : 0;
  const outboxPublishedDelta = baseline
    ? Math.max(0, params.post.outboxPublished - baseline.outboxPublished)
    : 0;

  let summary = faultCleared
    ? 'Active fault neutralized from runtime state; system API health preserved.'
    : 'Fault clearance verification pending runtime sync.';

  if (faultCleared) {
    if (params.experimentKey === 'bullmq_worker_paused') {
      summary =
        params.post.bullmqWaiting === 0
          ? 'BullMQ worker resumed and waiting notification/SLA queue drained cleanly to 0.'
          : `BullMQ worker resumed (${params.post.bullmqWaiting} waiting jobs draining). Re-verify in a few seconds after drain completes.`;
    } else if (params.experimentKey === 'redis_cache_unavailable') {
      summary = `Redis cache-aside fallback active during drill (${cacheErrorDelta} cache fallbacks/errors recorded); PostgreSQL served traffic continuously.`;
    } else if (params.experimentKey === 'notification_provider_degraded') {
      summary = `Notification degradation cleared (sent delta: ${notifSentDelta}, failed delta: ${notifFailedDelta}); API remained unaffected.`;
    } else if (params.experimentKey === 'rabbitmq_consumer_paused') {
      summary = `RabbitMQ consumer resumed (outbox published delta: ${outboxPublishedDelta}, outbox pending: ${params.post.outboxPending}).`;
    } else if (params.experimentKey === 'kafka_consumer_paused') {
      summary = `Kafka analytics consumer resumed cleanly (projected events: ${params.post.kafkaProjectedEvents}).`;
    } else if (
      params.experimentKey === 'artificial_api_latency' ||
      params.experimentKey === 'db_query_delay'
    ) {
      summary = `Injected latency cleared cleanly (current p95=${params.post.apiP95Ms}ms, error rate=${params.post.apiErrorRatePercent}%).`;
    } else if (params.experimentKey === 'partial_message_failure') {
      summary = `Partial failure rule cleared cleanly; RabbitMQ operational queues resumed normal acknowledgement.`;
    }
  }

  return {
    passed: faultCleared && params.post.apiErrorRatePercent < 50,
    faultCleared,
    terminationMode: params.terminationMode,
    verifiedAt: new Date().toISOString(),
    summary,
    deltas: {
      cacheErrors: cacheErrorDelta,
      notificationsSent: notifSentDelta,
      notificationsFailed: notifFailedDelta,
      outboxPublished: outboxPublishedDelta,
      outboxPendingCurrent: params.post.outboxPending,
      bullmqWaitingCurrent: params.post.bullmqWaiting,
      apiP95MsCurrent: params.post.apiP95Ms,
    },
  };
}

let expiryMonitorTimer: NodeJS.Timeout | null = null;
let sweeping = false;

export const faultExperimentsService = {
  async sweepExpiredRuns(): Promise<number> {
    if (sweeping) return 0;
    sweeping = true;
    try {
      const now = new Date();
      const expiredRuns = await faultExperimentsRepository.findExpiredActiveRuns(now);
      if (expiredRuns.length === 0) {
        return 0;
      }

      const postSnapshot = await faultExperimentsControl.captureMetricSnapshot();
      for (const run of expiredRuns) {
        await faultExperimentsControl.deactivateFault(run.id);
        const prevSummary =
          typeof run.resultSummary === 'object' && run.resultSummary !== null
            ? (run.resultSummary as Record<string, unknown>)
            : {};
        const baseline =
          (prevSummary.baseline as FaultMetricSnapshot | undefined) ?? null;

        const recoveryCheck = buildRecoveryEvaluation({
          experimentKey: run.experimentKey,
          baseline,
          post: postSnapshot,
          terminationMode: 'EXPIRED',
        });

        await faultExperimentsRepository.completeRun({
          runId: run.id,
          finalStatus: 'EXPIRED',
          actorUserId: null,
          abortReason: 'Automatic duration expiry reached',
          endedAt: now,
          resultSummary: {
            ...prevSummary,
            terminationMode: 'EXPIRED',
            postExperiment: postSnapshot,
            recoveryCheck,
          },
          auditAction: 'fault.experiment_expired',
          auditSummary: `Auto-expired fault experiment "${run.name}" after ${run.durationSeconds}s duration limit`,
        });
      }

      const remainingActive = await faultExperimentsRepository.findActiveRuns();
      await faultExperimentsControl.syncActiveFaultsFromDb(remainingActive);
      return expiredRuns.length;
    } catch (err) {
      logger.warn({ err }, 'Fault experiment expiry sweep encountered an error');
      return 0;
    } finally {
      sweeping = false;
    }
  },

  async getEffectiveConfig() {
    const config = getConfig();
    const safety = evaluateFaultInjectionSafety(config);
    const [killSwitch, activeRunCount] = await Promise.all([
      faultExperimentsControl.getKillSwitchState(),
      faultExperimentsRepository.countActiveRuns(),
    ]);

    return {
      enabled: config.FAULT_INJECTION_ENABLED,
      allowed: safety.allowed && !killSwitch.active,
      blockReason: killSwitch.active
        ? `Kill switch active: ${killSwitch.reason ?? 'Emergency fault lock engaged'}`
        : safety.reason ?? null,
      environment: config.DEPLOY_ENVIRONMENT,
      allowedEnvironments: config.faultInjectionAllowedEnvironments,
      limits: {
        maxDurationSeconds: config.FAULT_INJECTION_MAX_DURATION_SECONDS,
        maxActiveRuns: config.FAULT_INJECTION_MAX_ACTIVE_RUNS,
      },
      killSwitch,
      activeRunCount,
    };
  },

  async getCatalogAndState() {
    await this.sweepExpiredRuns();
    const [runs, config, activeRuns] = await Promise.all([
      faultExperimentsRepository.listRuns(30),
      this.getEffectiveConfig(),
      faultExperimentsRepository.findActiveRuns(),
    ]);
    await faultExperimentsControl.syncActiveFaultsFromDb(activeRuns);

    return {
      config,
      catalog: FAULT_EXPERIMENT_CATALOG,
      activeFaults: faultRuntime.getActiveFaults(),
      runs,
    };
  },

  async listRuns() {
    await this.sweepExpiredRuns();
    const [runs, config, activeRuns] = await Promise.all([
      faultExperimentsRepository.listRuns(40),
      this.getEffectiveConfig(),
      faultExperimentsRepository.findActiveRuns(),
    ]);
    await faultExperimentsControl.syncActiveFaultsFromDb(activeRuns);

    return {
      config,
      activeFaults: faultRuntime.getActiveFaults(),
      runs,
    };
  },

  async getRunDetail(runId: string) {
    await this.sweepExpiredRuns();
    const run = await faultExperimentsRepository.findById(runId);
    if (!run) {
      throw new NotFoundError('Fault experiment run not found.');
    }
    const audits = await faultExperimentsRepository.listRunAudits(runId);
    return { run, audits };
  },

  async startExperiment(params: {
    experimentKey: string;
    actorUserId: string;
    input: StartFaultExperimentInput;
    requestId?: string;
  }) {
    const config = getConfig();
    const catalogItem = getCatalogItem(params.experimentKey);

    const safety = evaluateFaultInjectionSafety(config);
    if (!safety.allowed) {
      await faultExperimentsRepository.recordRejectedAttempt({
        actorUserId: params.actorUserId,
        experimentKey: catalogItem.key,
        environment: config.DEPLOY_ENVIRONMENT,
        reason: safety.reason ?? 'Fault injection is not permitted in this environment.',
        requestId: params.requestId,
      });
      throw new ForbiddenError(
        safety.reason ?? 'Fault injection is disabled in this environment.',
        'FAULT_INJECTION_NOT_ALLOWED',
      );
    }

    const deployEnv = config.DEPLOY_ENVIRONMENT.toLowerCase();
    if (!catalogItem.supportedEnvironments.includes(deployEnv as 'local' | 'staging')) {
      const reason = `Experiment "${catalogItem.key}" does not support environment "${config.DEPLOY_ENVIRONMENT}".`;
      await faultExperimentsRepository.recordRejectedAttempt({
        actorUserId: params.actorUserId,
        experimentKey: catalogItem.key,
        environment: config.DEPLOY_ENVIRONMENT,
        reason,
        requestId: params.requestId,
      });
      throw new ForbiddenError(reason, 'FAULT_EXPERIMENT_ENV_UNSUPPORTED');
    }

    const killSwitch = await faultExperimentsControl.getKillSwitchState();
    if (killSwitch.active) {
      const reason = `Emergency fault kill switch is active (${killSwitch.reason ?? 'No reason provided'}).`;
      await faultExperimentsRepository.recordRejectedAttempt({
        actorUserId: params.actorUserId,
        experimentKey: catalogItem.key,
        environment: config.DEPLOY_ENVIRONMENT,
        reason,
        requestId: params.requestId,
      });
      throw new ForbiddenError(reason, 'FAULT_INJECTION_KILL_SWITCH_ACTIVE');
    }

    const effectiveMaxDuration = Math.min(
      catalogItem.maxDurationSeconds,
      config.FAULT_INJECTION_MAX_DURATION_SECONDS,
    );
    const requestedDuration = params.input.durationSeconds ?? Math.min(
      catalogItem.defaultDurationSeconds,
      effectiveMaxDuration,
    );

    if (requestedDuration > effectiveMaxDuration) {
      throw new ValidationError(
        `Requested duration (${requestedDuration}s) exceeds maximum allowed (${effectiveMaxDuration}s).`,
        [
          {
            field: 'durationSeconds',
            message: `Duration cannot exceed ${effectiveMaxDuration} seconds for "${catalogItem.name}".`,
          },
        ],
      );
    }

    const validatedParams = resolveValidatedParameters(
      catalogItem,
      params.input.parameters as Record<string, unknown> | undefined,
    );

    const simulationRunId = params.input.simulationRunId ?? null;
    if (simulationRunId) {
      const simExists = await faultExperimentsRepository.verifySimulationExists(simulationRunId);
      if (!simExists) {
        throw new NotFoundError('Referenced simulation run was not found.');
      }
    }

    await this.sweepExpiredRuns();
    const activeRuns = await faultExperimentsRepository.findActiveRuns();

    if (activeRuns.some((r) => r.experimentKey === catalogItem.key)) {
      throw new ConflictError(
        `Experiment "${catalogItem.name}" is already active. Stop or wait for expiry before re-running.`,
        'FAULT_EXPERIMENT_ALREADY_RUNNING',
      );
    }

    if (activeRuns.length >= config.FAULT_INJECTION_MAX_ACTIVE_RUNS) {
      throw new ConflictError(
        `Maximum concurrent fault experiments reached (${config.FAULT_INJECTION_MAX_ACTIVE_RUNS}). Stop an active run first.`,
        'FAULT_ACTIVE_LIMIT_REACHED',
      );
    }

    const baselineSnapshot = await faultExperimentsControl.captureMetricSnapshot();
    const startedAt = new Date();
    const expiresAt = new Date(startedAt.getTime() + requestedDuration * 1000);

    const run = await faultExperimentsRepository.createActiveRun({
      experimentKey: catalogItem.key,
      name: catalogItem.name,
      hypothesis: params.input.hypothesis ?? catalogItem.hypothesisTemplate,
      environment: config.DEPLOY_ENVIRONMENT,
      actorUserId: params.actorUserId,
      simulationRunId,
      targetComponent: catalogItem.targetComponent,
      durationSeconds: requestedDuration,
      maxDurationSeconds: effectiveMaxDuration,
      parameters: validatedParams,
      baselineSnapshot: baselineSnapshot as unknown as Record<string, unknown>,
      startedAt,
      expiresAt,
      requestId: params.requestId,
    });

    await faultExperimentsControl.activateFault({
      runId: run.id,
      experimentKey: catalogItem.key,
      environment: config.DEPLOY_ENVIRONMENT,
      targetComponent: catalogItem.targetComponent,
      parameters: validatedParams,
      startedAt: startedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });

    apiMetrics.recordFaultInjection(catalogItem.key);
    const redis = await ensureCacheRedisConnected().catch(() => null);
    void publishLiveTelemetryEvent(
      {
        id: randomUUID(),
        traceId: randomUUID().replace(/-/g, ''),
        requestId: params.requestId ?? run.id,
        correlationId: `fault-${run.id.slice(0, 8)}`,
        ...(simulationRunId ? { simulationRunId } : {}),
        timestamp: startedAt.toISOString(),
        component: 'api',
        stage: `fault.started.${catalogItem.key}`,
        routeTemplate: `/api/v1/platform/fault-experiments/${catalogItem.key}/start`,
        tenantRef: 'platform',
        statusCode: 201,
        outcome: 'SUCCESS',
        durationMs: 1,
        brokerOrQueue: catalogItem.targetComponent,
      },
      redis,
    );

    return run;
  },

  async stopExperiment(params: {
    runId: string;
    actorUserId: string;
    reason?: string;
    requestId?: string;
  }) {
    const existing = await faultExperimentsRepository.findById(params.runId);
    if (!existing) {
      throw new NotFoundError('Fault experiment run not found.');
    }

    // Recovery-first ordering: always remove active fault from runtime immediately
    await faultExperimentsControl.deactivateFault(existing.id);

    if (
      existing.status === 'COMPLETED' ||
      existing.status === 'EXPIRED' ||
      existing.status === 'FAILED' ||
      existing.status === 'REJECTED'
    ) {
      throw new ConflictError(
        `Fault experiment is already in terminal state (${existing.status}).`,
        'FAULT_EXPERIMENT_ALREADY_FINISHED',
      );
    }

    const now = new Date();
    const postSnapshot = await faultExperimentsControl.captureMetricSnapshot();
    const prevSummary =
      typeof existing.resultSummary === 'object' && existing.resultSummary !== null
        ? (existing.resultSummary as Record<string, unknown>)
        : {};
    const baseline = (prevSummary.baseline as FaultMetricSnapshot | undefined) ?? null;

    const recoveryCheck = buildRecoveryEvaluation({
      experimentKey: existing.experimentKey,
      baseline,
      post: postSnapshot,
      terminationMode: 'MANUAL_STOP',
    });

    const reasonText = params.reason ?? 'Stopped manually by Platform Super Admin';
    const updated = await faultExperimentsRepository.completeRun({
      runId: existing.id,
      finalStatus: 'COMPLETED',
      actorUserId: params.actorUserId,
      abortReason: reasonText,
      endedAt: now,
      resultSummary: {
        ...prevSummary,
        terminationMode: 'MANUAL_STOP',
        postExperiment: postSnapshot,
        recoveryCheck,
      },
      auditAction: 'fault.experiment_stopped',
      auditSummary: `Stopped fault experiment "${existing.name}": ${reasonText}`,
      requestId: params.requestId,
    });

    const redis = await ensureCacheRedisConnected().catch(() => null);
    void publishLiveTelemetryEvent(
      {
        id: randomUUID(),
        traceId: randomUUID().replace(/-/g, ''),
        requestId: params.requestId ?? existing.id,
        correlationId: `fault-${existing.id.slice(0, 8)}`,
        timestamp: now.toISOString(),
        component: 'api',
        stage: `fault.stopped.${existing.experimentKey}`,
        routeTemplate: `/api/v1/platform/fault-experiments/${existing.id}/stop`,
        tenantRef: 'platform',
        statusCode: 200,
        outcome: 'SUCCESS',
        durationMs: 1,
        brokerOrQueue: existing.targetComponent,
      },
      redis,
    );

    return updated;
  },

  async verifyRecovery(params: {
    runId: string;
    actorUserId: string;
    requestId?: string;
  }) {
    await this.sweepExpiredRuns();
    const existing = await faultExperimentsRepository.findById(params.runId);
    if (!existing) {
      throw new NotFoundError('Fault experiment run not found.');
    }

    await faultExperimentsControl.deactivateFault(existing.id);

    const postSnapshot = await faultExperimentsControl.captureMetricSnapshot();
    const prevSummary =
      typeof existing.resultSummary === 'object' && existing.resultSummary !== null
        ? (existing.resultSummary as Record<string, unknown>)
        : {};
    const baseline = (prevSummary.baseline as FaultMetricSnapshot | undefined) ?? null;

    const recoveryCheck = buildRecoveryEvaluation({
      experimentKey: existing.experimentKey,
      baseline,
      post: postSnapshot,
      terminationMode: 'POST_VERIFY',
    });

    return faultExperimentsRepository.updateRecoveryVerification({
      runId: existing.id,
      actorUserId: params.actorUserId,
      resultSummary: {
        ...prevSummary,
        postExperiment: postSnapshot,
        recoveryCheck,
      },
      summaryText: `Verified post-experiment recovery for "${existing.name}": ${recoveryCheck.summary}`,
      requestId: params.requestId,
    });
  },

  async setKillSwitch(params: {
    actorUserId: string;
    input: FaultKillSwitchInput;
    requestId?: string;
  }) {
    const config = getConfig();
    if (!params.input.active && config.FAULT_INJECTION_GLOBAL_KILL_SWITCH) {
      throw new ConflictError(
        'Cannot clear fault kill switch via API while FAULT_INJECTION_GLOBAL_KILL_SWITCH=true is enforced in server environment configuration.',
        'KILL_SWITCH_LOCKED_BY_ENV',
      );
    }

    const reason =
      params.input.reason ??
      (params.input.active
        ? 'Emergency fault kill switch activated by Super Admin'
        : 'Emergency fault kill switch cleared by Super Admin');

    await faultExperimentsControl.setKillSwitchState(params.input.active, reason);
    const postSnapshot = await faultExperimentsControl.captureMetricSnapshot();

    const { stoppedCount } = await faultExperimentsRepository.stopAllActiveForKillSwitch({
      actorUserId: params.actorUserId,
      active: params.input.active,
      reason,
      postSnapshot: postSnapshot as unknown as Record<string, unknown>,
      requestId: params.requestId,
    });

    const killSwitch = await faultExperimentsControl.getKillSwitchState();
    return {
      killSwitch,
      stoppedActiveRuns: stoppedCount,
      activeFaults: faultRuntime.getActiveFaults(),
    };
  },

  startExpiryMonitor(): void {
    if (expiryMonitorTimer) return;
    expiryMonitorTimer = setInterval(() => {
      void this.sweepExpiredRuns();
    }, 1000);
    expiryMonitorTimer.unref();
  },

  stopExpiryMonitor(): void {
    if (!expiryMonitorTimer) return;
    clearInterval(expiryMonitorTimer);
    expiryMonitorTimer = null;
  },
};
