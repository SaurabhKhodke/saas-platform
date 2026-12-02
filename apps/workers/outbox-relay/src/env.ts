import { parseEnvConfig, type AppConfig } from '@opspulse/config';

let cachedConfig: AppConfig | null = null;

export function getOutboxConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = parseEnvConfig(process.env);
  }
  return cachedConfig;
}
