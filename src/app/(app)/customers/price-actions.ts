"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { readPriceList } from "@/modules/purchasing/purchasing";
import { savePriceList } from "@/modules/purchasing/vendor-price-data";

/** Saves a vendor's price list (members). */
export async function savePriceListAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const contactId = String(form.get("contactId") ?? "");
  const back = (key: "error" | "done", message: string): never => redirect(`/customers/${encodeURIComponent(contactId)}?${new URLSearchParams({ [key]: message })}#prices`);
  const itemIds = form.getAll("item").map(String).slice(0, 500);
  const rows = readPriceList((n) => (form.has(n) ? String(form.get(n)) : null), itemIds);
  if ("error" in rows) back("error", rows.error);
  const changed = await savePriceList(ctx.organization.id, ctx.user.id, contactId, rows as Exclude<typeof rows, { error: string }>);
  if (changed === null) back("error", "Vendor not found.");
  back("done", changed ? `Price list saved (${changed} change${changed === 1 ? "" : "s"}).` : "Nothing changed.");
}
