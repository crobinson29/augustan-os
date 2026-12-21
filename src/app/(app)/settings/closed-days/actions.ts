"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { safeReturn } from "@/modules/documents/documents";
import { parseRangeList, readClosedRanges, readWeekdays } from "@/modules/finance/completeness";
import { markClosed, removeClosedDays, setClosedWeekdays } from "@/modules/finance/closed-days-data";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** Back to the page the form was on, with a notice. */
function back(form: FormData, key: "error" | "done", message: string): never {
  const to = safeReturn(text(form, "returnTo"), "/settings/closed-days");
  const [path, query = ""] = to.split("?");
  const params = new URLSearchParams(query);
  params.set(key, message);
  redirect(`${path}?${params}`);
}

/** Marks days closed: a from/to pair from Settings, or the badge's "from:to,…" list. */
export async function markClosedAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const ranges = form.has("ranges") ? parseRangeList(text(form, "ranges")) : [{ from: text(form, "from"), to: text(form, "to") }];
  const read = readClosedRanges(ranges, new Date().toISOString().slice(0, 10));
  if ("error" in read) back(form, "error", read.error);
  const note = text(form, "note").trim().slice(0, 120) || null;
  const result = await markClosed(ctx, text(form, "locationId"), read.days, note);
  if ("error" in result && result.error) back(form, "error", result.error);
  back(form, "done", `Marked ${read.days.length} day${read.days.length === 1 ? "" : "s"} as closed.`);
}

export async function removeClosedDayAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const result = await removeClosedDays(ctx, form.getAll("id").map(String));
  if ("error" in result && result.error) back(form, "error", result.error);
  const count = "count" in result ? (result.count ?? 0) : 0;
  back(form, "done", count === 1 ? "Closed day removed." : `${count} closed days removed.`);
}

export async function closedWeekdaysAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const result = await setClosedWeekdays(ctx, text(form, "locationId"), readWeekdays(form.getAll("weekday").map(String)));
  if ("error" in result && result.error) back(form, "error", result.error);
  back(form, "done", "Weekly closing days saved.");
}
