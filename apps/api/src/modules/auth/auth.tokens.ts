import { randomBytes, randomUUID } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import type { AuthScope } from '@opspulse/shared-types';
import { getConfig } from '../../config/env.js';
import type { AccessTokenPayload } from './auth.types.js';

export function parseDurationToSeconds(ttl: string): number {
  const match = /^(\d+)([smhd])$/.exec(ttl.trim());
  if (!match) {
    return 900;
  }
  const value = Number(match[1]);
  const unit = match[2];
  switch (unit) {
    case 's':
      return value;
    case 'm':
      return value * 60;
    case 'h':
      return value * 3600;
    case 'd':
      return value * 86400;
    default:
      return 900;
  }
}

export function signAccessToken(params: {
  userId: string;
  scope: AuthScope;
  tenantId: string | null;
}): { token: string; expiresInSeconds: number } {
  const config = getConfig();
  const payload: AccessTokenPayload = {
    sub: params.userId,
    type: 'access',
    scope: params.scope,
    tid: params.tenantId,
    jti: randomUUID(),
  };

  const token = jwt.sign(payload, config.JWT_ACCESS_SECRET, {
    expiresIn: config.ACCESS_TOKEN_TTL as SignOptions['expiresIn'],
    issuer: 'opspulse-api',
    audience: 'opspulse-web',
  });

  return {
    token,
    expiresInSeconds: parseDurationToSeconds(config.ACCESS_TOKEN_TTL),
  };
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const config = getConfig();
  const decoded = jwt.verify(token, config.JWT_ACCESS_SECRET, {
    issuer: 'opspulse-api',
    audience: 'opspulse-web',
  });

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    decoded.type !== 'access' ||
    typeof decoded.sub !== 'string' ||
    (decoded.scope !== 'PLATFORM' && decoded.scope !== 'TENANT')
  ) {
    throw new Error('Invalid access token claims');
  }

  return {
    sub: decoded.sub,
    type: 'access',
    scope: decoded.scope,
    tid: typeof decoded.tid === 'string' ? decoded.tid : null,
    jti: typeof decoded.jti === 'string' ? decoded.jti : '',
  };
}

export function generateRefreshTokenSecret(): string {
  return randomBytes(48).toString('base64url');
}
