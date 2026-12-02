import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import { logger } from '../common/logger.js';

const UUID_OR_SAFE_ID = /^[a-zA-Z0-9._-]{8,128}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRACEPARENT_PATTERN = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/i;

export function parseTraceIdFromTraceparent(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = TRACEPARENT_PATTERN.exec(header.trim());
  if (!match || !match[1] || /^0+$/.test(match[1])) {
    return undefined;
  }
  return match[1].toLowerCase();
}

export function getRequestCorrelationId(res: Response): string {
  return (
    (res.locals.correlationId as string | undefined) ??
    (res.locals.requestId as string | undefined) ??
    'unknown'
  );
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingReqId = req.header('x-request-id');
  const requestId =
    incomingReqId && UUID_OR_SAFE_ID.test(incomingReqId) ? incomingReqId : randomUUID();

  const incomingCorrId = req.header('x-correlation-id');
  const correlationId =
    incomingCorrId && UUID_OR_SAFE_ID.test(incomingCorrId) ? incomingCorrId : requestId;

  const incomingSimRunId = req.header('x-simulation-run-id');
  const simulationRunId =
    incomingSimRunId && UUID_PATTERN.test(incomingSimRunId.trim())
      ? incomingSimRunId.trim()
      : undefined;

  const incomingSimActorId = req.header('x-simulation-actor-id');
  const simulationActorId =
    incomingSimActorId && UUID_OR_SAFE_ID.test(incomingSimActorId.trim())
      ? incomingSimActorId.trim()
      : undefined;

  const traceId = parseTraceIdFromTraceparent(req.header('traceparent'));

  res.locals.requestId = requestId;
  res.locals.correlationId = correlationId;
  if (simulationRunId) {
    res.locals.simulationRunId = simulationRunId;
    res.setHeader('X-Simulation-Run-Id', simulationRunId);
  }
  if (simulationActorId) {
    res.locals.simulationActorId = simulationActorId;
  }
  if (traceId) {
    res.locals.traceId = traceId;
  }

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Correlation-Id', correlationId);
  next();
}

export const httpLoggerMiddleware = pinoHttp({
  logger,
  genReqId: (_req, res) => {
    const headerId = res.getHeader('x-request-id');
    return typeof headerId === 'string' ? headerId : randomUUID();
  },
  customProps: (_req, res) => {
    const locals = (res as Response).locals as Record<string, unknown> | undefined;
    return {
      requestId: res.getHeader('x-request-id'),
      correlationId: locals?.correlationId ?? res.getHeader('x-correlation-id'),
      ...(locals?.traceId ? { traceId: locals.traceId } : {}),
      ...(locals?.simulationRunId ? { simulationRunId: locals.simulationRunId } : {}),
      ...(locals?.simulationActorId ? { simulationActorId: locals.simulationActorId } : {}),
    };
  },
  autoLogging: {
    ignore: (req) => req.url === '/health/live' || req.url === '/metrics',
  },
});
