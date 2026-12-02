import { parseEnvConfig, type AppConfig } from '@opspulse/config';

let cachedConfig: AppConfig | null = null;

export function getWorkerConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = parseEnvConfig(process.env);
  }
  return cachedConfig;
}
