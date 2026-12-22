/** Purchase orders: saving, sending, cancelling, receiving (which makes the bill), and orders from par. */
import type { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { PostingError } from "@/modules/finance/post-entry";
import { recordInvoice, saveDraft } from "@/modules/operations/invoice-posting";
import { dueDateFor } from "@/modules/operations/invoices";
import { afterReceipt, fitsBillQuantity, formatPoNumber, orderCost, poTotal, receivingPlan, stillToCome, suggestedOrders, whyNotEditOrder, whyNotReceive, type ReceiveLine } from "./purchasing";
import { vendorPriceMap } from "./vendor-price-data";

type Tx = Prisma.TransactionClient;
const dayText = (d: Date) => d.toISOString().slice(0, 10);

export type OrderInput = {
  entityId: string;
  contactId: string;
  locationId: string | null;
  orderDate: Date;
  expectedDate: Date | null;
  memo: string | null;
  lines: { itemId: string | null; description: string; quantityMilli: bigint; unitCost: bigint; accountId: string }[];
};

async function checkOrder(tx: Tx, organizationId: string, input: OrderInput) {
  const entity = await tx.entity.findFirst({ where: { id: input.entityId, organizationId }, select: { id: true } });
  if (!entity) throw new PostingError("Company not found.");
  const vendor = await tx.contact.findFirst({ where: { id: input.contactId, organizationId, isVendor: true, archivedAt: null }, select: { id: true } });
  if (!vendor) throw new PostingError("Choose a vendor.");
  if (input.locationId && !(await tx.location.count({ where: { id: input.locationId, entityId: entity.id } }))) throw new PostingError("Shop not found.");
  if (input.expectedDate && input.expectedDate < input.orderDate) throw new PostingError("The expected date can't be before the order date.");
  if (input.lines.length === 0) throw new PostingError("Add at least one line.");
  if (input.lines.length > 50) throw new PostingError("Up to 50 lines.");
  const accountIds = [...new Set(input.lines.map((l) => l.accountId))];
  const accounts = await tx.ledgerAccount.count({ where: { id: { in: accountIds }, entityId: entity.id, archivedAt: null, group: { in: ["COST_OF_SALES", "OPERATING_EXPENSE", "CURRENT_ASSET"] } } });
  if (accounts !== accountIds.length) throw new PostingError("Choose an account for every line.");
  const itemIds = [...new Set(input.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))];
  if (itemIds.length && (await tx.inventoryItem.count({ where: { id: { in: itemIds }, entityId: entity.id } })) !== itemIds.length) throw new PostingError("An item wasn't found. Reload the page.");
  for (const l of input.lines) {
    const d = l.description.trim();
    if (d.length < 1 || d.length > 200) throw new PostingError("Every line needs a description (up to 200 characters).");
    if (!fitsBillQuantity(l.quantityMilli)) throw new PostingError(`${d}: enter a quantity above zero.`);
    if (l.unitCost < 0n) throw new PostingError(`${d}: the cost can't be negative.`);
  }
  return entity.id;
}

const lineRows = (lines: OrderInput["lines"]) =>
  lines.map((l, position) => ({ position, itemId: l.itemId, description: l.description.trim().replace(/\s+/g, " "), quantityMilli: l.quantityMilli, unitCost: l.unitCost, accountId: l.accountId }));

async function nextNumber(tx: Tx, entityId: string): Promise<number> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`po:${entityId}`}))`;
  const last = await tx.purchaseOrder.aggregate({ where: { entityId }, _max: { number: true } });
  return (last._max.number ?? 0) + 1;
}

export async function createOrder(organizationId: string, actorId: string, input: OrderInput, tx0?: Tx) {
  const work = async (tx: Tx) => {
    const entityId = await checkOrder(tx, organizationId, input);
    const number = await nextNumber(tx, entityId);
    const order = await tx.purchaseOrder.create({
      data: {
        entityId,
        number,
        contactId: input.contactId,
        locationId: input.locationId,
        orderDate: input.orderDate,
        expectedDate: input.expectedDate,
        memo: input.memo?.trim() || null,
        createdById: actorId,
        lines: { create: lineRows(input.lines) },
      },
    });
    await recordAudit(tx, { organizationId, actorId, action: "create", objectType: "PurchaseOrder", objectId: order.id, after: { number: formatPoNumber(number), total: poTotal(input.lines).toString(), lines: input.lines.length } });
    return order;
  };
  return tx0 ? work(tx0) : db.$transaction(work);
}

async function lockOrder(tx: Tx, organizationId: string, id: string) {
  const found = await tx.purchaseOrder.findFirst({ where: { id, entity: { organizationId } }, select: { id: true } });
  if (!found) throw new PostingError("Order not found.");
  await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${found.id}::uuid FOR UPDATE`;
  return tx.purchaseOrder.findUniqueOrThrow({ where: { id: found.id }, include: { lines: { orderBy: { position: "asc" } }, contact: true, entity: { select: { billApprovalRequired: true } } } });
}

export async function updateOrder(organizationId: string, actorId: string, id: string, input: OrderInput) {
  await db.$transaction(async (tx) => {
    const order = await lockOrder(tx, organizationId, id);
    const why = whyNotEditOrder(order.status);
    if (why) throw new PostingError(why);
    if (input.entityId !== order.entityId) throw new PostingError("An order can't move to another company.");
    await checkOrder(tx, organizationId, input);
    await tx.purchaseOrderLine.deleteMany({ where: { orderId: order.id } });
    await tx.purchaseOrder.update({
      where: { id: order.id },
      data: { contactId: input.contactId, locationId: input.locationId, orderDate: input.orderDate, expectedDate: input.expectedDate, memo: input.memo?.trim() || null, lines: { create: lineRows(input.lines) } },
    });
    await recordAudit(tx, { organizationId, actorId, action: "update", objectType: "PurchaseOrder", objectId: order.id, before: { total: poTotal(order.lines).toString() }, after: { total: poTotal(input.lines).toString() } });
  });
}

export async function setOrderStatus(organizationId: string, actorId: string, id: string, to: "SENT" | "CANCELLED" | "RECEIVED") {
  await db.$transaction(async (tx) => {
    const order = await lockOrder(tx, organizationId, id);
    // "Nothing more is coming" on a partly received order: it is done, with what arrived.
    if (to === "RECEIVED") {
      if (order.status !== "PARTIAL") throw new PostingError("Only a partly received order can be closed this way.");
      await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: "RECEIVED", receivedAt: new Date(), receivedById: actorId } });
      await recordAudit(tx, { organizationId, actorId, action: "close", objectType: "PurchaseOrder", objectId: order.id, after: { status: "RECEIVED", rest: "not coming" } });
      return;
    }
    if (to === "SENT" && order.status !== "DRAFT") throw new PostingError("Only a draft order can be marked as sent.");
    if (to === "CANCELLED" && order.status !== "DRAFT" && order.status !== "SENT") throw new PostingError("Only an order that hasn't been received can be cancelled.");
    if (to === "SENT" && order.lines.length === 0) throw new PostingError("The order has no lines.");
    await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: to, ...(to === "SENT" ? { sentAt: new Date() } : {}) } });
    await recordAudit(tx, { organizationId, actorId, action: to === "SENT" ? "update" : "void", objectType: "PurchaseOrder", objectId: order.id, after: { status: to } });
  });
}

/**
 * Receives an order: what arrived is saved on its lines, the vendor's bill is made from it
 * (recorded straight away when asked and bill approval is off), and changed item costs are
 * added to the items' cost history. All or nothing.
 */
export async function receiveOrder(
  organizationId: string,
  actorId: string,
  id: string,
  input: { received: ReadonlyMap<string, { quantityMilli: bigint; unitCost: bigint }>; reference: string | null; billDate: Date; record: boolean; updateCosts: boolean; finish?: boolean },
) {
  return db.$transaction(
    async (tx) => {
      const order = await lockOrder(tx, organizationId, id);
      const why = whyNotReceive(order.status, order.lines.length);
      if (why) throw new PostingError(why);
      if (input.billDate < order.orderDate) throw new PostingError("The bill date can't be before the order date.");
      // Each receipt is compared with what was still to come, not the whole order.
      const lines: ReceiveLine[] = order.lines.map((l) => {
        const left = stillToCome(l.quantityMilli, l.receivedMilli);
        const r = input.received.get(l.id) ?? { quantityMilli: left, unitCost: l.receivedCost ?? l.unitCost };
        return { id: l.id, itemId: l.itemId, description: l.description, quantityMilli: left, unitCost: l.receivedCost ?? l.unitCost, accountId: l.accountId, receivedMilli: r.quantityMilli, receivedCost: r.unitCost };
      });
      for (const l of lines) {
        if (l.receivedMilli < 0n || l.receivedMilli >= 10_000_000_000n) throw new PostingError(`${l.description}: enter what arrived (0 if nothing).`);
        if (l.receivedCost < 0n) throw new PostingError(`${l.description}: the cost can't be negative.`);
      }
      const itemIds = lines.flatMap((l) => (l.itemId ? [l.itemId] : []));
      const items = await tx.inventoryItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, unitCost: true } });
      const plan = receivingPlan(lines, new Map(items.map((i) => [i.id, i.unitCost])));
      if (plan.billLines.length === 0) throw new PostingError("Nothing arrived? Cancel the order instead.");
      const number = formatPoNumber(order.number);
      const bill = await saveDraft(tx, {
        organizationId,
        actorId,
        draft: {
          kind: "BILL",
          entityId: order.entityId,
          contactId: order.contactId,
          reference: input.reference?.trim() || null,
          issueDate: input.billDate,
          dueDate: dueDateFor(input.billDate, order.contact.paymentTermsDays),
          locationId: order.locationId,
          memo: `Received on ${number}`,
          lines: plan.billLines.map((l) => ({ description: l.description, quantityMilli: Number(l.quantityMilli), unitPrice: l.unitPrice, accountId: l.accountId })),
        },
      });
      const recorded = input.record && !order.entity.billApprovalRequired;
      if (recorded) await recordInvoice(tx, { organizationId, invoiceId: bill.id, actorId, allowSimilar: true });
      const status = afterReceipt(
        order.lines.map((l, i) => ({ orderedMilli: l.quantityMilli, receivedSoFarMilli: l.receivedMilli, thisTimeMilli: lines[i].receivedMilli })),
        input.finish === true,
      );
      await tx.purchaseReceipt.create({
        data: {
          orderId: order.id,
          billId: bill.id,
          reference: input.reference?.trim() || null,
          billDate: input.billDate,
          receivedById: actorId,
          lines: { create: lines.filter((l) => l.receivedMilli > 0n).map((l) => ({ orderLineId: l.id, quantityMilli: l.receivedMilli, unitCost: l.receivedCost })) },
        },
      });
      for (const [i, l] of lines.entries()) {
        if (l.receivedMilli === 0n && order.lines[i].receivedMilli !== null) continue;
        await tx.purchaseOrderLine.update({
          where: { id: l.id },
          data: { receivedMilli: (order.lines[i].receivedMilli ?? 0n) + l.receivedMilli, receivedCost: l.receivedMilli > 0n ? l.receivedCost : order.lines[i].receivedCost ?? l.receivedCost },
        });
      }
      await tx.purchaseOrder.update({
        where: { id: order.id },
        data: { status, billId: order.billId ?? bill.id, ...(status === "RECEIVED" ? { receivedAt: new Date(), receivedById: actorId } : {}) },
      });
      if (input.updateCosts) {
        for (const c of plan.costChanges) {
          await tx.inventoryItem.update({ where: { id: c.itemId }, data: { unitCost: c.to } });
          await tx.inventoryItemCost.create({ data: { itemId: c.itemId, unitCost: c.to, effectiveDate: input.billDate, note: `Received on ${number}`, createdById: actorId } });
        }
      }
      await recordAudit(tx, {
        organizationId,
        actorId,
        action: "close",
        objectType: "PurchaseOrder",
        objectId: order.id,
        after: { status, bill: bill.id, recorded, received: plan.received.toString(), ordered: plan.ordered.toString(), costsUpdated: input.updateCosts ? plan.costChanges.length : 0 },
      });
      return { status, billId: bill.id, recorded, waitingApproval: input.record && order.entity.billApprovalRequired, costChanges: input.updateCosts ? plan.costChanges.length : 0 };
    },
    { timeout: 30_000 },
  );
}

/**
 * Makes a draft order per vendor for everything below par at a shop's latest finished count.
 * Each line uses the item's cost and cost account (else the vendor's default account).
 */
export async function ordersFromPar(organizationId: string, actorId: string, entityId: string, locationId: string, today: Date) {
  const location = await db.location.findFirst({ where: { id: locationId, entityId, entity: { organizationId } }, select: { id: true, name: true } });
  if (!location) throw new PostingError("Choose a shop.");
  const count = await db.inventoryCount.findFirst({ where: { locationId: location.id, status: "FINISHED" }, orderBy: { date: "desc" }, include: { lines: true } });
  if (!count) throw new PostingError(`${location.name} has no finished count yet. Count first, so we know what's on hand.`);
  const [items, accounts] = await Promise.all([
    db.inventoryItem.findMany({ where: { entityId, archivedAt: null }, orderBy: [{ category: "asc" }, { name: "asc" }], include: { vendor: { select: { defaultAccountCode: true, archivedAt: true } } } }),
    db.ledgerAccount.findMany({ where: { entityId, archivedAt: null }, select: { id: true, code: true } }),
  ]);
  const usable = items.filter((i) => i.vendor && !i.vendor.archivedAt);
  const { byVendor, noVendor } = suggestedOrders(
    items.map((i) => ({ ...i, vendorId: usable.includes(i) ? i.vendorId : null })),
    new Map(count.lines.map((l) => [l.itemId, l.quantityMilli])),
  );
  const byCode = new Map(accounts.map((a) => [a.code, a.id]));
  const prices = await vendorPriceMap(organizationId, items.map((i) => i.id));
  const noAccount: string[] = [];
  const made: { id: string; number: number }[] = [];
  await db.$transaction(async (tx) => {
    for (const [vendorId, list] of byVendor) {
      const lines = list.flatMap(({ item, quantityMilli }) => {
        const full = items.find((i) => i.id === item.id)!;
        const accountId = full.accountId ?? (full.vendor?.defaultAccountCode ? byCode.get(full.vendor.defaultAccountCode) : undefined);
        if (!accountId) {
          noAccount.push(item.name);
          return [];
        }
        return [{ itemId: item.id, description: `${item.name} (${item.countUnit})`, quantityMilli, unitCost: orderCost(item.unitCost, vendorId, prices.get(item.id) ?? new Map()), accountId }];
      });
      if (lines.length === 0) continue;
      const order = await createOrder(
        organizationId,
        actorId,
        { entityId, contactId: vendorId, locationId: location.id, orderDate: today, expectedDate: null, memo: `To par, from the ${dayText(count.date)} count`, lines },
        tx,
      );
      made.push({ id: order.id, number: order.number });
    }
  });
  return { made, noVendor: noVendor.map((i) => i.name), noAccount, countDate: count.date };
}
