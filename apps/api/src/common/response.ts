import type { Response } from 'express';
import type { ApiSuccessResponse } from '@opspulse/shared-types';

export function sendSuccess<T, M extends Record<string, unknown> = Record<string, unknown>>(
  res: Response,
  statusCode: number,
  data: T,
  extraMeta?: M,
): void {
  const requestId = res.locals.requestId as string | undefined;
  const payload: ApiSuccessResponse<T, M> = {
    data,
    meta: {
      requestId: requestId ?? 'unknown',
      ...(extraMeta ?? ({} as M)),
    },
  };
  res.status(statusCode).json(payload);
}
