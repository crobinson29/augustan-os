/**
 * Importing daily sales from any POS system (Toast, Square, Clover or another) from a
 * CSV file. Columns are guessed by name and the person can change each guess. Files with
 * one row per payment (Square's Transactions CSV) or one row per day both work: rows are
 * added up per shop per day, and each shop's day becomes one entry.
 * Pure functions (no database), tested in tests/pos-import.test.ts.
 */
import { parseCsv } from "@/lib/csv";
import { MAX_IMPORT_ROWS, parseImportAmount, parseImportDate } from "./imports";

/** Where each part of a day's sales is recorded (food & beverage chart). */
export const posAccounts = {
  card: "1100", // Card deposits in transit: card and "other" payments, paid out to the bank later
  cash: "1000", // Cash on hand
  giftCards: "2400", // Gift cards outstanding: sold adds to it, redeemed uses it up
  sales: "4000", // Food & beverage sales (net of discounts; refunds take away)
  tax: "2200", // Sales tax payable
  tips: "2310", // Tips payable
  cardFees: "6300", // Card processing fees the POS kept back (Square's "Fees")
  overShort: "6950", // Cash over/short: a day's few cents of difference
} as const;

/** A day may be off by this much (rounding, unpaid cents) and still be imported. */
export const MAX_OVER_SHORT_CENTS = 100n;

export const posFields = [
  { key: "date", label: "Date", required: true, names: ["date", "business date", "day", "order date", "transaction date", "payment date", "sale date", "created date", "closed date", "order created", "created", "paid at", "created at", "date/time"] },
  { key: "location", label: "Shop", names: ["location", "location name", "restaurant", "store", "store name", "shop", "site", "merchant name", "outlet", "store location", "register location"] },
  { key: "netSales", label: "Net sales", required: true, names: ["net sales", "net sales amount", "net amount", "sales net", "subtotal", "sales", "net sales (excl. tax)", "net revenue", "net total sales", "sales (net)", "item sales"] },
  { key: "serviceCharges", label: "Service charges", names: ["service charges", "service charge", "service fees"] },
  { key: "refunds", label: "Refunds", names: ["partial refunds", "refunds", "refund", "refund amount", "returns"] },
  { key: "tax", label: "Tax", required: true, names: ["tax", "taxes", "tax amount", "sales tax", "total tax", "tax collected", "total taxes", "taxes collected", "tax total"] },
  { key: "tips", label: "Tips", names: ["tip", "tips", "tip amount", "tips collected", "gratuity", "tips and gratuity", "total tips", "tip total", "tips amount"] },
  { key: "giftCardSales", label: "Gift cards sold", names: ["gift card sales", "gift cards sold", "gift card sold"] },
  { key: "card", label: "Card payments", names: ["card", "credit/debit", "credit debit", "credit card", "card payments", "credit card payments", "card amount", "credit", "credit card total", "card total", "cards", "credit and debit"] },
  { key: "cash", label: "Cash payments", names: ["cash", "cash payments", "cash amount", "cash total", "total cash"] },
  { key: "giftRedeemed", label: "Gift cards used", names: ["gift card", "gift cards", "square gift card", "gift card redemptions", "gift card payments", "gift card redeemed", "gift card amount", "gift card total", "gift certificate"] },
  { key: "otherPayments", label: "Other payments", names: ["other tender", "other tenders", "other payments", "other", "cash app"] },
  { key: "fees", label: "Card fees kept back", names: ["fees", "processing fees", "card fees", "fee", "processing fee", "card processing fees", "fees total"] },
] as const;

export type PosField = (typeof posFields)[number]["key"];
export type AmountField = Exclude<PosField, "date" | "location">;
/** Column index per field; -1 = not in the file. */
export type PosMapping = Record<PosField, number>;

const amountFields = posFields.map((f) => f.key).filter((k): k is AmountField => k !== "date" && k !== "location");
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9/]+/g, " ").trim();

/** Guesses each field's column by its name; a column is used for one field at most. */
export function guessMapping(headers: readonly string[]): PosMapping {
  const used = new Set<number>();
  const mapping = {} as PosMapping;
  for (const field of posFields) {
    const wanted: readonly string[] = field.names;
    // Prefer the earliest name in the list (the most specific), then the first column.
    let found = -1;
    for (const name of wanted) {
      found = headers.findIndex((h, i) => !used.has(i) && norm(h) === name);
      if (found >= 0) break;
    }
    if (found >= 0) used.add(found);
    mapping[field.key] = found;
  }
  return mapping;
}

/** Which POS the columns look like, to say so in the preview. */
export function detectPos(headers: readonly string[]): string | null {
  const h = new Set(headers.map(norm));
  if (h.has("square gift card") || (h.has("net total") && h.has("total collected"))) return "Square";
  if (h.has("credit/debit") || h.has("business date")) return "daily summary";
  if (h.has("tender") || h.has("payment id") || h.has("order id")) return "Clover";
  return null;
}

/** Reads ?map_<field>=<index> values sent back from the preview, falling back to a guess. */
export function readMapping(values: Partial<Record<PosField, string>>, headers: readonly string[]): PosMapping {
  const guess = guessMapping(headers);
  const mapping = {} as PosMapping;
  for (const field of posFields) {
    const raw = values[field.key];
    const n = raw === undefined || raw === "" ? NaN : Number(raw);
    mapping[field.key] = raw === undefined ? guess[field.key] : Number.isInteger(n) && n >= -1 && n < headers.length ? n : -1;
  }
  return mapping;
}

export type PosDay = {
  date: string;
  /** The file's shop text, or null when the file has no shop column. */
  locationName: string | null;
  /** How many rows of the file were added up into this day. */
  rows: number;
} & Record<AmountField, bigint> & {
    /** Payments minus what was owed, within MAX_OVER_SHORT_CENTS: recorded as cash over/short. */
    overShort: bigint;
  };

export type PosResult = { headers: string[]; days: PosDay[]; problems: string[] } | { error: string };

const abs = (n: bigint) => (n < 0n ? -n : n);

/** What customers owed for a day: sales, service charges, refunds, tax, tips, gift cards sold. */
export function owed(d: Record<AmountField, bigint>): bigint {
  return d.netSales + d.serviceCharges - abs(d.refunds) + d.tax + d.tips + d.giftCardSales;
}

/** What customers paid: card, cash, gift cards used, other payments. */
export function paid(d: Record<AmountField, bigint>): bigint {
  return d.card + d.cash + d.giftRedeemed + d.otherPayments;
}

/** Reads the file with the given columns (or guessed ones) and adds rows up per shop per day. */
export function readPosFile(text: string, currency: string, mapping?: PosMapping): PosResult {
  const table = parseCsv(text);
  if (table.length < 2) return { error: "The file has no rows to import." };
  if (table.length - 1 > MAX_IMPORT_ROWS * 10) {
    return { error: `The file has more than ${MAX_IMPORT_ROWS * 10} rows. Export fewer days at a time.` };
  }
  const headers = table[0].map((h) => h.trim());
  const col = mapping ?? guessMapping(headers);
  const missing: string[] = posFields.filter((f) => "required" in f && f.required && col[f.key] < 0).map((f) => f.label);
  if (col.card < 0 && col.cash < 0) missing.push("Card payments or Cash payments");
  if (missing.length > 0) {
    return { error: `Choose the column for: ${missing.join(", ")}. This file has: ${headers.join(", ")}.` };
  }

  const problems: string[] = [];
  const days = new Map<string, PosDay>();
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    if (cells.every((c) => c.trim() === "")) return;
    const date = parseImportDate(cells[col.date] ?? "");
    if (!date) return problems.push(`Row ${line}: couldn't read the date "${cells[col.date] ?? ""}".`);
    const amounts = {} as Record<AmountField, bigint>;
    for (const key of amountFields) {
      const value = col[key] < 0 ? 0n : parseImportAmount(cells[col[key]] ?? "", currency);
      if (value === null) return problems.push(`Row ${line}: couldn't read ${posFields.find((f) => f.key === key)!.label.toLowerCase()} "${cells[col[key]]}".`);
      amounts[key] = value;
    }
    const locationName = col.location >= 0 ? (cells[col.location] ?? "").trim() || null : null;
    const key = `${date}|${(locationName ?? "").toLowerCase()}`;
    const day = days.get(key) ?? ({ date, locationName, rows: 0, overShort: 0n, ...Object.fromEntries(amountFields.map((k) => [k, 0n])) } as PosDay);
    for (const k of amountFields) {
      // Fees and refunds are sometimes written as negatives and sometimes not: both mean money out.
      day[k] += k === "fees" || k === "refunds" ? abs(amounts[k]) : amounts[k];
    }
    day.rows++;
    days.set(key, day);
  });

  const fmt = (n: bigint) => `${n < 0n ? "-" : ""}${abs(n) / 100n}.${String(abs(n) % 100n).padStart(2, "0")}`;
  const kept: PosDay[] = [];
  for (const day of [...days.values()].sort((a, b) => a.date.localeCompare(b.date) || (a.locationName ?? "").localeCompare(b.locationName ?? ""))) {
    const where = `${day.date}${day.locationName ? `, ${day.locationName}` : ""}`;
    if (paid(day) === 0n && owed(day) === 0n) {
      problems.push(`${where}: no sales, left out.`);
      continue;
    }
    const negative = (["card", "cash", "giftRedeemed", "otherPayments", "tax", "tips", "giftCardSales"] as const).filter((k) => day[k] < 0n);
    if (negative.length > 0) {
      problems.push(`${where}: more was refunded than sold, left out. Record that day by hand.`);
      continue;
    }
    const gap = paid(day) - owed(day);
    if (abs(gap) > MAX_OVER_SHORT_CENTS) {
      problems.push(`${where}: payments (${fmt(paid(day))}) don't match what was owed (${fmt(owed(day))}). Check the columns chosen.`);
      continue;
    }
    kept.push({ ...day, overShort: gap });
  }
  return { headers, days: kept, problems };
}

/** The journal lines (by account code) for one shop's day. Always balanced. */
export function posDayLines(d: PosDay): { code: string; debit: bigint; credit: bigint }[] {
  const a = posAccounts;
  // Each amount as debit-minus-credit; a negative amount simply moves to the other side.
  const signed: [string, bigint][] = [
    [a.card, d.card + d.otherPayments - d.fees],
    [a.cash, d.cash],
    [a.giftCards, d.giftRedeemed - d.giftCardSales],
    [a.cardFees, d.fees],
    [a.sales, -(d.netSales + d.serviceCharges - d.refunds)],
    [a.tax, -d.tax],
    [a.tips, -d.tips],
    [a.overShort, -d.overShort],
  ];
  const byCode = new Map<string, bigint>();
  for (const [code, n] of signed) byCode.set(code, (byCode.get(code) ?? 0n) + n);
  return [...byCode]
    .filter(([, n]) => n !== 0n)
    .map(([code, n]) => ({ code, debit: n > 0n ? n : 0n, credit: n < 0n ? -n : 0n }));
}
