import type { SimulationTrafficProfile } from '@opspulse/shared-types';

export interface PacingParameters {
  profile: SimulationTrafficProfile;
  targetRps: number;
  rampUpSeconds: number;
  durationSeconds: number;
  elapsedSeconds: number;
}

export function computeTargetRpsAtElapsed(params: PacingParameters): number {
  const { profile, targetRps, rampUpSeconds, durationSeconds } = params;
  const elapsed = Math.max(0, Math.min(params.elapsedSeconds, durationSeconds));
  const clampedTarget = Math.max(1, targetRps);

  switch (profile) {
    case 'STEADY':
      return clampedTarget;

    case 'RAMP_UP': {
      const effectiveRamp = rampUpSeconds > 0 ? rampUpSeconds : Math.max(1, durationSeconds * 0.5);
      const ratio = Math.min(1, elapsed / effectiveRamp);
      return Math.max(1, Math.round(clampedTarget * (0.2 + 0.8 * ratio)));
    }

    case 'SPIKE': {
      const progress = durationSeconds > 0 ? elapsed / durationSeconds : 0;
      const inBurstWindow = progress >= 0.3 && progress <= 0.65;
      return inBurstWindow
        ? clampedTarget
        : Math.max(1, Math.round(clampedTarget * 0.35));
    }

    case 'WAVE': {
      const cycles = 2;
      const angle = durationSeconds > 0 ? (elapsed / durationSeconds) * Math.PI * 2 * cycles : 0;
      const wave = 0.5 + 0.5 * Math.sin(angle);
      return Math.max(1, Math.round(clampedTarget * (0.35 + 0.65 * wave)));
    }

    case 'SOAK':
      return Math.max(1, Math.round(clampedTarget * 0.75));

    case 'RECOVERY': {
      const warmup = Math.min(5, Math.max(1, durationSeconds * 0.25));
      const ratio = Math.min(1, elapsed / warmup);
      return Math.max(1, Math.round(clampedTarget * (0.4 + 0.45 * ratio)));
    }

    default:
      return clampedTarget;
  }
}

export function pickWeightedKey<T extends string>(
  weights: Partial<Record<T, number>>,
  fallback: T,
  rng: () => number = Math.random,
): T {
  const entries = Object.entries(weights).filter(
    (entry): entry is [T, number] => typeof entry[1] === 'number' && entry[1] > 0,
  );
  if (entries.length === 0) {
    return fallback;
  }

  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) {
    return fallback;
  }

  let cursor = rng() * total;
  for (const [key, weight] of entries) {
    cursor -= weight;
    if (cursor <= 0) {
      return key;
    }
  }
  return entries[entries.length - 1]![0];
}

export class AdaptiveRateController {
  private nextPermitAtMs = Date.now();
  private readonly getRate: () => number;

  constructor(getRate: () => number) {
    this.getRate = getRate;
  }

  async waitForPermit(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) {
      return false;
    }

    const rps = Math.max(1, this.getRate());
    const intervalMs = 1000 / rps;
    const now = Date.now();
    const scheduledAt = Math.max(now, this.nextPermitAtMs);
    // Bound max queue drift to avoid large burst catch-ups
    this.nextPermitAtMs = Math.min(scheduledAt + intervalMs, now + 2000);

    const delayMs = scheduledAt - now;
    if (delayMs <= 1) {
      return !signal.aborted;
    }

    return new Promise<boolean>((resolve) => {
      const onAbort = () => {
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve(!signal.aborted);
      }, delayMs);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
