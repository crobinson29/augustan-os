"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { createTimeClock, revokeTimeClock, setClockPin } from "@/modules/scheduling/time-clock-data";

// Setting up the time clock: admins and owners only, since a clock link and the PINs decide
// whose hours go into timecards (and from there into pay runs).

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

function back(shop: { id: string; entityId: string } | null, key: "error" | "done", message: string): never {
  const q: Record<string, string> = shop ? { entity: shop.entityId, shop: shop.id } : {};
  redirect(`/schedule/time-clock?${new URLSearchParams({ ...q, [key]: message })}`);
}

export type AddClockState = { error?: string; token?: string; name?: string };

/** Makes a clock link. The code comes back once, to this form only (it's never stored or put in an address). */
export async function addClockAction(_prev: AddClockState, form: FormData): Promise<AddClockState> {
  const ctx = await requireRole("ADMIN");
  const result = await createTimeClock(ctx, text(form, "shop"), text(form, "name"), text(form, "timeZone"));
  if ("error" in result) return { error: result.error };
  // The clock list on the page shows the new clock (the form keeps showing its link).
  refresh();
  return { token: result.token, name: text(form, "name").trim() };
}

export async function revokeClockAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const clock = await db.timeClock.findFirst({
    where: { id: text(form, "clock"), entity: { organizationId: ctx.organization.id } },
    select: { location: { select: { id: true, entityId: true } } },
  });
  const result = await revokeTimeClock(ctx, text(form, "clock"));
  if ("error" in result || !clock) back(clock?.location ?? null, "error", "error" in result ? result.error : "That time clock wasn't found.");
  back(clock.location, "done", "Time clock turned off. Its link no longer works.");
}

export async function setPinAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const shop = await db.location.findFirst({
    where: { id: text(form, "shop"), entity: { organizationId: ctx.organization.id } },
    select: { id: true, entityId: true },
  });
  const remove = text(form, "remove") === "yes";
  const result = await setClockPin(ctx, text(form, "employee"), remove ? null : text(form, "pin"));
  if ("error" in result) back(shop, "error", result.error);
  back(shop, "done", result.done === "set" ? "PIN saved. Tell the person their PIN; it isn't shown again." : "PIN removed.");
}
