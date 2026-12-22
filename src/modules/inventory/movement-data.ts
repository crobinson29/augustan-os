/**
 * Waste and transfers between shops (Inventory → Waste & transfers). Waste is a log only: the
 * next count already shows the loss in usage. A transfer posts a STOCK_TRANSFER entry that moves
 * the item's cost from one shop to the other, so each shop's usage stays right. Undone, never edited.
 */
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { PostingError, postEntry, reverseEntry } from "@/modules/finance/post-entry";
import { lineValue, showQuantity, transferEntryLines, type MovementValues } from "./inventory";

const dayText = (d: Date) => d.toISOString().slice(0, 10);

export async function recordMovement(organizationId: string, actorId: string, entityId: string, date: Date, v: MovementValues) {
  return db.$transaction(async (tx) => {
    const entity = await tx.entity.findFirst({ where: { id: entityId, organizationId, archivedAt: null }, select: { id: true } });
    if (!entity) throw new PostingError("Company not found.");
    const item = await tx.inventoryItem.findFirst({ where: { id: v.itemId, entityId, archivedAt: null }, select: { id: true, name: true, countUnit: true, unitCost: true, accountId: true } });
    if (!item) throw new PostingError("Choose an item of this company.");
    const shopIds = [v.from, ...(v.to ? [v.to] : [])];
    const shops = await tx.location.findMany({ where: { id: { in: shopIds }, entityId, archivedAt: null }, select: { id: true, name: true } });
    if (shops.length !== shopIds.length) throw new PostingError("Choose shops of this company.");
    const name = (id: string) => shops.find((s) => s.id === id)!.name;
    if (v.kind === "TRANSFER" && !item.accountId) throw new PostingError(`Give ${item.name} a cost account first (Inventory → Items), so the transfer can move its cost.`);

    const movement = await tx.inventoryMovement.create({
      data: { entityId, kind: v.kind, date, itemId: item.id, locationId: v.from, toLocationId: v.to, quantityMilli: v.quantityMilli, unitCost: item.unitCost, reason: v.reason, createdById: actorId },
    });
    let entryId: string | null = null;
    if (v.kind === "TRANSFER" && v.to) {
      const value = lineValue(v.quantityMilli, item.unitCost);
      const memo = `Stock moved: ${showQuantity(v.quantityMilli)} ${item.countUnit} ${item.name}, ${name(v.from)} → ${name(v.to)}`;
      const lines = transferEntryLines({ accountId: item.accountId!, from: v.from, to: v.to, value, memo });
      if (lines.length) {
        const entry = await postEntry(tx, { organizationId, entityId, date, memo, kind: "STOCK_TRANSFER", source: "MANUAL", lines, actorId, externalRef: `inventory-transfer:${movement.id}` });
        entryId = entry.id;
        await tx.inventoryMovement.update({ where: { id: movement.id }, data: { entryId } });
      }
    }
    await recordAudit(tx, { organizationId, actorId, action: "create", objectType: "InventoryMovement", objectId: movement.id, after: auditJson({ ...movement, entryId }) });
    return { id: movement.id, entryId, item: item.name };
  });
}

/** Undoes a waste or transfer line; a transfer's entry is reversed (today, or its date if later). */
export async function undoMovement(organizationId: string, actorId: string, id: string, today: Date, canUndoTransfer: boolean) {
  await db.$transaction(async (tx) => {
    const m = await tx.inventoryMovement.findFirst({ where: { id, entity: { organizationId } } });
    if (!m) throw new PostingError("Line not found.");
    if (m.kind === "TRANSFER" && !canUndoTransfer) throw new PostingError("Only admins and owners can undo a transfer.");
    const claimed = await tx.inventoryMovement.updateMany({ where: { id: m.id, undoneAt: null }, data: { undoneAt: new Date() } });
    if (claimed.count !== 1) throw new PostingError("This line was already undone.");
    let reversal: string | null = null;
    if (m.entryId) {
      const r = await reverseEntry(tx, { organizationId, entryId: m.entryId, date: m.date > today ? m.date : today, actorId, allowDocument: true });
      reversal = r.id;
    }
    await recordAudit(tx, { organizationId, actorId, action: "void", objectType: "InventoryMovement", objectId: m.id, after: { undone: true, date: dayText(m.date), reversal } });
  });
}
