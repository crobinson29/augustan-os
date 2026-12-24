"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { fetchMenuSales, importProductMix, saveMenuLinks } from "@/modules/inventory/theoretical-data";

const back = (entity: string, key: "error" | "done", text: string, extra: Record<string, string> = {}): never =>
  redirect(`/inventory/menu?${new URLSearchParams({ entity, ...extra, [key]: text })}`);

/** Saves which recipe each POS menu item is (members). */
export async function saveMenuLinksAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = String(form.get("entity") ?? "");
  const ids = form.getAll("item").map(String);
  const choices = ids.map((posItemId) => ({ posItemId, name: String(form.get(`name:${posItemId}`) ?? ""), choice: String(form.get(`link:${posItemId}`) ?? "") }));
  const done = await saveMenuLinks(ctx, entity, choices);
  back(entity, "done", done, { from: String(form.get("from") ?? ""), to: String(form.get("to") ?? "") });
}

/** Reads a product-mix CSV for one shop (members). */
export async function importProductMixAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = String(form.get("entity") ?? "");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) back(entity, "error", "Choose the product-mix CSV file.");
  if ((file as File).size > 3 * 1024 * 1024) back(entity, "error", "The file is over 3 MB: export fewer days at a time.");
  const dateText = String(form.get("date") ?? "").trim();
  if (dateText && !parseEntryDate(dateText)) back(entity, "error", "The day isn't a date.");
  const r = await importProductMix(ctx, { entityId: entity, locationId: String(form.get("shop") ?? ""), text: await (file as File).text(), fileDate: dateText || null });
  if ("error" in r) back(entity, "error", r.error);
  const ok = r as { days: number; items: number; problems: string[] };
  back(entity, "done", `Read ${ok.items} item line${ok.items === 1 ? "" : "s"} over ${ok.days} day${ok.days === 1 ? "" : "s"}.${ok.problems.length ? ` Left out: ${ok.problems.slice(0, 3).join(" ")}${ok.problems.length > 3 ? ` (+${ok.problems.length - 3} more)` : ""}` : ""}`);
}

/** Fetches menu item sales from the POS for days without them (members). */
export async function fetchMenuSalesAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = String(form.get("entity") ?? "");
  const from = String(form.get("from") ?? "");
  const to = String(form.get("to") ?? "");
  if (!parseEntryDate(from) || !parseEntryDate(to) || from > to) back(entity, "error", "Choose a start and end day.");
  const message = await fetchMenuSales(ctx, entity, from, to);
  back(entity, "done", message, { from, to });
}
