"use server";

import { refresh } from "next/cache";
import type { Role } from "@/generated/prisma/enums";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { hasRole, roleLabels } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { createPasswordUser, isEmail, normalizeEmail } from "@/lib/users";

export type AddMemberState = {
  error?: string;
  /** Shown once to the admin, who passes it on privately. */
  added?: { name: string; email: string; temporaryPassword: string | null };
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
    return { name: values.name, email: values.email, temporaryPassword: created?.temporaryPassword ?? null };
  });
  refresh();
  return { added };
}
