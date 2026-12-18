/**
 * Creating sign-in accounts without open sign-up: used by Settings → Add a person and by
 * the create-user command (scripts/create-user.ts). New people get a temporary password,
 * shown once to whoever created them; they change it after signing in.
 */
import { randomInt } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import type { Prisma } from "@/generated/prisma/client";

// No look-alike characters (0/O, 1/l/I), so it can be read out or typed from paper.
const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** e.g. "k7Qm-xP4n-Tz8w-Hc3r": 16 random characters, about 92 bits. */
export function temporaryPassword(): string {
  const groups = Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join(""),
  );
  return groups.join("-");
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 200;
}

type Writer = Pick<Prisma.TransactionClient, "user" | "account">;

/** Creates a person who signs in with email + the returned temporary password. */
export async function createPasswordUser(
  tx: Writer,
  input: { name: string; email: string },
): Promise<{ user: { id: string; email: string; name: string }; temporaryPassword: string }> {
  const password = temporaryPassword();
  const user = await tx.user.create({
    data: { name: input.name, email: normalizeEmail(input.email), emailVerified: false },
    select: { id: true, email: true, name: true },
  });
  // Same shape Better Auth uses for email + password accounts.
  await tx.account.create({
    data: {
      userId: user.id,
      providerId: "credential",
      accountId: user.id,
      password: await hashPassword(password),
    },
  });
  return { user, temporaryPassword: password };
}
