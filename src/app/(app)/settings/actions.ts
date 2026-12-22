"use server";

import { refresh } from "next/cache";
import type { Role } from "@/generated/prisma/enums";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { hasRole, roleLabels } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { createPasswordUser, isEmail, normalizeEmail } from "@/lib/users";
import { emailConfigured } from "@/lib/email";
import { sendInviteEmail } from "@/lib/password-links";

export type AddMemberState = {
  error?: string;
  /** Shown once to the admin, who passes it on privately. */
  added?: { name: string; email: string; temporaryPassword: string | null; invited?: boolean; inviteError?: string };
  values?: { name: string; email: string; role: string };
};

const roles = Object.keys(roleLabels) as Role[];

/** Adds a person to the organization. Admins and owners; only owners can add owners. */
export async function addMember(_prev: AddMemberState, form: FormData): Promise<AddMemberState> {
  const ctx = await requireRole("ADMIN");
  const values = {
    name: String(form.get("name") ?? "").trim().replace(/\s+/g, " "),
    email: normalizeEmail(String(form.get("email") ?? "")),
    role: String(form.get("role") ?? ""),
  };
  const fail = (error: string): AddMemberState => ({ error, values });
  if (values.name.length < 2 || values.name.length > 100) return fail("Enter the person's name.");
  if (!isEmail(values.email)) return fail("Enter a valid email address.");
  const role = roles.find((r) => r === values.role);
  if (!role) return fail("Choose a role.");
  if (role === "OWNER" && !hasRole(ctx.role, "OWNER")) return fail("Only owners can add another owner.");

  const existing = await db.user.findUnique({
    where: { email: values.email },
    select: { id: true, memberships: { select: { organizationId: true } } },
  });
  if (existing?.memberships.some((m) => m.organizationId === ctx.organization.id)) return fail("That person is already a member.");
  // Organizations are kept apart: a login that belongs to another organization can't be pulled
  // into this one (and nothing about it, such as its name, is shown here).
  if (existing?.memberships.length) {
    return fail("That email is already used by an Augustan login of another organization. Use a different email for them.");
  }

  const added = await db.$transaction(async (tx) => {
    // Someone who already has an Augustan login keeps their password.
    const created = existing ? null : await createPasswordUser(tx, { name: values.name, email: values.email });
    const userId = existing?.id ?? created!.user.id;
    const membership = await tx.membership.create({
      data: { userId, organizationId: ctx.organization.id, role },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "Membership",
      objectId: membership.id,
      after: { email: values.email, role },
    });
    return { userId, name: values.name, email: values.email, temporaryPassword: created?.temporaryPassword ?? null };
  });
  refresh();
  const { userId, ...shown } = added;
  // With email set up (and the box ticked), a new login gets a link to choose its own password;
  // the temporary password is shown only if that email couldn't be sent.
  if (shown.temporaryPassword && form.get("invite") === "on" && emailConfigured()) {
    const r = await sendInviteEmail({ userId, organizationId: ctx.organization.id, invitedBy: ctx.user.name });
    if (r.sent) return { added: { ...shown, temporaryPassword: null, invited: true } };
    return { added: { ...shown, inviteError: r.error ?? "The email couldn't be sent." } };
  }
  return { added: shown };
}

export type PasswordLinkState = { error?: string; sentTo?: string };

/**
 * Emails a member a 7-day link to choose a password (e.g. they forgot it, or the invite ran out).
 * Admins and owners; only owners for an owner. The admin never sees the link.
 */
export async function emailPasswordLink(_prev: PasswordLinkState, form: FormData): Promise<PasswordLinkState> {
  const ctx = await requireRole("ADMIN");
  const membership = await db.membership.findFirst({
    where: { id: String(form.get("membershipId") ?? ""), organizationId: ctx.organization.id },
    select: { id: true, role: true, userId: true, user: { select: { email: true } } },
  });
  if (!membership) return { error: "That person isn't a member." };
  if (!emailConfigured()) return { error: "Email isn't set up." };
  if (membership.userId === ctx.user.id) return { error: "Use Change password for your own login." };
  if (membership.role === "OWNER" && !hasRole(ctx.role, "OWNER")) return { error: "Only owners can send an owner a password link." };
  const r = await sendInviteEmail({ userId: membership.userId, organizationId: ctx.organization.id, invitedBy: ctx.user.name });
  if (!r.sent) return { error: r.error ?? "The email couldn't be sent." };
  await recordAudit(db, {
    organizationId: ctx.organization.id,
    actorId: ctx.user.id,
    action: "update",
    objectType: "Membership",
    objectId: membership.id,
    after: { passwordLinkEmailed: true },
  });
  return { sentTo: membership.user.email };
}
