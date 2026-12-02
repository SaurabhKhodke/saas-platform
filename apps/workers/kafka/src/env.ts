import { parseEnvConfig, type AppConfig } from '@opspulse/config';

let cachedConfig: AppConfig | null = null;

export function getKafkaWorkerConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = parseEnvConfig(process.env);
  }
  return cachedConfig;
}
