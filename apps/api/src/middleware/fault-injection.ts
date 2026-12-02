import type { NextFunction, Request, Response } from 'express';
import { faultRuntime, withSpan } from '@opspulse/telemetry';
import { recordActiveRequestStage } from '../infrastructure/telemetry/telemetry.js';

function matchesScope(path: string, scope: string): boolean {
  if (
    path.startsWith('/health') ||
    path === '/metrics' ||
    path.startsWith('/api/v1/auth') ||
    path.startsWith('/api/v1/platform/fault-experiments') ||
    path.startsWith('/api/v1/platform/infrastructure') ||
    path.startsWith('/api/v1/platform/telemetry')
  ) {
    return false;
  }

  switch (scope) {
    case 'tickets':
      return path.startsWith('/api/v1/tickets');
    case 'customers':
      return path.startsWith('/api/v1/customers');
    case 'analytics':
      return path.startsWith('/api/v1/analytics');
    case 'all':
    default:
      return (
        path.startsWith('/api/v1/tickets') ||
        path.startsWith('/api/v1/customers') ||
        path.startsWith('/api/v1/analytics') ||
        path.startsWith('/api/v1/teams') ||
        path.startsWith('/api/v1/notifications') ||
        path.startsWith('/api/v1/tenants') ||
        path.startsWith('/api/v1/users')
      );
  }
}

function cancellableDelay(delayMs: number, req: Request, res: Response): Promise<number> {
  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    let unsub: (() => void) | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      unsub?.();
      req.off('aborted', finish);
      res.off('close', finish);
      resolve(Math.max(0.1, Math.round((performance.now() - started) * 10) / 10));
    };

    timer = setTimeout(finish, delayMs);
    timer.unref();
    req.once('aborted', finish);
    res.once('close', finish);
    unsub = faultRuntime.subscribe(() => {
      if (!faultRuntime.getActiveFault('artificial_api_latency')) {
        finish();
      }
    });
  });
}

export function faultInjectionMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const activeLatencyFault = faultRuntime.getActiveFault('artificial_api_latency');
  if (!activeLatencyFault) {
    next();
    return;
  }

  const routeScope = String(activeLatencyFault.parameters.routeScope ?? 'all');
  if (!matchesScope(req.path, routeScope)) {
    next();
    return;
  }

  const rawDelay = Number(activeLatencyFault.parameters.delayMs ?? 250);
  const boundedDelayMs = Number.isFinite(rawDelay)
    ? Math.min(1500, Math.max(25, Math.round(rawDelay)))
    : 250;

  const startedIso = new Date().toISOString();
  void withSpan(
    'fault.inject.artificial_api_latency',
    {
      attributes: {
        'opspulse.fault_key': 'artificial_api_latency',
        'opspulse.fault_delay_ms': boundedDelayMs,
        'opspulse.fault_scope': routeScope,
      },
    },
    async () => {
      const elapsedMs = await cancellableDelay(boundedDelayMs, req, res);
      recordActiveRequestStage({
        stage: 'api.fault.latency',
        component: 'api',
        operation: `Fault Latency Injection (${boundedDelayMs}ms cap)`,
        durationMs: elapsedMs,
        status: 'ok',
        safeDetail: `scope=${routeScope}`,
        startedAt: startedIso,
      });
    },
  ).then(
    () => {
      if (!res.headersSent) {
        res.setHeader('X-OpsPulse-Fault-Injected', 'artificial_api_latency');
      }
      next();
    },
    (err) => next(err),
  );
}
