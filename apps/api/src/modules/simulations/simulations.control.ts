import { REDIS_SIMULATION_KEYS } from '@opspulse/shared-types';
import { logger } from '../../common/logger.js';
import { getConfig } from '../../config/env.js';
import { ensureCacheRedisConnected } from '../../infrastructure/cache/redis.js';

export interface KillSwitchState {
  active: boolean;
  source: 'env' | 'redis' | 'none';
  reason?: string;
  updatedAt?: string;
}

export const simulationsControl = {
  async getKillSwitchState(): Promise<KillSwitchState> {
    const config = getConfig();
    if (config.SIMULATION_GLOBAL_KILL_SWITCH) {
      return {
        active: true,
        source: 'env',
        reason: 'SIMULATION_GLOBAL_KILL_SWITCH=true in server configuration',
      };
    }

    try {
      const client = await ensureCacheRedisConnected();
      if (!client) {
        return { active: false, source: 'none' };
      }
      const raw = await client.get(REDIS_SIMULATION_KEYS.KILL_SWITCH);
      if (!raw) {
        return { active: false, source: 'none' };
      }
      const parsed = JSON.parse(raw) as {
        active?: boolean;
        reason?: string;
        updatedAt?: string;
      };
      if (parsed.active) {
        return {
          active: true,
          source: 'redis',
          reason: parsed.reason,
          updatedAt: parsed.updatedAt,
        };
      }
      return { active: false, source: 'none', updatedAt: parsed.updatedAt };
    } catch (err) {
      logger.warn({ err }, 'Unable to read Redis simulation kill switch state');
      return { active: false, source: 'none' };
    }
  },

  async setKillSwitchState(active: boolean, reason?: string): Promise<void> {
    const client = await ensureCacheRedisConnected();
    if (!client) {
      logger.warn('Redis unavailable while updating simulation kill switch state');
      return;
    }

    const payload = JSON.stringify({
      active,
      reason: reason ?? (active ? 'Activated via Platform Control Center' : 'Cleared via Platform Control Center'),
      updatedAt: new Date().toISOString(),
    });

    await client.set(REDIS_SIMULATION_KEYS.KILL_SWITCH, payload);
    await client.publish(
      REDIS_SIMULATION_KEYS.CONTROL_CHANNEL,
      JSON.stringify({
        type: 'KILL_SWITCH',
        active,
        reason,
        timestamp: new Date().toISOString(),
      }),
    );
  },

  async dispatchSimulationStart(runId: string): Promise<{ queuedInRedis: boolean }> {
    try {
      const client = await ensureCacheRedisConnected();
      if (!client) {
        return { queuedInRedis: false };
      }

      const message = JSON.stringify({
        type: 'START',
        runId,
        timestamp: new Date().toISOString(),
      });
      await client.lpush(REDIS_SIMULATION_KEYS.COMMANDS_QUEUE, message);
      await client.publish(REDIS_SIMULATION_KEYS.CONTROL_CHANNEL, message);
      return { queuedInRedis: true };
    } catch (err) {
      logger.warn({ err, runId }, 'Failed to push simulation start signal to Redis; simulator DB polling will pick up queued run');
      return { queuedInRedis: false };
    }
  },

  async dispatchSimulationStop(runId: string, reason?: string): Promise<void> {
    try {
      const client = await ensureCacheRedisConnected();
      if (!client) {
        return;
      }

      const payload = JSON.stringify({
        type: 'STOP',
        runId,
        reason,
        timestamp: new Date().toISOString(),
      });
      await client.set(REDIS_SIMULATION_KEYS.cancelRunKey(runId), payload, 'EX', 3600);
      await client.publish(REDIS_SIMULATION_KEYS.CONTROL_CHANNEL, payload);
    } catch (err) {
      logger.warn({ err, runId }, 'Failed to publish simulation stop signal to Redis');
    }
  },
};
