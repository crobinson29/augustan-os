/**
 * Square's sales, added up per shop per business day (pure: no network, no database).
 * square-client.ts fetches; toast-sync.ts records each day exactly like a POS file.
 *
 * Square's money is whole cents already ({ amount, currency }), so nothing is rounded here.
 */
import { owed, paid, type AmountField } from "./pos-import";
import type { ToastDay } from "./toast-api";
import { mergeItemSales, posItemKey, quantityMilli, type PosItemSale } from "@/modules/inventory/theoretical";

export type SquareMoney = { amount?: number | string | null; currency?: string | null } | null | undefined;

export type SquareLineItem = {
  /** ITEM, CUSTOM_AMOUNT or GIFT_CARD (selling or reloading a gift card). */
  item_type?: string | null;
  name?: string | null;
  variation_name?: string | null;
  /** The variation sold (ties sales of the same item and size together). */
  catalog_object_id?: string | null;
  /** A decimal string, e.g. "2" or "1.5". */
  quantity?: string | null;
  /** Before discounts and tax (the variation's price plus modifiers). */
  gross_sales_money?: SquareMoney;
  total_discount_money?: SquareMoney;
};

export type SquareServiceCharge = {
  /** AUTO_GRATUITY (a tip for staff) or CUSTOM. */
  type?: string | null;
  /** What it added to the order (sum = the order's total_service_charge_money). */
  applied_money?: SquareMoney;
};

export type SquareTender = {
  /** CARD, CASH, SQUARE_GIFT_CARD, THIRD_PARTY_CARD, WALLET, OTHER, NO_SALE, … */
  type?: string | null;
  /** Everything the guest paid with it, tip included. */
  amount_money?: SquareMoney;
  tip_money?: SquareMoney;
  /** Square's fee for it (filled in a few seconds after the sale). */
  processing_fee_money?: SquareMoney;
};

export type SquareOrder = {
  id?: string;
  state?: string | null;
  closed_at?: string | null;
  line_items?: SquareLineItem[] | null;
  service_charges?: SquareServiceCharge[] | null;
  total_tax_money?: SquareMoney;
  tenders?: SquareTender[] | null;
};

export type SquareRefund = {
  status?: string | null;
  /** Everything handed back (sale, tax and any tip). */
  amount_money?: SquareMoney;
  /** Where the money went back: CARD, CASH, WALLET, … */
  destination_type?: string | null;
  /** Fee adjustments: negative amounts are fees Square gave back. */
  processing_fee?: { amount_money?: SquareMoney }[] | null;
};

export type SquareLocation = { id?: string; name?: string | null; status?: string | null; timezone?: string | null };

/** Cents from Square's money (an integer, sometimes sent as text). */
export function squareCents(m: SquareMoney): bigint {
  const a = m?.amount;
  if (a === null || a === undefined || a === "") return 0n;
  if (typeof a === "number") return Number.isSafeInteger(a) ? BigInt(a) : 0n;
  return /^-?\d+$/.test(a) ? BigInt(a) : 0n;
}

/** Which day total a tender (or a refund's destination) belongs to; null = not money (NO_SALE). */
export function squareTenderField(type: string | null | undefined): Extract<AmountField, "card" | "cash" | "giftRedeemed" | "otherPayments"> | null {
  switch (String(type ?? "").toUpperCase()) {
    case "CASH":
      return "cash";
    case "SQUARE_GIFT_CARD":
      return "giftRedeemed";
    case "NO_SALE":
      return null;
    // Paid out by Square with the card money: CARD, WALLET (digital wallets), BUY_NOW_PAY_LATER,
    // SQUARE_ACCOUNT, BANK_ACCOUNT.
    case "CARD":
    case "WALLET":
    case "BUY_NOW_PAY_LATER":
    case "SQUARE_ACCOUNT":
    case "BANK_ACCOUNT":
      return "card";
    default:
      return "otherPayments"; // THIRD_PARTY_CARD (another terminal), OTHER, EXTERNAL, …
  }
}

/**
 * Adds up one business day: the orders completed that day, plus the refunds made that day
 * (which can belong to earlier orders).
 *
 * - Line items: gift cards sold apart; everything else is net sales (gross less discounts).
 * - Service charges: automatic gratuities are tips owed to staff; others are service charges.
 * - Tenders by type, tip included (Square's tender amount includes it); Square's fees.
 * - Orders with no line items (Square's return orders) count only through the refunds list.
 * - Refunds completed that day: sales and the payment's type go down by the whole amount
 *   (tax and tip refunded are not split out), and fees Square gave back lower the fees.
 */
export function squareDayTotals(orders: readonly SquareOrder[], refunds: readonly SquareRefund[] = []): ToastDay {
  const t: Record<AmountField, bigint> = {
    netSales: 0n,
    serviceCharges: 0n,
    refunds: 0n,
    tax: 0n,
    tips: 0n,
    giftCardSales: 0n,
    card: 0n,
    cash: 0n,
    giftRedeemed: 0n,
    otherPayments: 0n,
    fees: 0n,
  };
  let count = 0;
  for (const order of orders) {
    if (order.state && order.state !== "COMPLETED") continue;
    const items = order.line_items ?? [];
    if (items.length === 0) continue;
    count++;
    for (const item of items) {
      const net = squareCents(item.gross_sales_money) - squareCents(item.total_discount_money);
      if (String(item.item_type ?? "").toUpperCase() === "GIFT_CARD") t.giftCardSales += net;
      else t.netSales += net;
    }
    for (const charge of order.service_charges ?? []) {
      const amount = squareCents(charge.applied_money);
      if (String(charge.type ?? "").toUpperCase() === "AUTO_GRATUITY") t.tips += amount;
      else t.serviceCharges += amount;
    }
    t.tax += squareCents(order.total_tax_money);
    for (const tender of order.tenders ?? []) {
      const field = squareTenderField(tender.type);
      if (!field) continue;
      t[field] += squareCents(tender.amount_money);
      t.tips += squareCents(tender.tip_money);
      t.fees += squareCents(tender.processing_fee_money);
    }
  }
  for (const refund of refunds) {
    if (refund.status && refund.status !== "COMPLETED") continue;
    const amount = squareCents(refund.amount_money);
    t.refunds += amount;
    t[squareTenderField(refund.destination_type) ?? "otherPayments"] -= amount;
    for (const fee of refund.processing_fee ?? []) t.fees += squareCents(fee.amount_money);
  }
  return { ...t, orders: count, difference: paid(t) - owed(t) };
}

/** Minutes the zone is ahead of UTC at that moment (e.g. -360 for Chicago in winter). */
function offsetMinutes(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((local - Math.floor(at / 1000) * 1000) / 60_000);
}

/** The moment a day ("YYYY-MM-DD") starts in a time zone (daylight saving included). */
/**
 * The day's menu item sales per item and variation, net of discounts. Gift cards and orders that aren't completed are
 * left out; returns aren't split back to items.
 */
export function squareItemSales(orders: readonly SquareOrder[]): PosItemSale[] {
  const sales: PosItemSale[] = [];
  for (const order of orders) {
    if (order.state && order.state !== "COMPLETED") continue;
    for (const item of order.line_items ?? []) {
      if (String(item.item_type ?? "").toUpperCase() === "GIFT_CARD") continue;
      const base = (item.name ?? "").trim() || (String(item.item_type ?? "").toUpperCase() === "CUSTOM_AMOUNT" ? "Custom amount" : "Unnamed item");
      const variation = (item.variation_name ?? "").trim();
      const name = variation && variation.toLowerCase() !== "regular" ? `${base} (${variation})` : base;
      sales.push({
        posItemId: posItemKey(item.catalog_object_id, name),
        name,
        quantityMilli: quantityMilli(item.quantity) ?? 0n,
        netCents: squareCents(item.gross_sales_money) - squareCents(item.total_discount_money),
      });
    }
  }
  return mergeItemSales(sales);
}

export function startOfDayIn(date: string, timeZone: string): Date {
  const midnightUtc = Date.parse(`${date}T00:00:00Z`);
  let guess = midnightUtc - offsetMinutes(timeZone, midnightUtc) * 60_000;
  guess = midnightUtc - offsetMinutes(timeZone, guess) * 60_000;
  return new Date(guess);
}

/**
 * The day as Square's inclusive time range: from midnight to the last millisecond before the
 * next midnight, where the shops are. (23 or 25 hours on daylight-saving days.)
 */
export function squareDayRange(date: string, timeZone: string): { start: string; end: string } {
  const start = startOfDayIn(date, timeZone);
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const end = new Date(startOfDayIn(next.toISOString().slice(0, 10), timeZone).getTime() - 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** Square location IDs look like "L8GBZ6QJ8B7A1". */
export function isSquareLocationId(text: string): boolean {
  return /^[A-Za-z0-9]{8,32}$/.test(text);
}

/** Square's API (production). The access token is only ever sent here. */
export const SQUARE_HOST = "https://connect.squareup.com";

/** The Square API version this code was written against (sent with every request). */
export const SQUARE_VERSION = "2026-11-18";
