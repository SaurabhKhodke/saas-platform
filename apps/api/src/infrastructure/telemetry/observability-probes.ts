import { getConfig } from '../../config/env.js';

export interface ObservabilityHealthProbe {
  name: string;
  role: string;
  status: 'up' | 'down' | 'not_configured';
  latencyMs?: number;
  url?: string;
  phase: string;
}

async function probeHttpEndpoint(url: string): Promise<{ ok: boolean; latencyMs: number }> {
  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 700);
  try {
    const res = await fetch(url, { signal: controller.signal });
    return {
      ok: res.ok,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10,
    };
  } catch {
    return {
      ok: false,
      latencyMs: Math.round((performance.now() - startedAt) * 10) / 10,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeObservabilityStack(): Promise<ObservabilityHealthProbe[]> {
  const config = getConfig();
  const lokiUrl = config.LOKI_URL ? `${config.LOKI_URL.replace(/\/+$/, '')}/ready` : null;

  const [otel, prometheus, tempo, loki, grafana] = await Promise.all([
    probeHttpEndpoint(config.OTEL_COLLECTOR_HEALTH_URL),
    probeHttpEndpoint(`${config.PROMETHEUS_URL.replace(/\/+$/, '')}/-/healthy`),
    probeHttpEndpoint(`${config.TEMPO_URL.replace(/\/+$/, '')}/ready`),
    lokiUrl ? probeHttpEndpoint(lokiUrl) : Promise.resolve(null),
    probeHttpEndpoint(`${config.GRAFANA_URL.replace(/\/+$/, '')}/api/health`),
  ]);

  return [
    {
      name: 'OpenTelemetry Collector',
      role: 'OTLP trace & telemetry ingestion pipeline',
      status: otel.ok ? 'up' : 'down',
      latencyMs: otel.latencyMs,
      phase: 'Phase 5',
    },
    {
      name: 'Prometheus',
      role: 'Time-series metrics scraping & storage',
      status: prometheus.ok ? 'up' : 'down',
      latencyMs: prometheus.latencyMs,
      url: config.PROMETHEUS_URL,
      phase: 'Phase 5',
    },
    {
      name: 'Grafana Tempo',
      role: 'Distributed trace backend storage',
      status: tempo.ok ? 'up' : 'down',
      latencyMs: tempo.latencyMs,
      url: config.TEMPO_URL,
      phase: 'Phase 5',
    },
    {
      name: 'Grafana Loki',
      role: 'Structured JSON log aggregation',
      status: loki === null ? 'not_configured' : loki.ok ? 'up' : 'down',
      latencyMs: loki?.latencyMs,
      url: config.LOKI_URL,
      phase: 'Phase 5',
    },
    {
      name: 'Grafana',
      role: 'Pre-provisioned dashboards & trace explorer',
      status: grafana.ok ? 'up' : 'down',
      latencyMs: grafana.latencyMs,
      url: config.GRAFANA_URL,
      phase: 'Phase 5',
    },
  ];
}
