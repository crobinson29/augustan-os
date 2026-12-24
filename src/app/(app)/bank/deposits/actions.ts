"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { fetchSquarePayouts, payoutSummary } from "@/modules/finance/square-payout-data";

/** Fetches the company's Square deposits now (members; read-only at Square, nothing posted). */
export async function fetchDepositsAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = String(form.get("entity") ?? "");
  const r = await fetchSquarePayouts(ctx.organization.id, entity, { actorId: ctx.user.id });
  const key = r.error ? "error" : "done";
  redirect(`/bank/deposits?${new URLSearchParams({ entity, [key]: payoutSummary(r) })}`);
}
