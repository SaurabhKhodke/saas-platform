import { parseEnvConfig, type AppConfig } from '@opspulse/config';

let cachedConfig: AppConfig | null = null;

export function getRabbitMqWorkerConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = parseEnvConfig(process.env);
  }
  return cachedConfig;
}
