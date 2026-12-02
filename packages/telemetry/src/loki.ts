import { redactSensitiveFields } from '@opspulse/config';

export interface LokiLogRecord {
  level: string;
  message: string;
  timestampNs?: string;
  fields?: Record<string, unknown>;
}

export class LokiLogShipper {
  private readonly buffer: Array<{ ts: string; line: string }> = [];
  private readonly flushTimer: NodeJS.Timeout | null = null;
  private readonly lokiPushUrl: string | null;
  private readonly serviceName: string;
  private readonly environment: string;
  private flushing = false;

  constructor(params: {
    lokiBaseUrl?: string;
    serviceName: string;
    environment: string;
  }) {
    this.lokiPushUrl = params.lokiBaseUrl
      ? `${params.lokiBaseUrl.replace(/\/+$/, '')}/loki/api/v1/push`
      : null;
    this.serviceName = params.serviceName;
    this.environment = params.environment;

    if (this.lokiPushUrl) {
      this.flushTimer = setInterval(() => {
        void this.flush();
      }, 1500);
      this.flushTimer.unref();
    }
  }

  enqueue(record: LokiLogRecord): void {
    if (!this.lokiPushUrl) return;
    const sanitized = redactSensitiveFields({
      level: record.level,
      service: this.serviceName,
      env: this.environment,
      msg: record.message,
      ...(record.fields ?? {}),
    });
    const tsNs = record.timestampNs ?? `${BigInt(Date.now()) * 1_000_000n}`;
    this.buffer.push({ ts: tsNs, line: JSON.stringify(sanitized) });
    if (this.buffer.length > 250) {
      this.buffer.splice(0, this.buffer.length - 200);
    }
  }

  async flush(): Promise<void> {
    if (!this.lokiPushUrl || this.flushing || this.buffer.length === 0) return;
    this.flushing = true;
    const batch = this.buffer.splice(0, this.buffer.length);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1200);

    try {
      await fetch(this.lokiPushUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          streams: [
            {
              stream: {
                service: this.serviceName,
                environment: this.environment,
              },
              values: batch.map((item) => [item.ts, item.line]),
            },
          ],
        }),
      });
    } catch {
      // Drop silently if Loki is unavailable so app operations stay unaffected
    } finally {
      clearTimeout(timeout);
      this.flushing = false;
    }
  }

  async close(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
    }
    await this.flush();
  }
}
