/**
 * Locking an account after failed sign-ins: pure rules, no database (see lockout-data.ts).
 *
 * Every 5 failed sign-ins in a row lock the email address: 15 minutes the first time, then
 * 1 hour, then 24 hours each time after. A successful sign-in clears it. Failures more than a
 * day apart don't add up. The lock is by email address whether or not an account exists, so
 * the message never tells a stranger which emails have accounts.
 */
export const FAILS_BEFORE_LOCK = 5;
const MINUTE = 60_000;
const LOCK_STEPS = [15 * MINUTE, 60 * MINUTE, 24 * 60 * MINUTE];
const FORGET_AFTER = 24 * 60 * MINUTE;

export type LockState = { failedCount: number; lastFailedAt: Date | null; lockedUntil: Date | null };

export const isLocked = (s: LockState | null, now: Date) => Boolean(s?.lockedUntil && s.lockedUntil > now);

/** The state after one more failed sign-in. */
export function afterFailure(s: LockState | null, now: Date): LockState {
  const stale = !s?.lastFailedAt || now.getTime() - s.lastFailedAt.getTime() > FORGET_AFTER;
  const failedCount = stale ? 1 : s.failedCount + 1;
  let lockedUntil = stale ? null : s.lockedUntil;
  if (failedCount % FAILS_BEFORE_LOCK === 0) {
    const step = LOCK_STEPS[Math.min(failedCount / FAILS_BEFORE_LOCK, LOCK_STEPS.length) - 1];
    lockedUntil = new Date(now.getTime() + step);
  }
  return { failedCount, lastFailedAt: now, lockedUntil };
}

/** What the sign-in page says while locked. */
export function lockedMessage(lockedUntil: Date, now: Date): string {
  const minutes = Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / MINUTE));
  const hours = Math.ceil(minutes / 60);
  const wait = minutes < 60 ? `${minutes} minute${minutes === 1 ? "" : "s"}` : `${hours} hour${hours === 1 ? "" : "s"}`;
  return `Too many failed sign-ins: this account is locked for ${wait}. Try again after that.`;
}
