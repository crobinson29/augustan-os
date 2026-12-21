"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { isDay, weekStart } from "@/modules/finance/flash";
import { approveTimecards, copyScheduleToTimecards, saveWeek } from "@/modules/scheduling/schedule-data";

// Managers (members and above) type the hours worked; admins and owners approve them, since
// approved timecards fill pay runs.

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

function back(entity: string, shop: string, week: string, key: "error" | "done", message: string): never {
  redirect(`/schedule/timecards?${new URLSearchParams({ entity, shop, week, [key]: message })}`);
}

/** The company, shop and week a form is about, checked against the organization. */
async function target(organizationId: string, form: FormData) {
  const shop = await db.location.findFirst({
    where: { id: text(form, "shop"), entity: { id: text(form, "entity"), organizationId } },
    select: { id: true, entityId: true },
  });
  const typed = text(form, "week");
  return { shop, week: isDay(typed) ? weekStart(typed) : "" };
}

export async function saveTimecardsAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule/timecards");
  const cells = new Map<string, string>();
  for (const [k, v] of form.entries()) if (k.startsWith("c_") && typeof v === "string") cells.set(k, v);
  const result = await saveWeek(ctx, shop.entityId, shop.id, week, form.getAll("row").map(String), cells, "WORKED");
  if ("error" in result) back(shop.entityId, shop.id, week, "error", result.error);
  back(shop.entityId, shop.id, week, "done", `Saved ${result.saved} timecard shift${result.saved === 1 ? "" : "s"}. An admin or owner approves the week once it's over.`);
}

export async function copyScheduleAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule/timecards");
  const result = await copyScheduleToTimecards(ctx, shop.entityId, shop.id, week);
  if ("error" in result) back(shop.entityId, shop.id, week, "error", result.error);
  back(shop.entityId, shop.id, week, "done", `Copied ${result.saved} shifts from the schedule. Change what was different, then save.`);
}

export async function approveTimecardsAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule/timecards");
  const result = await approveTimecards(ctx, shop.id, week);
  if ("error" in result) back(shop.entityId, shop.id, week, "error", result.error);
  back(shop.entityId, shop.id, week, "done", "Timecards approved. Pay runs can now fill hours from them.");
}
