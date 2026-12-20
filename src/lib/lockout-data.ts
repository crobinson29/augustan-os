import "server-only";
/** Reads and saves sign-in locks (rules in lockout.ts). */
import { db } from "@/lib/db";
import { afterFailure, isLocked, type LockState } from "./lockout";
import { normalizeEmail } from "./users";

/** The lock on an email address, if it's locked right now. */
export async function activeLock(email: string, now = new Date()): Promise<LockState | null> {
  const row = await db.signInLock.findUnique({ where: { email: normalizeEmail(email) } });
  return isLocked(row, now) ? row : null;
}

export async function recordFailedSignIn(email: string, now = new Date()): Promise<LockState> {
  const key = normalizeEmail(email);
  return db.$transaction(async (tx) => {
    const row = await tx.signInLock.findUnique({ where: { email: key } });
    const next = afterFailure(row, now);
    await tx.signInLock.upsert({ where: { email: key }, create: { email: key, ...next }, update: next });
    return next;
  });
}

export async function clearSignInLock(email: string): Promise<void> {
  await db.signInLock.deleteMany({ where: { email: normalizeEmail(email) } });
}
