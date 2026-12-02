import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import type { ApiErrorResponse } from '@opspulse/shared-types';
import { AppError } from '../common/errors.js';
import { logger } from '../common/logger.js';

export function notFoundHandler(_req: Request, res: Response): void {
  const requestId = (res.locals.requestId as string | undefined) ?? 'unknown';
  const payload: ApiErrorResponse = {
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: 'The requested endpoint does not exist.',
      requestId,
    },
  };
  res.status(404).json(payload);
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = (res.locals.requestId as string | undefined) ?? 'unknown';

  if (err instanceof AppError) {
    const payload: ApiErrorResponse = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        requestId,
      },
    };
    res.status(err.statusCode).json(payload);
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const payload: ApiErrorResponse = {
        error: {
          code: 'CONFLICT',
          message: 'A record with the same unique identifier already exists.',
          requestId,
        },
      };
      res.status(409).json(payload);
      return;
    }

    if (err.code === 'P2003' || err.code === 'P2025') {
      const payload: ApiErrorResponse = {
        error: {
          code: 'REFERENCE_INVALID',
          message: 'Referenced record was not found within this scope.',
          requestId,
        },
      };
      res.status(400).json(payload);
      return;
    }
  }

  if (err instanceof SyntaxError && 'body' in err) {
    const payload: ApiErrorResponse = {
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
        requestId,
      },
    };
    res.status(400).json(payload);
    return;
  }

  logger.error({ err, requestId }, 'Unhandled server error');

  const payload: ApiErrorResponse = {
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred.',
      requestId,
    },
  };
  res.status(500).json(payload);
}
