import { randomUUID } from 'node:crypto';
import type { LoginInput } from '@opspulse/validation';
import { ForbiddenError, UnauthorizedError } from '../../common/errors.js';
import { getConfig } from '../../config/env.js';
import { hashOpaqueToken, verifyPassword } from './auth.password.js';
import {
  authRepository,
  resolvePrincipalFromUser,
} from './auth.repository.js';
import { generateRefreshTokenSecret, signAccessToken } from './auth.tokens.js';
import type { LoginResult } from './auth.types.js';

function getRefreshExpiryDate(): Date {
  const config = getConfig();
  return new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

export const authService = {
  async login(
    input: LoginInput,
    meta: { userAgent?: string; ipAddress?: string; requestId?: string },
  ): Promise<LoginResult> {
    const user = await authRepository.findUserWithAuthByEmail(input.email);
    if (!user) {
      throw new UnauthorizedError('Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    const passwordMatches = await verifyPassword(user.passwordHash, input.password);
    if (!passwordMatches) {
      throw new UnauthorizedError('Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    if (user.status !== 'ACTIVE') {
      throw new ForbiddenError('This user account is disabled.', 'ACCOUNT_DISABLED');
    }

    const resolved = resolvePrincipalFromUser(user, null, input.tenantSlug);
    if (!resolved) {
      throw new ForbiddenError(
        'No active workspace membership or platform access is available for this account.',
        'MEMBERSHIP_INACTIVE',
      );
    }

    const refreshToken = generateRefreshTokenSecret();
    const refreshTokenHash = hashOpaqueToken(refreshToken);
    const familyId = randomUUID();
    const tokenId = randomUUID();

    await authRepository.createRefreshToken({
      id: tokenId,
      userId: user.id,
      tenantId: resolved.context.tenantId,
      familyId,
      tokenHash: refreshTokenHash,
      expiresAt: getRefreshExpiryDate(),
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    await authRepository.updateUserLastLogin(user.id);

    await authRepository.recordAuditLog({
      tenantId: resolved.context.tenantId,
      actorUserId: user.id,
      actorType: resolved.context.scope === 'PLATFORM' ? 'PLATFORM_ADMIN' : 'USER',
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      summary: `User ${user.email} signed in (${resolved.context.scope} scope)`,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });

    const signed = signAccessToken({
      userId: user.id,
      scope: resolved.context.scope,
      tenantId: resolved.context.tenantId,
    });

    return {
      accessToken: signed.token,
      expiresInSeconds: signed.expiresInSeconds,
      refreshToken,
      user: resolved.summary,
    };
  },

  async refresh(
    rawRefreshToken: string | undefined,
    meta: { userAgent?: string; ipAddress?: string },
  ): Promise<LoginResult> {
    if (!rawRefreshToken) {
      throw new UnauthorizedError('Refresh token is missing.', 'REFRESH_TOKEN_MISSING');
    }

    const tokenHash = hashOpaqueToken(rawRefreshToken);
    const stored = await authRepository.findRefreshTokenByHash(tokenHash);
    if (!stored) {
      throw new UnauthorizedError('Invalid refresh token.', 'INVALID_REFRESH_TOKEN');
    }

    if (stored.revokedAt) {
      // Refresh token reuse detected — revoke entire session family immediately.
      await authRepository.revokeTokenFamily(stored.familyId);
      throw new UnauthorizedError(
        'Refresh token has already been used or revoked.',
        'REFRESH_TOKEN_REUSED',
      );
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedError('Refresh token has expired.', 'REFRESH_TOKEN_EXPIRED');
    }

    const user = await authRepository.findUserWithAuthById(stored.userId);
    if (!user || user.status !== 'ACTIVE') {
      await authRepository.revokeTokenFamily(stored.familyId);
      throw new UnauthorizedError('User account is no longer active.', 'ACCOUNT_DISABLED');
    }

    const resolved = resolvePrincipalFromUser(user, stored.tenantId);
    if (!resolved) {
      await authRepository.revokeTokenFamily(stored.familyId);
      throw new ForbiddenError('Active workspace membership is no longer available.', 'MEMBERSHIP_INACTIVE');
    }

    const nextRefreshToken = generateRefreshTokenSecret();
    const nextRefreshHash = hashOpaqueToken(nextRefreshToken);
    const nextTokenId = randomUUID();

    await authRepository.rotateRefreshToken({
      oldTokenId: stored.id,
      newTokenId: nextTokenId,
      userId: user.id,
      tenantId: resolved.context.tenantId,
      familyId: stored.familyId,
      newTokenHash: nextRefreshHash,
      expiresAt: getRefreshExpiryDate(),
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    const signed = signAccessToken({
      userId: user.id,
      scope: resolved.context.scope,
      tenantId: resolved.context.tenantId,
    });

    return {
      accessToken: signed.token,
      expiresInSeconds: signed.expiresInSeconds,
      refreshToken: nextRefreshToken,
      user: resolved.summary,
    };
  },

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) {
      return;
    }
    const tokenHash = hashOpaqueToken(rawRefreshToken);
    await authRepository.revokeRefreshTokenByHash(tokenHash);
  },

  async getMe(userId: string, preferredTenantId: string | null) {
    const user = await authRepository.findUserWithAuthById(userId);
    if (!user) {
      throw new UnauthorizedError('User not found.');
    }
    const resolved = resolvePrincipalFromUser(user, preferredTenantId);
    if (!resolved) {
      throw new ForbiddenError('Account or workspace membership is inactive.');
    }
    return resolved.summary;
  },
};
