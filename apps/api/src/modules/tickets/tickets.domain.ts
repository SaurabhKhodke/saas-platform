import { ALLOWED_TICKET_TRANSITIONS, type TicketStatus } from '@opspulse/shared-types';
import { ValidationError } from '../../common/errors.js';

export function assertValidStatusTransition(from: TicketStatus, to: TicketStatus): void {
  if (from === to) {
    return;
  }
  const allowed = ALLOWED_TICKET_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new ValidationError(
      `Invalid ticket status transition from ${from} to ${to}.`,
      [
        {
          field: 'status',
          code: 'INVALID_STATUS_TRANSITION',
          message: `Cannot transition ticket from ${from} to ${to}. Allowed transitions: ${allowed.join(', ')}`,
        },
      ],
    );
  }
}

/**
 * Computes SLA due timestamp explicitly in UTC, distinguishing 24/7 calendar
 * minutes from Monday-Friday 08:00-18:00 UTC business-hour minutes.
 */
export function computeSlaDueAt(
  createdAt: Date,
  policy: {
    resolutionTargetMinutes: number;
    businessHoursOnly: boolean;
  } | null,
): Date | null {
  if (!policy) {
    return null;
  }

  if (!policy.businessHoursOnly) {
    return new Date(createdAt.getTime() + policy.resolutionTargetMinutes * 60_000);
  }

  let remainingMinutes = policy.resolutionTargetMinutes;
  const cursor = new Date(createdAt.getTime());

  while (remainingMinutes > 0) {
    const day = cursor.getUTCDay(); // 0 = Sun, 6 = Sat
    const hour = cursor.getUTCHours();

    if (day === 0 || day === 6) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      cursor.setUTCHours(8, 0, 0, 0);
      continue;
    }

    if (hour < 8) {
      cursor.setUTCHours(8, 0, 0, 0);
      continue;
    }

    if (hour >= 18) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      cursor.setUTCHours(8, 0, 0, 0);
      continue;
    }

    const minutesUntilClose =
      (18 - hour) * 60 - cursor.getUTCMinutes();
    if (remainingMinutes <= minutesUntilClose) {
      cursor.setTime(cursor.getTime() + remainingMinutes * 60_000);
      remainingMinutes = 0;
    } else {
      remainingMinutes -= minutesUntilClose;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      cursor.setUTCHours(8, 0, 0, 0);
    }
  }

  return cursor;
}
