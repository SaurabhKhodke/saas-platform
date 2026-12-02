import { describe, expect, it } from 'vitest';
import { redactSensitiveFields } from '@opspulse/config';
import { ValidationError } from '../../common/errors.js';
import { hashPassword, verifyPassword } from '../auth/auth.password.js';
import { signAccessToken, verifyAccessToken } from '../auth/auth.tokens.js';
import { assertValidStatusTransition, computeSlaDueAt } from './tickets.domain.js';

describe('tickets.domain', () => {
  it('permits valid ticket status transitions', () => {
    expect(() => assertValidStatusTransition('OPEN', 'IN_PROGRESS')).not.toThrow();
    expect(() => assertValidStatusTransition('OPEN', 'RESOLVED')).not.toThrow();
    expect(() => assertValidStatusTransition('RESOLVED', 'OPEN')).not.toThrow();
    expect(() => assertValidStatusTransition('CLOSED', 'OPEN')).not.toThrow();
  });

  it('rejects invalid ticket status transitions', () => {
    expect(() => assertValidStatusTransition('CLOSED', 'RESOLVED')).toThrow(ValidationError);
    expect(() => assertValidStatusTransition('RESOLVED', 'PENDING')).toThrow(ValidationError);
  });

  it('computes 24/7 calendar SLA due timestamp accurately', () => {
    const start = new Date('2026-11-30T10:00:00.000Z');
    const due = computeSlaDueAt(start, {
      resolutionTargetMinutes: 120,
      businessHoursOnly: false,
    });
    expect(due?.toISOString()).toBe('2026-11-30T12:00:00.000Z');
  });

  it('computes business-hours SLA skipping evenings and weekends', () => {
    // Friday 17:00 UTC + 120 minutes (only 60m left on Friday before 18:00, remaining 60m on Monday 08:00 -> 09:00 UTC)
    const fridayLate = new Date('2026-11-27T17:00:00.000Z');
    const due = computeSlaDueAt(fridayLate, {
      resolutionTargetMinutes: 120,
      businessHoursOnly: true,
    });
    expect(due?.toISOString()).toBe('2026-11-30T09:00:00.000Z');
  });
});

describe('auth security primitives', () => {
  it('hashes and verifies passwords with Argon2id', async () => {
    const hash = await hashPassword('OpsPulse!UnitTest1');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    await expect(verifyPassword(hash, 'OpsPulse!UnitTest1')).resolves.toBe(true);
    await expect(verifyPassword(hash, 'wrong-password')).resolves.toBe(false);
  });

  it('signs and verifies access JWT claims', () => {
    const { token, expiresInSeconds } = signAccessToken({
      userId: '11111111-1111-4111-8111-111111111111',
      scope: 'TENANT',
      tenantId: '22222222-2222-4222-8222-222222222222',
    });
    expect(expiresInSeconds).toBeGreaterThan(0);
    const claims = verifyAccessToken(token);
    expect(claims.sub).toBe('11111111-1111-4111-8111-111111111111');
    expect(claims.scope).toBe('TENANT');
    expect(claims.tid).toBe('22222222-2222-4222-8222-222222222222');
  });

  it('redacts sensitive fields recursively', () => {
    const sanitized = redactSensitiveFields({
      email: 'user@acme.test',
      password: 'secret-value',
      nested: { refreshToken: 'raw-token', ok: true },
    });
    expect(sanitized.email).toBe('user@acme.test');
    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.nested.refreshToken).toBe('[REDACTED]');
    expect(sanitized.nested.ok).toBe(true);
  });
});
