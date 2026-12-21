"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { MoneyError, parseMoney } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { setApproval } from "@/modules/finance/approvals-data";
import { PostingError } from "@/modules/finance/post-entry";

/** Turns approval of typed-in entries on or off for one company. Admins and owners. */
export async function saveApprovalAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  const entityId = String(form.get("entityId") ?? "");
  const required = form.get("required") === "on";
  const go = (kind: "error" | "done", message: string): never =>
    redirect(`/settings/approvals?entity=${encodeURIComponent(entityId)}&${kind}=${encodeURIComponent(message)}`);

  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId: ctx.organization.id },
    select: { currency: true },
  });
  if (!entity) go("error", "Company not found.");

  const raw = String(form.get("minAmount") ?? "").trim();
  let minAmount = 0n;
  if (raw) {
    try {
      minAmount = parseMoney(raw, entity!.currency).amount;
    } catch (error) {
      if (error instanceof MoneyError) go("error", "Enter the amount as a number, e.g. 500.");
      throw error;
    }
    if (minAmount < 0n) go("error", "The amount can't be below zero.");
  }

  try {
    await setApproval(ctx, entityId, required, minAmount);
  } catch (error) {
    if (error instanceof PostingError) go("error", error.message);
    throw error;
  }
  go("done", required ? "Saved. Typed-in entries now wait for approval." : "Saved. Typed-in entries go straight into the books.");
}
