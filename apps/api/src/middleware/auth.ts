import type { NextFunction, Request, Response } from 'express';
import type { PermissionCode } from '@opspulse/shared-types';
import { ForbiddenError, UnauthorizedError } from '../common/errors.js';
import {
  authRepository,
  resolvePrincipalFromUser,
} from '../modules/auth/auth.repository.js';
import { verifyAccessToken } from '../modules/auth/auth.tokens.js';
import type { AuthContext } from '../modules/auth/auth.types.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.header('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new UnauthorizedError('Missing or invalid Authorization header.'));
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    next(new UnauthorizedError('Bearer token is missing.'));
    return;
  }

  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch {
    next(new UnauthorizedError('Access token is invalid or expired.', 'INVALID_ACCESS_TOKEN'));
    return;
  }

  const user = await authRepository.findUserWithAuthById(claims.sub);
  if (!user || user.status !== 'ACTIVE') {
    next(new UnauthorizedError('Authenticated user is disabled or does not exist.'));
    return;
  }

  const resolved = resolvePrincipalFromUser(user, claims.tid);
  if (!resolved || resolved.context.scope !== claims.scope) {
    next(
      new ForbiddenError(
        'Active workspace membership or platform role is no longer valid.',
        'MEMBERSHIP_INACTIVE',
      ),
    );
    return;
  }

  req.auth = resolved.context;
  next();
}

export function requirePlatformScope(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (!req.auth) {
    next(new UnauthorizedError());
    return;
  }
  if (req.auth.scope !== 'PLATFORM') {
    next(new ForbiddenError('Platform administrator access is required.'));
    return;
  }
  next();
}

export function requireTenantScope(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (!req.auth) {
    next(new UnauthorizedError());
    return;
  }
  if (req.auth.scope !== 'TENANT' || !req.auth.tenantId) {
    next(new ForbiddenError('Tenant workspace context is required for this endpoint.'));
    return;
  }
  next();
}

export function requirePermissions(...required: PermissionCode[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }

    const permissionSet = new Set(req.auth.permissions);
    const missing = required.filter((perm) => !permissionSet.has(perm));
    if (missing.length > 0) {
      next(
        new ForbiddenError(
          `Missing required permission(s): ${missing.join(', ')}`,
          'INSUFFICIENT_PERMISSIONS',
        ),
      );
      return;
    }
    next();
  };
}
