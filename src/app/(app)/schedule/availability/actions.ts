"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { addTimeOff, removeTimeOff, saveAvailability } from "@/modules/scheduling/availability-data";

// Availability and time off: members and above (the people who make the schedule).

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

function back(entity: string, shop: string, key: "error" | "done", message: string): never {
  redirect(`/schedule/availability?${new URLSearchParams({ entity, shop, [key]: message })}`);
}

async function target(organizationId: string, form: FormData) {
  return db.location.findFirst({ where: { id: text(form, "shop"), entity: { id: text(form, "entity"), organizationId } }, select: { id: true, entityId: true } });
}

export async function saveAvailabilityAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const shop = await target(ctx.organization.id, form);
  if (!shop) redirect("/schedule/availability");
  const r = await saveAvailability(ctx, shop.id, (k) => text(form, k), new Date().toISOString().slice(0, 10));
  if ("error" in r) back(shop.entityId, shop.id, "error", r.error);
  back(shop.entityId, shop.id, "done", r.saved ? `Availability saved for ${r.saved} ${r.saved === 1 ? "person" : "people"}.` : "Nothing changed.");
}

export async function addTimeOffAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const shop = await target(ctx.organization.id, form);
  if (!shop) redirect("/schedule/availability");
  const r = await addTimeOff(ctx, text(form, "employee"), { from: text(form, "from"), to: text(form, "to"), note: text(form, "note") });
  if ("error" in r) back(shop.entityId, shop.id, "error", r.error);
  back(shop.entityId, shop.id, "done", "Time off added. The schedule points out shifts on those days.");
}

export async function removeTimeOffAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const shop = await target(ctx.organization.id, form);
  if (!shop) redirect("/schedule/availability");
  const r = await removeTimeOff(ctx, text(form, "id"));
  if ("error" in r) back(shop.entityId, shop.id, "error", r.error);
  back(shop.entityId, shop.id, "done", "Time off removed.");
}
