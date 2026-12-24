import "server-only";
import { recordAudit } from "@/lib/audit";
import { parseCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { datesFrom } from "@/modules/finance/toast-api";
import { ToastApiError, ToastTimeUp } from "@/modules/finance/toast-client";
import { posClientFor, toastSettingsFor } from "@/modules/finance/toast-sync";
import { costBook, usageSincePrevious } from "./inventory-data";
import { recipeCost } from "./inventory";
import { linkSales, mergeItemSales, readProductMix, theoreticalByItem, usageRows, usageSummary, type PosItemSale } from "./theoretical";

/**
 * Theoretical vs actual usage, database side: menu item sales (POS link, product-mix files), links from POS items to
 * recipes, and the report for a finished count. Nothing here touches the books.
 */

const DAY = 86_400_000;
const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** Sales per POS item for a company over some days (every shop, or one), with the link of each. */
export async function menuOverview(organizationId: string, entityId: string, from: string, to: string, locationId?: string) {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true, currency: true } });
  if (!entity) return null;
  const where = { location: { entityId: entity.id }, date: { gte: day(from), lte: day(to) }, ...(locationId ? { locationId } : {}) };
  const [grouped, names, links, recipes, daysWithData] = await Promise.all([
    db.posItemSale.groupBy({ by: ["posItemId"], where, _sum: { quantityMilli: true, netCents: true } }),
    db.posItemSale.findMany({ where, distinct: ["posItemId"], orderBy: { date: "desc" }, select: { posItemId: true, name: true } }),
    db.posMenuLink.findMany({ where: { entityId: entity.id }, select: { posItemId: true, name: true, recipeId: true, ignored: true } }),
    db.recipe.findMany({ where: { entityId: entity.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, menuPrice: true } }),
    db.posItemSale.groupBy({ by: ["locationId", "date"], where }),
  ]);
  const nameOf = new Map(names.map((n) => [n.posItemId, n.name]));
  const sales: PosItemSale[] = grouped
    .map((g) => ({ posItemId: g.posItemId, name: nameOf.get(g.posItemId) ?? g.posItemId, quantityMilli: g._sum.quantityMilli ?? 0n, netCents: g._sum.netCents ?? 0n }))
    .sort((a, b) => Number(b.netCents - a.netCents) || a.name.localeCompare(b.name));
  const linkMap = new Map(links.map((l) => [l.posItemId, l]));
  return { entity, sales, links: linkMap, recipes, shopDays: daysWithData.length };
}

/** Saves the links typed on the Menu items tab: each POS item → a recipe, "not food", or nothing. Members. Audited with counts. */
export async function saveMenuLinks(ctx: MemberContext, entityId: string, choices: { posItemId: string; name: string; choice: string }[]): Promise<string> {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id }, select: { id: true } });
  if (!entity) throw new Error("Company not found.");
  const recipeIds = new Set((await db.recipe.findMany({ where: { entityId: entity.id }, select: { id: true } })).map((r) => r.id));
  let linked = 0;
  let ignored = 0;
  let cleared = 0;
  await db.$transaction(async (tx) => {
    for (const c of choices.slice(0, 1000)) {
      const posItemId = c.posItemId.slice(0, 120);
      if (!posItemId) continue;
      if (c.choice === "") {
        cleared += (await tx.posMenuLink.deleteMany({ where: { entityId: entity.id, posItemId } })).count;
        continue;
      }
      const ignore = c.choice === "ignore";
      if (!ignore && !recipeIds.has(c.choice)) continue;
      const data = { name: c.name.slice(0, 200), recipeId: ignore ? null : c.choice, ignored: ignore };
      await tx.posMenuLink.upsert({ where: { entityId_posItemId: { entityId: entity.id, posItemId } }, create: { entityId: entity.id, posItemId, ...data }, update: data });
      if (ignore) ignored++;
      else linked++;
    }
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "PosMenuLinks", objectId: entity.id, after: { linked, ignored, cleared } });
  });
  return `Saved: ${linked} linked to recipes, ${ignored} marked not food${cleared ? `, ${cleared} unlinked` : ""}.`;
}

/** A product-mix file for one shop: each day in it replaces that shop's item sales for the day. Members. */
export async function importProductMix(ctx: MemberContext, p: { entityId: string; locationId: string; text: string; fileDate: string | null }): Promise<{ error: string } | { days: number; items: number; problems: string[] }> {
  const shop = await db.location.findFirst({ where: { id: p.locationId, entityId: p.entityId, entity: { organizationId: ctx.organization.id } }, select: { id: true, entity: { select: { currency: true } } } });
  if (!shop) return { error: "Choose the shop the file is for." };
  const read = readProductMix(parseCsv(p.text), p.fileDate, shop.entity.currency);
  if ("error" in read) return read;
  let items = 0;
  await db.$transaction(async (tx) => {
    for (const [date, sales] of read.days) {
      await tx.posItemSale.deleteMany({ where: { locationId: shop.id, date: day(date) } });
      await tx.posItemSale.createMany({ data: sales.map((s) => ({ locationId: shop.id, date: day(date), posItemId: s.posItemId, name: s.name, quantityMilli: s.quantityMilli, netCents: s.netCents, source: "file" })) });
      items += sales.length;
    }
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "PosItemSales", objectId: shop.id, after: { days: read.days.size, items, from: "file" } });
  });
  return { days: read.days.size, items, problems: read.problems };
}

/** Time spent asking the POS in one request (the page allows 60 s). */
const FETCH_BUDGET_MS = 40_000;

/**
 * Asks the POS for menu item sales on days that don't have them yet (every linked shop of the company), for theoretical
 * usage. Up to 31 days; stops when time runs out and says so (press again to carry on). Never touches the books.
 */
export async function fetchMenuSales(ctx: MemberContext, entityId: string, from: string, to: string): Promise<string> {
  const dates = datesFrom(from, to);
  if (dates.length === 0 || dates.length > 31) return "Choose up to 31 days.";
  const settings = await toastSettingsFor(ctx.organization.id);
  if ("problem" in settings) return settings.problem;
  const shops = await db.location.findMany({ where: { entityId, entity: { organizationId: ctx.organization.id }, archivedAt: null, toastGuid: { not: null } }, select: { id: true, name: true, toastGuid: true } });
  if (shops.length === 0) return "No shop is linked to a POS location yet (Settings → Connections → 2. Locations).";
  const have = await db.posItemSale.groupBy({ by: ["locationId", "date"], where: { locationId: { in: shops.map((s) => s.id) }, date: { gte: day(from), lte: day(to) } } });
  const done = new Set(have.map((h) => `${h.locationId}:${h.date.toISOString().slice(0, 10)}`));
  const client = posClientFor(settings);
  client.deadline = Date.now() + FETCH_BUDGET_MS;
  let fetched = 0;
  let empty = 0;
  let left = 0;
  try {
    for (const shop of shops) {
      for (const date of dates) {
        if (done.has(`${shop.id}:${date}`)) continue;
        const total = await client.dayTotals(shop.toastGuid!, date);
        const items = total.items ?? [];
        if (items.length === 0) {
          empty++;
          continue;
        }
        await db.posItemSale.createMany({ data: items.map((i) => ({ locationId: shop.id, date: day(date), posItemId: i.posItemId, name: i.name.slice(0, 200), quantityMilli: i.quantityMilli, netCents: i.netCents, source: "pos-link" })), skipDuplicates: true });
        fetched++;
      }
    }
  } catch (e) {
    if (e instanceof ToastTimeUp) left = 1;
    else if (e instanceof ToastApiError) return `Stopped after ${fetched} shop-day${fetched === 1 ? "" : "s"}: ${e.message}`;
    else throw e;
  }
  await recordAudit(db, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "PosItemSales", objectId: entityId, after: { shopDays: fetched, from: "pos-link" } });
  return `${fetched} shop-day${fetched === 1 ? "" : "s"} of item sales fetched${empty ? `, ${empty} with none` : ""}.${left ? " Out of time: press Fetch again to carry on." : ""}`;
}

/**
 * The report on a finished count: what the menu items sold since the shop's previous finished count should have used
 * (recipes at this count's costs) against what was used: in dollars (books: start + purchases − end) and per
 * ingredient (counts, deliveries received on purchase orders, transfers).
 */
export async function countUsageReport(organizationId: string, countId: string) {
  const count = await db.inventoryCount.findFirst({
    where: { id: countId, entity: { organizationId }, status: "FINISHED" },
    select: { id: true, entityId: true, locationId: true, date: true, value: true, lines: { select: { itemId: true, quantityMilli: true, unitCost: true } } },
  });
  if (!count) return null;
  const usage = await usageSincePrevious(count);
  if (!usage) return { kind: "no-previous" as const };
  const prev = usage.previous;
  const after = new Date(prev.date.getTime() + DAY);
  const window = { gte: after, lte: count.date };
  const [salesRows, links, prevLines, receipts, moves, book] = await Promise.all([
    db.posItemSale.findMany({ where: { locationId: count.locationId, date: window }, select: { posItemId: true, name: true, quantityMilli: true, netCents: true, date: true } }),
    db.posMenuLink.findMany({ where: { entityId: count.entityId }, select: { posItemId: true, recipeId: true, ignored: true } }),
    db.inventoryCountLine.findMany({ where: { countId: prev.id }, select: { itemId: true, quantityMilli: true } }),
    db.purchaseReceiptLine.findMany({
      where: { receipt: { billDate: window, order: { locationId: count.locationId, entityId: count.entityId } }, orderLine: { itemId: { not: null } } },
      select: { quantityMilli: true, orderLine: { select: { itemId: true } } },
    }),
    db.inventoryMovement.findMany({
      where: { entityId: count.entityId, undoneAt: null, date: window, OR: [{ locationId: count.locationId }, { toLocationId: count.locationId }] },
      select: { kind: true, itemId: true, locationId: true, toLocationId: true, quantityMilli: true },
    }),
    costBook(count.entityId),
  ]);
  const salesDays = new Set(salesRows.map((s) => s.date.toISOString().slice(0, 10))).size;
  const periodDays = Math.round((count.date.getTime() - prev.date.getTime()) / DAY);
  const sales = mergeItemSales(salesRows);
  const linkMap = new Map(links.map((l) => [l.posItemId, l]));
  const grouped = linkSales(sales, linkMap);

  // Recipe costs at this count's item costs (what the count valued them at), else today's.
  const countCost = new Map(count.lines.map((l) => [l.itemId, l.unitCost]));
  const itemMap = new Map([...book.itemMap].map(([id, it]) => [id, { ...it, unitCost: countCost.get(id) ?? it.unitCost }]));
  const theoreticalHc = grouped.linked.reduce((t, s) => t + (recipeCost(s.recipeId, book.recipeMap, itemMap).portionHc * s.quantityMilli) / 1000n, 0n);
  const theoreticalCents = (theoreticalHc + 50n) / 100n;
  const base = theoreticalByItem(grouped.linked, book.recipeMap);

  const sum = (pairs: { itemId: string | null; quantityMilli: bigint }[]) => {
    const m = new Map<string, bigint>();
    for (const p of pairs) if (p.itemId) m.set(p.itemId, (m.get(p.itemId) ?? 0n) + p.quantityMilli);
    return m;
  };
  const rows = usageRows({
    items: book.items.map((i) => ({ id: i.id, name: i.name, countUnit: i.countUnit, baseUnit: i.baseUnit, sizeMilli: i.sizeMilli, unitCost: countCost.get(i.id) ?? i.unitCost })),
    theoreticalBase: base,
    start: sum(prevLines),
    end: sum(count.lines),
    received: sum(receipts.map((r) => ({ itemId: r.orderLine.itemId, quantityMilli: r.quantityMilli }))),
    transferIn: sum(moves.filter((m) => m.kind === "TRANSFER" && m.toLocationId === count.locationId)),
    transferOut: sum(moves.filter((m) => m.kind === "TRANSFER" && m.locationId === count.locationId)),
    waste: sum(moves.filter((m) => m.kind === "WASTE" && m.locationId === count.locationId)),
    knowDeliveries: receipts.length > 0,
  });
  return {
    kind: "report" as const,
    previous: prev,
    periodDays,
    salesDays,
    knowDeliveries: receipts.length > 0,
    linked: grouped.linked.length,
    unlinked: grouped.unlinked,
    ignored: grouped.ignored.length,
    theoreticalCents,
    actualCents: usage.usage,
    netSales: usage.sales,
    waste: usage.waste,
    summary: usageSummary({ theoreticalCents, actualCents: usage.usage, sales: usage.sales }),
    rows,
  };
}
