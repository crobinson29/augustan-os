import "server-only";
import { randomBytes } from "node:crypto";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { INVITE_LINK_DAYS, inviteEmail, passwordResetEmail, withoutLink } from "@/lib/email-format";

/**
 * Links that let someone choose a password, sent by email. Both use Better Auth's own reset
 * tokens (table `verifications`, "reset-password:<token>", used once), so the page that takes the
 * new password is the same: /reset-password. The link itself is never saved in the outbox.
 * - Forgot password: Better Auth makes the token (an hour) and calls `sendResetPasswordEmail`.
 * - Invite (Settings → Add a person, or "Email a password link"): we make a token for 7 days.
 */
export async function sendResetPasswordEmail(user: { id: string; name: string; email: string }, url: string) {
  const membership = await db.membership.findFirst({ where: { userId: user.id }, orderBy: { createdAt: "asc" }, select: { organizationId: true } });
  const email = passwordResetEmail({ name: user.name, url });
  await sendEmail({
    organizationId: membership?.organizationId ?? null,
    kind: "password-reset",
    to: [user.email],
    ...email,
    savedText: withoutLink(email.text, url),
  });
}

/** Emails a 7-day link to choose a password. Returns whether it was sent. */
export async function sendInviteEmail(input: {
  userId: string;
  organizationId: string;
  invitedBy: string;
}): Promise<{ sent: boolean; error?: string }> {
  const [user, org] = await Promise.all([
    db.user.findUnique({ where: { id: input.userId }, select: { id: true, name: true, email: true } }),
    db.organization.findUnique({ where: { id: input.organizationId }, select: { name: true } }),
  ]);
  if (!user || !org) return { sent: false, error: "That person wasn't found." };
  const ctx = await auth.$context;
  const token = randomBytes(18).toString("base64url");
  await ctx.internalAdapter.createVerificationValue({
    value: user.id,
    identifier: `reset-password:${token}`,
    expiresAt: new Date(Date.now() + INVITE_LINK_DAYS * 86_400_000),
  });
  const url = `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent("/reset-password?welcome=1")}`;
  const email = inviteEmail({ name: user.name, organizationName: org.name, invitedBy: input.invitedBy, url });
  const r = await sendEmail({ organizationId: input.organizationId, kind: "invite", to: [user.email], ...email, savedText: withoutLink(email.text, url) });
  return r.sent ? { sent: true } : { sent: false, error: r.error };
}
