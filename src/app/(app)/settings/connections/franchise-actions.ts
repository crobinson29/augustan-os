"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";

/** Settings → Connections → Franchise fees: on or off for the whole organization (admins and owners). */
export async function setFranchiseFeesAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const on = String(form.get("on") ?? "") === "true";
  await db.$transaction(async (tx) => {
    const before = await tx.organization.findUniqueOrThrow({ where: { id: ctx.organization.id }, select: { franchiseFeesEnabled: true } });
    if (before.franchiseFeesEnabled === on) return;
    await tx.organization.update({ where: { id: ctx.organization.id }, data: { franchiseFeesEnabled: on } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "Organization", objectId: ctx.organization.id, before: { franchiseFeesEnabled: before.franchiseFeesEnabled }, after: { franchiseFeesEnabled: on } });
  });
  revalidatePath("/", "layout");
  redirect(`/settings/connections?${new URLSearchParams({ done: on ? "Franchise fees turned on." : "Franchise fees turned off. Nothing was deleted: turn them on again to see them." })}`);
}
