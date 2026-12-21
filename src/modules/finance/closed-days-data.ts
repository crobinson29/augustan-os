// Shop closed days (Settings → Closed days, and "Mark as closed" on the Incomplete badge):
// days with no POS sales expected. Admins and owners only (checked by the actions); audited.
import "server-only";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";

const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** The shop, if it belongs to the signed-in organization. */
async function ownShop(ctx: MemberContext, locationId: string) {
  return db.location.findFirst({
    where: { id: locationId, entity: { organizationId: ctx.organization.id } },
    select: { id: true, name: true, closedWeekdays: true },
  });
}

/** Marks days closed for a shop (days already marked are left as they are). */
export async function markClosed(ctx: MemberContext, locationId: string, days: readonly string[], note: string | null) {
  const shop = await ownShop(ctx, locationId);
  if (!shop) return { error: "That shop wasn't found." };
  const added = await db.$transaction(async (tx) => {
    const r = await tx.shopClosedDay.createMany({
      data: days.map((d) => ({ locationId, date: day(d), note, createdById: ctx.user.id })),
      skipDuplicates: true,
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "ShopClosedDay",
      objectId: locationId,
      after: auditJson({ shop: shop.name, from: days[0], to: days.at(-1), days: days.length, added: r.count, note }),
    });
    return r.count;
  });
  return { added };
}

/** Removes closed days (one, or a run of them listed together), all from one shop. */
export async function removeClosedDays(ctx: MemberContext, ids: string[]) {
  const wanted = [...new Set(ids.filter(Boolean))].slice(0, 400);
  if (wanted.length === 0) return { error: "Choose the closed days to remove." };
  const rows = await db.shopClosedDay.findMany({
    where: { id: { in: wanted }, location: { entity: { organizationId: ctx.organization.id } } },
    orderBy: { date: "asc" },
    select: { id: true, date: true, note: true, location: { select: { id: true, name: true } } },
  });
  if (rows.length === 0) return { error: "Those closed days weren't found." };
  const shop = rows[0].location;
  if (rows.some((r) => r.location.id !== shop.id)) return { error: "Remove one shop's days at a time." };
  await db.$transaction(async (tx) => {
    await tx.shopClosedDay.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "delete",
      objectType: "ShopClosedDay",
      objectId: shop.id,
      before: auditJson({ shop: shop.name, dates: rows.map((r) => r.date.toISOString().slice(0, 10)), note: rows[0].note }),
    });
  });
  return { ok: true, count: rows.length };
}

/** Sets the weekdays a shop is always closed. */
export async function setClosedWeekdays(ctx: MemberContext, locationId: string, weekdays: number[]) {
  const shop = await ownShop(ctx, locationId);
  if (!shop) return { error: "That shop wasn't found." };
  await db.$transaction(async (tx) => {
    await tx.location.update({ where: { id: locationId }, data: { closedWeekdays: weekdays } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "Location",
      objectId: locationId,
      before: { closedWeekdays: shop.closedWeekdays },
      after: { closedWeekdays: weekdays },
    });
  });
  return { ok: true };
}
