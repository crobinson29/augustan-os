"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { applyBillItemCosts } from "@/modules/inventory/bill-costs-data";
import { PostingError } from "@/modules/finance/post-entry";

/** "Update item costs" on a bill: each line's chosen item (line_<id> = item id, blank = none). */
export async function billItemCostsAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const billId = String(form.get("billId") ?? "");
  const back = (key: "error" | "done", message: string): never => redirect(`/bills/${encodeURIComponent(billId)}?${new URLSearchParams({ [key]: message })}`);
  const choices = new Map<string, string>();
  for (const [k, v] of form.entries()) {
    if (k.startsWith("line_") && typeof v === "string" && v) choices.set(k.slice(5), v);
  }
  if (!choices.size) back("error", "Choose the item for at least one line.");
  let changed = 0;
  try {
    changed = await applyBillItemCosts(ctx.organization.id, ctx.user.id, billId, choices);
  } catch (e) {
    if (e instanceof PostingError) back("error", e.message);
    throw e;
  }
  back("done", changed ? `Updated the cost of ${changed} item${changed === 1 ? "" : "s"} from this bill.` : "The items already have these costs.");
}
