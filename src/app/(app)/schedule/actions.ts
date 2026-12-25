"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { isDay, weekStart } from "@/modules/finance/flash";
import { readTargetLabor } from "@/modules/scheduling/schedule";
import { autoFillWeek, copyLastWeek, publishWeek, saveWeek, setTargetLabor } from "@/modules/scheduling/schedule-data";
import { emailWeekToStaff } from "@/modules/scheduling/schedule-email-data";
import { textWeekToStaff } from "@/modules/scheduling/schedule-text-data";
import { decideSwap } from "@/modules/scheduling/swap-data";

// Members and above make the schedule; it shows hours, not anyone's pay.
// The labor target is a company setting, so only admins change it.

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

function back(entity: string, shop: string, week: string, key: "error" | "done", message: string): never {
  redirect(`/schedule?${new URLSearchParams({ entity, shop, week, [key]: message })}`);
}

/** The company, shop and week a form is about, checked against the organization. */
async function target(organizationId: string, form: FormData) {
  const shop = await db.location.findFirst({
    where: { id: text(form, "shop"), entity: { id: text(form, "entity"), organizationId } },
    select: { id: true, entityId: true, archivedAt: true },
  });
  const typed = text(form, "week");
  const week = isDay(typed) ? weekStart(typed) : "";
  return { shop, week };
}

export async function saveWeekAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule");
  const cells = new Map<string, string>();
  for (const [k, v] of form.entries()) if (k.startsWith("c_") && typeof v === "string") cells.set(k, v);
  const rows = form.getAll("row").map(String);
  const result = await saveWeek(ctx, shop.entityId, shop.id, week, rows, cells);
  if ("error" in result) back(shop.entityId, shop.id, week, "error", result.error);
  back(shop.entityId, shop.id, week, "done", result.saved ? `Saved ${result.saved} shift${result.saved === 1 ? "" : "s"}.` : "Saved: no shifts this week.");
}

export async function copyWeekAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule");
  const result = await copyLastWeek(ctx, shop.entityId, shop.id, week);
  if ("error" in result) back(shop.entityId, shop.id, week, "error", result.error);
  const left = result.skipped.length ? ` Left out (not working here then): ${result.skipped.join(", ")}.` : "";
  back(shop.entityId, shop.id, week, "done", `Copied ${result.saved} shifts from last week.${left}`);
}

/** Fills an empty week automatically as a draft (members and above, like Copy last week). */
export async function autoFillAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule");
  const r = await autoFillWeek(ctx, shop.entityId, shop.id, week, text(form, "hours"), Number(text(form, "perShift") || "1"));
  if ("error" in r) back(shop.entityId, shop.id, week, "error", r.error);
  const list = (items: string[], sep: string) => [...items.slice(0, 4), ...(items.length > 4 ? [`(${items.length - 4} more)`] : [])].join(sep);
  const parts = [
    `Filled ${r.saved} shift${r.saved === 1 ? "" : "s"} ${r.basis === "history" ? "from the last 4 weeks" : "from the opening hours"}. It's a draft: check it, change anything, then publish.`,
  ];
  if (r.notes.length) parts.push(list(r.notes, " "));
  if (r.unfilled.length) parts.push(`Nobody was free for: ${list(r.unfilled, "; ")}.`);
  back(shop.entityId, shop.id, week, "done", parts.join(" "));
}

export async function publishWeekAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule");
  await publishWeek(ctx, shop.id, week);
  back(shop.entityId, shop.id, week, "done", "Published. Download it for staff with “Download for staff”.");
}

export async function emailScheduleAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule");
  const r = await emailWeekToStaff(ctx, shop.id, week);
  if ("error" in r) back(shop.entityId, shop.id, week, "error", r.error);
  const parts = [`Emailed ${r.sent} ${r.sent === 1 ? "person" : "people"} their shifts.`];
  if (r.skipped) parts.push(`${r.skipped} already had this version.`);
  if (r.failed) parts.push(`${r.failed} couldn't be sent (Settings → Email lists why); press again to retry.`);
  if (r.noEmail.length) parts.push(`No email on their employee page: ${r.noEmail.join(", ")}.`);
  back(shop.entityId, shop.id, week, r.failed ? "error" : "done", parts.join(" "));
}

export async function targetLaborAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule");
  const read = readTargetLabor(text(form, "target"));
  if ("error" in read) back(shop.entityId, shop.id, week, "error", read.error);
  await setTargetLabor(ctx, shop.entityId, read.bp);
  back(shop.entityId, shop.id, week, "done", read.bp === null ? "Labor target removed." : "Labor target saved.");
}

/** Approves or declines a shift swap staff arranged on the time clock tablet (members and above). */
export async function decideSwapAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule");
  const r = await decideSwap(ctx, text(form, "swap"), text(form, "decision") === "approve");
  if ("error" in r) back(shop.entityId, shop.id, week, "error", r.error);
  back(shop.entityId, shop.id, week, "done", r.message);
}

export async function textScheduleAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const { shop, week } = await target(ctx.organization.id, form);
  if (!shop || !week) redirect("/schedule");
  const r = await textWeekToStaff(ctx, shop.id, week);
  if ("error" in r) back(shop.entityId, shop.id, week, "error", r.error);
  const parts = [`Texted ${r.sent} ${r.sent === 1 ? "person" : "people"} their shifts.`];
  if (r.skipped) parts.push(`${r.skipped} already had this version.`);
  if (r.failed) parts.push(`${r.failed} couldn't be sent; press again to retry.`);
  if (r.notAgreed.length) parts.push(`Not signed up for texts: ${r.notAgreed.join(", ")}.`);
  if (r.stopped.length) parts.push(`Replied STOP: ${r.stopped.join(", ")}.`);
  back(shop.entityId, shop.id, week, r.failed ? "error" : "done", parts.join(" "));
}
