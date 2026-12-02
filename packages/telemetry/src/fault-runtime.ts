import { Redis } from 'ioredis';
import {
  FAULT_EXPERIMENT_KEYS,
  REDIS_FAULT_KEYS,
  type ActiveFaultStateEntry,
  type FaultExperimentKey,
} from '@opspulse/shared-types';

type FaultChangeListener = (activeFaults: ActiveFaultStateEntry[], killSwitchActive: boolean) => void;

const validKeySet = new Set<string>(FAULT_EXPERIMENT_KEYS);

function parseRedisConnectionParams(redisUrl: string) {
  const parsed = new URL(redisUrl);
  const dbText = parsed.pathname.replace(/^\//, '');
  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 6379,
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db: dbText.length > 0 && /^\d+$/.test(dbText) ? Number(dbText) : 0,
  };
}

class FaultRuntimeCoordinator {
  private readonly faults = new Map<FaultExperimentKey, ActiveFaultStateEntry>();
  private killSwitchActive = false;
  private readonly listeners = new Set<FaultChangeListener>();
  private watcherState: {
    cmdClient: Redis;
    subClient: Redis;
    pollTimer: NodeJS.Timeout;
    expiryTimer: NodeJS.Timeout;
  } | null = null;
  private lastSignature = '';

  private isEnvironmentSafeForFaults(): boolean {
    const deployEnv = (process.env.DEPLOY_ENVIRONMENT ?? 'local').toLowerCase();
    if (deployEnv === 'production') {
      return false;
    }
    if (process.env.FAULT_INJECTION_ENABLED !== 'true') {
      return false;
    }
    if (process.env.FAULT_INJECTION_GLOBAL_KILL_SWITCH === 'true') {
      return false;
    }
    return true;
  }

  private pruneExpired(): boolean {
    const now = Date.now();
    let changed = false;
    for (const [key, entry] of this.faults.entries()) {
      const exp = Date.parse(entry.expiresAt);
      if (!Number.isFinite(exp) || exp <= now) {
        this.faults.delete(key);
        changed = true;
      }
    }
    return changed;
  }

  private computeSignature(): string {
    const entries = [...this.faults.values()]
      .sort((a, b) => a.experimentKey.localeCompare(b.experimentKey))
      .map((e) => `${e.experimentKey}:${e.runId}:${e.expiresAt}:${JSON.stringify(e.parameters)}`);
    return `${this.killSwitchActive ? 'KS1' : 'KS0'}|${entries.join('|')}`;
  }

  private notifyIfChanged(): void {
    const sig = this.computeSignature();
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;
    const active = this.getActiveFaults();
    const ks = this.isKillSwitchActive();
    for (const listener of this.listeners) {
      try {
        listener(active, ks);
      } catch {
        // Keep runtime listeners isolated
      }
    }
  }

  getActiveFaults(): ActiveFaultStateEntry[] {
    if (!this.isEnvironmentSafeForFaults() || this.killSwitchActive) {
      return [];
    }
    const pruned = this.pruneExpired();
    if (pruned) {
      this.notifyIfChanged();
    }
    return [...this.faults.values()];
  }

  getActiveFault(key: FaultExperimentKey): ActiveFaultStateEntry | null {
    if (!this.isEnvironmentSafeForFaults() || this.killSwitchActive) {
      return null;
    }
    const entry = this.faults.get(key);
    if (!entry) {
      return null;
    }
    const exp = Date.parse(entry.expiresAt);
    if (!Number.isFinite(exp) || exp <= Date.now()) {
      this.faults.delete(key);
      this.notifyIfChanged();
      return null;
    }
    return entry;
  }

  isKillSwitchActive(): boolean {
    return (
      process.env.FAULT_INJECTION_GLOBAL_KILL_SWITCH === 'true' ||
      this.killSwitchActive
    );
  }

  subscribe(listener: FaultChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  replaceLocalSnapshot(entries: ActiveFaultStateEntry[], killSwitchActive: boolean): void {
    this.killSwitchActive = killSwitchActive;
    this.faults.clear();
    const now = Date.now();
    for (const item of entries) {
      if (!validKeySet.has(item.experimentKey)) continue;
      if (Date.parse(item.expiresAt) <= now) continue;
      this.faults.set(item.experimentKey, item);
    }
    this.notifyIfChanged();
  }

  async syncToRedis(redis?: Redis | null): Promise<void> {
    if (!redis) return;
    try {
      const activeList = this.getActiveFaults();
      if (activeList.length === 0) {
        await redis.del(REDIS_FAULT_KEYS.ACTIVE_STATE);
      } else {
        const now = Date.now();
        const maxRemainingSec = Math.max(
          5,
          ...activeList.map((e) => Math.ceil((Date.parse(e.expiresAt) - now) / 1000) + 5),
        );
        await redis.set(
          REDIS_FAULT_KEYS.ACTIVE_STATE,
          JSON.stringify(activeList),
          'EX',
          Math.min(maxRemainingSec, 650),
        );
      }
      await redis.publish(
        REDIS_FAULT_KEYS.CONTROL_CHANNEL,
        JSON.stringify({
          type: 'FAULT_STATE_UPDATED',
          killSwitchActive: this.killSwitchActive,
          activeCount: activeList.length,
          timestamp: new Date().toISOString(),
        }),
      );
    } catch {
      // Redis publish is best-effort; DB + local state remain coherent
    }
  }

  async activateFault(
    entry: ActiveFaultStateEntry,
    redis?: Redis | null,
  ): Promise<void> {
    if (!this.isEnvironmentSafeForFaults() || this.killSwitchActive) {
      return;
    }
    this.faults.set(entry.experimentKey, entry);
    this.notifyIfChanged();
    await this.syncToRedis(redis);
  }

  async deactivateFaultByRunId(runId: string, redis?: Redis | null): Promise<void> {
    for (const [key, entry] of this.faults.entries()) {
      if (entry.runId === runId) {
        this.faults.delete(key);
      }
    }
    this.notifyIfChanged();
    await this.syncToRedis(redis);
  }

  async setKillSwitch(
    active: boolean,
    reason: string,
    redis?: Redis | null,
  ): Promise<void> {
    this.killSwitchActive = active;
    if (active) {
      this.faults.clear();
    }
    this.notifyIfChanged();
    if (!redis) return;
    try {
      await redis.set(
        REDIS_FAULT_KEYS.KILL_SWITCH,
        JSON.stringify({ active, reason, updatedAt: new Date().toISOString() }),
      );
      await this.syncToRedis(redis);
    } catch {
      // Best-effort Redis persistence
    }
  }

  async refreshFromRedis(redis: Redis | null): Promise<void> {
    if (!redis) return;
    try {
      const [rawState, rawKs] = await Promise.all([
        redis.get(REDIS_FAULT_KEYS.ACTIVE_STATE),
        redis.get(REDIS_FAULT_KEYS.KILL_SWITCH),
      ]);
      let ks = false;
      if (rawKs) {
        const parsedKs = JSON.parse(rawKs) as { active?: boolean };
        ks = Boolean(parsedKs.active);
      }
      let entries: ActiveFaultStateEntry[] = [];
      if (rawState) {
        const parsed = JSON.parse(rawState) as ActiveFaultStateEntry[];
        if (Array.isArray(parsed)) {
          entries = parsed;
        }
      }
      this.replaceLocalSnapshot(entries, ks);
    } catch {
      // Tolerate Redis read failure safely
    }
  }

  startWatcher(params: {
    redisUrl: string;
    onChange?: FaultChangeListener;
  }): () => Promise<void> {
    let unsubscribeListener: (() => void) | null = null;
    if (params.onChange) {
      unsubscribeListener = this.subscribe(params.onChange);
    }

    if (this.watcherState) {
      if (params.onChange) {
        params.onChange(this.getActiveFaults(), this.isKillSwitchActive());
      }
      return async () => {
        unsubscribeListener?.();
      };
    }

    const connOpts = parseRedisConnectionParams(params.redisUrl);
    const cmdClient = new Redis({
      ...connOpts,
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 1500,
      commandTimeout: 1200,
      maxRetriesPerRequest: 1,
    });
    const subClient = new Redis({
      ...connOpts,
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 1500,
      maxRetriesPerRequest: 1,
    });
    cmdClient.on('error', () => undefined);
    subClient.on('error', () => undefined);

    const safeRefresh = async () => {
      if (cmdClient.status === 'wait') {
        await cmdClient.connect().catch(() => undefined);
      }
      if (cmdClient.status === 'ready') {
        await this.refreshFromRedis(cmdClient);
      }
    };

    cmdClient.on('ready', () => {
      void safeRefresh();
    });

    subClient.on('message', () => {
      void safeRefresh();
    });

    subClient.on('ready', () => {
      void subClient
        .subscribe(REDIS_FAULT_KEYS.CONTROL_CHANNEL)
        .then(() => safeRefresh())
        .catch(() => undefined);
    });

    void cmdClient.connect().catch(() => undefined);
    void subClient.connect().catch(() => undefined);

    const pollTimer = setInterval(() => void safeRefresh(), 1500);
    pollTimer.unref();

    const expiryTimer = setInterval(() => {
      if (this.pruneExpired()) {
        this.notifyIfChanged();
      }
    }, 500);
    expiryTimer.unref();

    this.watcherState = { cmdClient, subClient, pollTimer, expiryTimer };

    return async () => {
      unsubscribeListener?.();
      if (!this.watcherState) return;
      const state = this.watcherState;
      this.watcherState = null;
      clearInterval(state.pollTimer);
      clearInterval(state.expiryTimer);
      await state.subClient.unsubscribe(REDIS_FAULT_KEYS.CONTROL_CHANNEL).catch(() => undefined);
      state.subClient.disconnect();
      state.cmdClient.disconnect();
    };
  }

  resetForTests(): void {
    this.faults.clear();
    this.killSwitchActive = false;
    this.lastSignature = '';
    this.notifyIfChanged();
  }
}

export const faultRuntime = new FaultRuntimeCoordinator();
