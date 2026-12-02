import { evaluateSimulationSafety } from '@opspulse/config';
import {
  DEFAULT_PERSONA_MIX,
  DEFAULT_SCENARIO_MIX,
  SIMULATION_PERSONA_CATALOG,
  SIMULATION_PROFILE_CATALOG,
  SIMULATION_SCENARIO_CATALOG,
  SIMULATION_SCENARIOS,
  type ScenarioMix,
} from '@opspulse/shared-types';
import type {
  CreateSimulationInput,
  KillSwitchInput,
} from '@opspulse/validation';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../common/errors.js';
import { getConfig } from '../../config/env.js';
import { getSimulatorHeartbeat } from '../../infrastructure/cache/redis.js';
import { simulationsControl } from './simulations.control.js';
import { simulationsRepository } from './simulations.repository.js';

function resolveEffectiveScenarioMix(input: CreateSimulationInput): ScenarioMix {
  if (input.scenarioMix) {
    return input.scenarioMix;
  }
  if (input.scenario === 'mixed_production') {
    return DEFAULT_SCENARIO_MIX;
  }

  const mix = Object.fromEntries(
    SIMULATION_SCENARIOS.map((key) => [key, key === input.scenario ? 100 : 0]),
  ) as ScenarioMix;
  return mix;
}

export const simulationsService = {
  async getEffectiveConfig() {
    const config = getConfig();
    const safety = evaluateSimulationSafety(config);
    const [killSwitch, activeRunCount, simulatorWorker] = await Promise.all([
      simulationsControl.getKillSwitchState(),
      simulationsRepository.countActiveRuns(),
      getSimulatorHeartbeat(),
    ]);

    return {
      enabled: config.SIMULATION_ENABLED,
      allowed: safety.allowed && !killSwitch.active,
      blockReason: killSwitch.active
        ? `Kill switch active: ${killSwitch.reason ?? 'Emergency stop engaged'}`
        : safety.reason ?? null,
      environment: config.DEPLOY_ENVIRONMENT,
      allowedEnvironments: config.simulationAllowedEnvironments,
      allowedHosts: config.simulationAllowedHosts,
      targetBaseUrl: safety.targetBaseUrl ?? config.API_BASE_URL,
      limits: {
        maxConcurrency: config.SIMULATION_MAX_CONCURRENCY,
        maxRps: config.SIMULATION_MAX_RPS,
        maxDurationSeconds: config.SIMULATION_MAX_DURATION_SECONDS,
        maxTenants: config.SIMULATION_MAX_TENANTS,
        maxCustomers: config.SIMULATION_MAX_CUSTOMERS,
        maxActiveRuns: config.SIMULATION_MAX_ACTIVE_RUNS,
      },
      killSwitch,
      activeRunCount,
      simulatorWorker,
      catalogs: {
        personas: SIMULATION_PERSONA_CATALOG,
        scenarios: SIMULATION_SCENARIO_CATALOG,
        trafficProfiles: SIMULATION_PROFILE_CATALOG,
        defaultPersonaMix: DEFAULT_PERSONA_MIX,
        defaultScenarioMix: DEFAULT_SCENARIO_MIX,
      },
    };
  },

  async listSimulations() {
    const [{ runs, faultExperiments }, effectiveConfig] = await Promise.all([
      simulationsRepository.listRunsAndExperiments(),
      this.getEffectiveConfig(),
    ]);

    return {
      runs,
      faultExperiments,
      config: effectiveConfig,
    };
  },

  async getSimulationById(runId: string) {
    const run = await simulationsRepository.findById(runId);
    if (!run) {
      throw new NotFoundError('Simulation run not found.');
    }
    return run;
  },

  async startSimulation(
    actorUserId: string,
    input: CreateSimulationInput,
    requestId?: string,
  ) {
    const config = getConfig();
    const safety = evaluateSimulationSafety(config);
    if (!safety.allowed || !safety.targetBaseUrl) {
      throw new ForbiddenError(
        safety.reason ?? 'Simulations are disabled in this environment.',
        'SIMULATION_NOT_ALLOWED',
      );
    }

    const killSwitch = await simulationsControl.getKillSwitchState();
    if (killSwitch.active) {
      throw new ForbiddenError(
        `Emergency global kill switch is active (${killSwitch.reason ?? 'No reason provided'}). Clear it before starting a new simulation.`,
        'SIMULATION_KILL_SWITCH_ACTIVE',
      );
    }

    const limitViolations: Array<{ field: string; message: string }> = [];
    if (input.virtualUsers > config.SIMULATION_MAX_CONCURRENCY) {
      limitViolations.push({
        field: 'virtualUsers',
        message: `Virtual users (${input.virtualUsers}) exceed server cap (${config.SIMULATION_MAX_CONCURRENCY}).`,
      });
    }
    if (input.targetRps > config.SIMULATION_MAX_RPS) {
      limitViolations.push({
        field: 'targetRps',
        message: `Target RPS (${input.targetRps}) exceeds server cap (${config.SIMULATION_MAX_RPS}).`,
      });
    }
    if (input.durationSeconds > config.SIMULATION_MAX_DURATION_SECONDS) {
      limitViolations.push({
        field: 'durationSeconds',
        message: `Duration (${input.durationSeconds}s) exceeds server cap (${config.SIMULATION_MAX_DURATION_SECONDS}s).`,
      });
    }
    if (input.tenantCount > config.SIMULATION_MAX_TENANTS) {
      limitViolations.push({
        field: 'tenantCount',
        message: `Tenant count (${input.tenantCount}) exceeds server cap (${config.SIMULATION_MAX_TENANTS}).`,
      });
    }
    if (input.customerCount > config.SIMULATION_MAX_CUSTOMERS) {
      limitViolations.push({
        field: 'customerCount',
        message: `Synthetic customer count (${input.customerCount}) exceeds server cap (${config.SIMULATION_MAX_CUSTOMERS}).`,
      });
    }

    if (limitViolations.length > 0) {
      throw new ValidationError(
        'Simulation request exceeds configured server safety limits.',
        limitViolations,
      );
    }

    const activeCount = await simulationsRepository.countActiveRuns();
    if (activeCount >= config.SIMULATION_MAX_ACTIVE_RUNS) {
      throw new ConflictError(
        `Maximum active simulation runs reached (${config.SIMULATION_MAX_ACTIVE_RUNS}). Wait for completion or stop the active run.`,
        'SIMULATION_ACTIVE_LIMIT_REACHED',
      );
    }

    const personaMix = input.personaMix ?? DEFAULT_PERSONA_MIX;
    const scenarioMix = resolveEffectiveScenarioMix(input);

    const run = await simulationsRepository.createQueuedRun({
      actorUserId,
      environment: config.DEPLOY_ENVIRONMENT,
      name: input.name,
      scenario: input.scenario,
      trafficProfile: input.trafficProfile,
      virtualUsers: input.virtualUsers,
      targetRps: input.targetRps,
      rampUpSeconds: input.rampUpSeconds,
      durationSeconds: input.durationSeconds,
      personaMix,
      config: {
        tenantCount: input.tenantCount,
        customerCount: input.customerCount,
        scenarioMix,
        targetBaseUrl: safety.targetBaseUrl,
        enforcedLimits: {
          maxConcurrency: config.SIMULATION_MAX_CONCURRENCY,
          maxRps: config.SIMULATION_MAX_RPS,
          maxDurationSeconds: config.SIMULATION_MAX_DURATION_SECONDS,
        },
      },
      requestId,
    });

    await simulationsControl.dispatchSimulationStart(run.id);
    return run;
  },

  async stopSimulation(
    runId: string,
    actorUserId: string,
    reason?: string,
    requestId?: string,
  ) {
    const existing = await simulationsRepository.findById(runId);
    if (!existing) {
      throw new NotFoundError('Simulation run not found.');
    }

    if (
      existing.status === 'COMPLETED' ||
      existing.status === 'FAILED' ||
      existing.status === 'CANCELLED'
    ) {
      throw new ConflictError(
        `Simulation run is already in terminal state (${existing.status}).`,
        'SIMULATION_ALREADY_FINISHED',
      );
    }

    const effectiveReason = reason ?? 'Stopped by Platform Super Admin';
    if (existing.status === 'STOPPING') {
      await simulationsControl.dispatchSimulationStop(runId, effectiveReason);
      return existing;
    }

    const updated = await simulationsRepository.markStoppingOrCancelled({
      runId,
      currentStatus: existing.status,
      actorUserId,
      reason: effectiveReason,
      requestId,
    });

    await simulationsControl.dispatchSimulationStop(runId, effectiveReason);
    return updated;
  },

  async setKillSwitch(
    actorUserId: string,
    input: KillSwitchInput,
    requestId?: string,
  ) {
    const config = getConfig();
    if (!input.active && config.SIMULATION_GLOBAL_KILL_SWITCH) {
      throw new ConflictError(
        'Cannot clear kill switch via API while SIMULATION_GLOBAL_KILL_SWITCH=true is enforced in server environment configuration.',
        'KILL_SWITCH_LOCKED_BY_ENV',
      );
    }

    const effectiveReason =
      input.reason ??
      (input.active
        ? 'Emergency kill switch activated by Super Admin'
        : 'Emergency kill switch cleared by Super Admin');

    await simulationsControl.setKillSwitchState(input.active, effectiveReason);
    const { stoppedCount } = await simulationsRepository.stopAllActiveForKillSwitch({
      actorUserId,
      active: input.active,
      reason: effectiveReason,
      requestId,
    });

    const killSwitch = await simulationsControl.getKillSwitchState();
    return {
      killSwitch,
      stoppedActiveRuns: stoppedCount,
    };
  },
};
