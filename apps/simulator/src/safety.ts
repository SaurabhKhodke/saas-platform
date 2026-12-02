import {
  resolveAllowedSimulationTargetUrl,
  type AppConfig,
} from '@opspulse/config';

export interface RunSafetyLimitsInput {
  virtualUsers: number;
  targetRps: number;
  durationSeconds: number;
  environment?: string;
}

export function assertRunSafetyConstraints(
  config: AppConfig,
  run: RunSafetyLimitsInput,
): { targetBaseUrl: string } {
  const targetBaseUrl = resolveAllowedSimulationTargetUrl(config);

  if (run.environment && run.environment !== config.DEPLOY_ENVIRONMENT) {
    throw new Error(
      `Simulation run environment "${run.environment}" does not match worker environment "${config.DEPLOY_ENVIRONMENT}".`,
    );
  }

  if (run.virtualUsers < 1 || run.virtualUsers > config.SIMULATION_MAX_CONCURRENCY) {
    throw new Error(
      `Simulation virtualUsers (${run.virtualUsers}) exceeds worker limit (${config.SIMULATION_MAX_CONCURRENCY}).`,
    );
  }

  if (run.targetRps < 1 || run.targetRps > config.SIMULATION_MAX_RPS) {
    throw new Error(
      `Simulation targetRps (${run.targetRps}) exceeds worker limit (${config.SIMULATION_MAX_RPS}).`,
    );
  }

  if (run.durationSeconds < 5 || run.durationSeconds > config.SIMULATION_MAX_DURATION_SECONDS) {
    throw new Error(
      `Simulation durationSeconds (${run.durationSeconds}) exceeds worker limit (${config.SIMULATION_MAX_DURATION_SECONDS}).`,
    );
  }

  return { targetBaseUrl };
}

export function assertAllowedRequestUrl(
  targetBaseUrl: string,
  pathOrRelativeUrl: string,
  allowedHosts: readonly string[],
): string {
  const base = new URL(targetBaseUrl);
  const resolved = new URL(pathOrRelativeUrl, base);

  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    throw new Error(`Blocked unsafe protocol: ${resolved.protocol}`);
  }

  if (resolved.origin !== base.origin) {
    throw new Error(
      `Blocked cross-origin simulator target "${resolved.origin}" (only ${base.origin} permitted).`,
    );
  }

  const host = resolved.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!allowedHosts.includes(host)) {
    throw new Error(`Blocked non-allowlisted host "${resolved.hostname}".`);
  }

  return resolved.toString();
}
