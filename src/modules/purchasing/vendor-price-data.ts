import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { cheaperElsewhere, type PriceRow } from "./purchasing";

/** A vendor's price list: every inventory item of the organization, their price and code, and any cheaper vendor. */
export async function loadPriceList(organizationId: string, contactId: string) {
  const contact = await db.contact.findFirst({ where: { id: contactId, organizationId, isVendor: true }, select: { id: true } });
  if (!contact) return null;
  const items = await db.inventoryItem.findMany({
    where: { entity: { organizationId }, archivedAt: null },
    orderBy: [{ entity: { name: "asc" } }, { name: "asc" }],
    select: { id: true, name: true, countUnit: true, unitCost: true, vendorId: true, entity: { select: { name: true, currency: true } }, vendorPrices: { select: { contactId: true, unitCost: true, vendorCode: true, updatedAt: true, contact: { select: { name: true } } } } },
  });
  const companies = new Set(items.map((i) => i.entity.name));
  return items.map((i) => {
    const mine = i.vendorPrices.find((p) => p.contactId === contact.id) ?? null;
    return {
      id: i.id,
      name: companies.size > 1 ? `${i.name} (${i.entity.name})` : i.name,
      countUnit: i.countUnit,
      currency: i.entity.currency,
      itemCost: i.unitCost,
      usual: i.vendorId === contact.id,
      price: mine?.unitCost ?? null,
      code: mine?.vendorCode ?? null,
      updatedAt: mine?.updatedAt ?? null,
      cheaper: cheaperElsewhere(contact.id, i.vendorPrices.map((p) => ({ contactId: p.contactId, name: p.contact.name, unitCost: p.unitCost }))),
    };
  });
}

/** Saves a vendor's price list: changed prices are updated, blanks removed. Audited with what changed. */
export async function savePriceList(organizationId: string, actorId: string, contactId: string, rows: readonly PriceRow[]) {
  return db.$transaction(async (tx) => {
    const contact = await tx.contact.findFirst({ where: { id: contactId, organizationId, isVendor: true }, select: { id: true } });
    if (!contact) return null;
    const items = await tx.inventoryItem.findMany({ where: { id: { in: rows.map((r) => r.itemId) }, entity: { organizationId } }, select: { id: true } });
    const ok = new Set(items.map((i) => i.id));
    const existing = new Map((await tx.vendorPrice.findMany({ where: { contactId } })).map((p) => [p.itemId, p]));
    const changes: { item: string; from: string | null; to: string | null }[] = [];
    for (const r of rows) {
      if (!ok.has(r.itemId)) continue;
      const before = existing.get(r.itemId);
      if (r.unitCost === null) {
        if (before) {
          await tx.vendorPrice.delete({ where: { id: before.id } });
          changes.push({ item: r.itemId, from: before.unitCost.toString(), to: null });
        }
        continue;
      }
      if (before && before.unitCost === r.unitCost && before.vendorCode === r.vendorCode) continue;
      await tx.vendorPrice.upsert({
        where: { contactId_itemId: { contactId, itemId: r.itemId } },
        create: { contactId, itemId: r.itemId, unitCost: r.unitCost, vendorCode: r.vendorCode },
        update: { unitCost: r.unitCost, vendorCode: r.vendorCode },
      });
      changes.push({ item: r.itemId, from: before?.unitCost.toString() ?? null, to: r.unitCost.toString() });
    }
    if (changes.length) await recordAudit(tx, { organizationId, actorId, action: "update", objectType: "VendorPriceList", objectId: contactId, after: { changes } });
    return changes.length;
  });
}

/** Price-list prices per item and vendor, for the order form and orders from par. */
export async function vendorPriceMap(organizationId: string, itemIds: readonly string[]) {
  const rows = await db.vendorPrice.findMany({ where: { itemId: { in: [...itemIds] }, item: { entity: { organizationId } } }, select: { itemId: true, contactId: true, unitCost: true } });
  const out = new Map<string, Map<string, bigint>>();
  for (const r of rows) {
    const m = out.get(r.itemId) ?? new Map<string, bigint>();
    m.set(r.contactId, r.unitCost);
    out.set(r.itemId, m);
  }
  return out;
}
