"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { removePayConnection, savePayConnection } from "@/modules/operations/pay-link-data";

const back = (entity: string, key: "error" | "done", message: string): never =>
  redirect(`/settings/connections?${new URLSearchParams({ entity, [key]: message })}#online-payments`);

/** Settings → Connections → Online invoice payments: connect or change Stripe (admins and owners). */
export async function savePayAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = String(form.get("entityId") ?? "");
  const r = await savePayConnection(ctx, entity, String(form.get("key") ?? ""), String(form.get("depositAccountId") ?? ""));
  if ("error" in r) return back(entity, "error", r.error);
  back(entity, "done", r.done);
}

export async function removePayAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = String(form.get("entityId") ?? "");
  await removePayConnection(ctx, entity);
  back(entity, "done", "Stripe disconnected. Pay links stop working until it is connected again.");
}
