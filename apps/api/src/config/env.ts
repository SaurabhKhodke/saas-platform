import { parseEnvConfig, type AppConfig } from '@opspulse/config';

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = parseEnvConfig(process.env);
  }
  return cachedConfig;
}

export function resetConfigForTests(): void {
  cachedConfig = null;
}
