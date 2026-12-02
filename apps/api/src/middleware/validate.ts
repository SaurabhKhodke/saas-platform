import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';
import type { ApiErrorDetail } from '@opspulse/shared-types';
import { ValidationError } from '../common/errors.js';

export interface ValidatedData<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
> {
  body: TBody;
  query: TQuery;
  params: TParams;
}

function formatZodIssues(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string; code: string }>,
): ApiErrorDetail[] {
  return issues.map((issue) => ({
    field: issue.path.map((p) => String(p)).join('.') || undefined,
    message: issue.message,
    code: issue.code,
  }));
}

export function validateRequest<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
>(schemas: {
  body?: ZodType<TBody>;
  query?: ZodType<TQuery>;
  params?: ZodType<TParams>;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const details: ApiErrorDetail[] = [];
    const current = (res.locals.validated as Partial<ValidatedData> | undefined) ?? {};

    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error.issues));
      } else {
        current.params = parsed.data;
      }
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error.issues));
      } else {
        current.query = parsed.data;
      }
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error.issues));
      } else {
        current.body = parsed.data;
      }
    }

    if (details.length > 0) {
      next(new ValidationError('The request could not be validated.', details));
      return;
    }

    res.locals.validated = current;
    next();
  };
}
