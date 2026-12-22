/**
 * Purchasing: pure rules for purchase orders, suggested orders and receiving. No database.
 * Quantities are count units in thousandths; costs are cents per count unit.
 */
import { lineValue } from "@/modules/inventory/inventory";

export function formatPoNumber(n: number): string {
  return `PO-${String(n).padStart(4, "0")}`;
}

export type PoLine = { quantityMilli: bigint; unitCost: bigint };

export function poTotal(lines: readonly PoLine[]): bigint {
  return lines.reduce((t, l) => t + lineValue(l.quantityMilli, l.unitCost), 0n);
}

/** Received totals: lines with nothing received count as zero. */
export function receivedTotal(lines: readonly { receivedMilli: bigint | null; receivedCost: bigint | null; unitCost: bigint }[]): bigint {
  return lines.reduce((t, l) => t + lineValue(l.receivedMilli ?? 0n, l.receivedCost ?? l.unitCost), 0n);
}

/** Whole count units to order to get back to par (a short of 1.2 cases orders 2). */
export function orderQuantity(shortMilli: bigint): bigint {
  if (shortMilli <= 0n) return 0n;
  return ((shortMilli + 999n) / 1000n) * 1000n;
}

export type ParItem = {
  id: string;
  name: string;
  vendorId: string | null;
  parMilli: number | null;
  unitCost: bigint;
  accountId: string | null;
  countUnit: string;
};

/**
 * What to order for a shop: every item below par at its latest count, rounded up to whole
 * count units, grouped by the item's vendor. Items with no vendor are listed apart.
 */
export function suggestedOrders(items: readonly ParItem[], onHand: ReadonlyMap<string, bigint>): {
  byVendor: Map<string, { item: ParItem; quantityMilli: bigint; onHandMilli: bigint }[]>;
  noVendor: ParItem[];
} {
  const byVendor = new Map<string, { item: ParItem; quantityMilli: bigint; onHandMilli: bigint }[]>();
  const noVendor: ParItem[] = [];
  for (const item of items) {
    if (item.parMilli === null) continue;
    const have = onHand.get(item.id) ?? 0n;
    const q = orderQuantity(BigInt(item.parMilli) - have);
    if (q === 0n) continue;
    if (!item.vendorId) {
      noVendor.push(item);
      continue;
    }
    const list = byVendor.get(item.vendorId) ?? [];
    list.push({ item, quantityMilli: q, onHandMilli: have });
    byVendor.set(item.vendorId, list);
  }
  return { byVendor, noVendor };
}

export type OrderStatus = "DRAFT" | "SENT" | "PARTIAL" | "RECEIVED" | "CANCELLED";

export function whyNotEditOrder(status: OrderStatus): string | null {
  if (status === "DRAFT" || status === "SENT") return null;
  if (status === "PARTIAL") return "Part of this order arrived; change its bills instead.";
  return status === "RECEIVED" ? "This order was received; change its bill instead." : "This order was cancelled.";
}

export function whyNotReceive(status: OrderStatus, lines: number): string | null {
  if (status === "RECEIVED") return "This order was already received.";
  if (status === "CANCELLED") return "This order was cancelled.";
  if (lines === 0) return "The order has no lines.";
  return null;
}

export type ReceiveLine = {
  id: string;
  itemId: string | null;
  description: string;
  quantityMilli: bigint;
  unitCost: bigint;
  accountId: string;
  receivedMilli: bigint;
  receivedCost: bigint;
};

/**
 * What receiving does: the bill's lines (what arrived, at what it cost; nothing for lines
 * that didn't arrive), the item costs that changed, and the differences from the order.
 */
export function receivingPlan(lines: readonly ReceiveLine[], itemCosts: ReadonlyMap<string, bigint>) {
  const billLines = lines
    .filter((l) => l.receivedMilli > 0n)
    .map((l) => ({ description: l.description, quantityMilli: l.receivedMilli, unitPrice: l.receivedCost, accountId: l.accountId }));
  const costChanges = lines
    .filter((l) => l.itemId && l.receivedMilli > 0n && itemCosts.has(l.itemId) && itemCosts.get(l.itemId) !== l.receivedCost)
    .map((l) => ({ itemId: l.itemId!, from: itemCosts.get(l.itemId!)!, to: l.receivedCost }));
  const differences = lines
    .filter((l) => l.receivedMilli !== l.quantityMilli || l.receivedCost !== l.unitCost)
    .map((l) => ({ description: l.description, orderedMilli: l.quantityMilli, receivedMilli: l.receivedMilli, orderedCost: l.unitCost, receivedCost: l.receivedCost }));
  const ordered = poTotal(lines);
  const received = lines.reduce((t, l) => t + lineValue(l.receivedMilli, l.receivedCost), 0n);
  return { billLines, costChanges, differences, ordered, received, change: received - ordered };
}

/** What hasn't arrived yet on a line (never below zero: more can arrive than was ordered). */
export function stillToCome(orderedMilli: bigint, receivedSoFarMilli: bigint | null): bigint {
  const left = orderedMilli - (receivedSoFarMilli ?? 0n);
  return left > 0n ? left : 0n;
}

/**
 * The order's status after a receipt: received when every line has all it ordered, or when the
 * person says nothing more is coming; otherwise partly received.
 */
export function afterReceipt(lines: readonly { orderedMilli: bigint; receivedSoFarMilli: bigint | null; thisTimeMilli: bigint }[], finish: boolean): "RECEIVED" | "PARTIAL" {
  if (finish) return "RECEIVED";
  return lines.every((l) => (l.receivedSoFarMilli ?? 0n) + l.thisTimeMilli >= l.orderedMilli) ? "RECEIVED" : "PARTIAL";
}

/** A bill line's quantity must fit the invoice form (whole thousandths, above zero, under 10 million). */
export function fitsBillQuantity(milli: bigint): boolean {
  return milli > 0n && milli < 10_000_000_000n;
}
