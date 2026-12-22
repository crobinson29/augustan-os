import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { PostingError } from "@/modules/finance/post-entry";
import { formatInvoiceNumber } from "@/modules/operations/invoices";
import { billCostChanges, guessItemForLine } from "./inventory";

/** A bill's lines with the item each is probably for, the company's items, and costs already taken from it. */
export async function loadBillItemCosts(organizationId: string, billId: string) {
  const bill = await db.invoice.findFirst({
    where: { id: billId, kind: "BILL", entity: { organizationId } },
    include: { lines: { orderBy: { position: "asc" } }, itemCosts: { include: { item: { select: { name: true, countUnit: true } } }, orderBy: { createdAt: "asc" } } },
  });
  if (!bill) return null;
  const items = await db.inventoryItem.findMany({
    where: { entityId: bill.entityId, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, countUnit: true, unitCost: true, vendorId: true },
  });
  const lines = bill.lines.map((l) => ({ ...l, guess: guessItemForLine(l.description, items, bill.contactId) }));
  return { bill, items, lines };
}

/**
 * Adds the costs from a bill's lines (each matched to an item by the person) to the items' cost
 * history, dated the bill date and linked to the bill. An item's current cost changes only when
 * the bill is at least as new as its newest cost. Returns how many items changed.
 */
export async function applyBillItemCosts(organizationId: string, actorId: string, billId: string, choices: ReadonlyMap<string, string>) {
  return db.$transaction(async (tx) => {
    const bill = await tx.invoice.findFirst({ where: { id: billId, kind: "BILL", entity: { organizationId } }, include: { lines: true, contact: { select: { name: true } } } });
    if (!bill) throw new PostingError("Bill not found.");
    if (bill.status === "VOID") throw new PostingError("This bill was voided.");
    const ids = [...new Set(choices.values())];
    const items = await tx.inventoryItem.findMany({ where: { id: { in: ids }, entityId: bill.entityId, archivedAt: null }, include: { costs: { orderBy: { effectiveDate: "desc" }, take: 1 } } });
    if (items.length !== ids.length) throw new PostingError("Choose items from this company's inventory.");
    const rows = bill.lines.filter((l) => choices.has(l.id)).map((l) => ({ itemId: choices.get(l.id)!, quantityMilli: l.quantityMilli, amount: l.amount }));
    const changes = billCostChanges(rows, new Map(items.map((i) => [i.id, i.unitCost])));
    const label = bill.number !== null ? formatInvoiceNumber("BILL", bill.number) : "draft bill";
    const note = `${label}${bill.reference ? ` (${bill.reference})` : ""} from ${bill.contact.name}`.slice(0, 200);
    for (const c of changes) {
      const item = items.find((i) => i.id === c.itemId)!;
      await tx.inventoryItemCost.create({ data: { itemId: c.itemId, unitCost: c.to, effectiveDate: bill.issueDate, note, createdById: actorId, billId: bill.id } });
      const newest = item.costs[0]?.effectiveDate;
      if (!newest || bill.issueDate >= newest) await tx.inventoryItem.update({ where: { id: c.itemId }, data: { unitCost: c.to } });
    }
    await recordAudit(tx, {
      organizationId,
      actorId,
      action: "update",
      objectType: "Invoice",
      objectId: bill.id,
      after: { itemCostsUpdated: changes.map((c) => ({ item: c.itemId, from: c.from.toString(), to: c.to.toString() })) },
    });
    return changes.length;
  });
}
