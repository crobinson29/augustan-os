/**
 * Reads Toast "Sales Summary" exports: one Excel file per shop per month (or week), with sheets
 * such as "Revenue summary", "Net sales summary" and "Payments summary". Each file
 * becomes one journal entry, dated the last day it covers.
 *
 * Pure functions (no database), tested in tests/toast-summary.test.ts.
 */
import { formatMoney, money } from "@/lib/money";
import type { Sheet } from "@/lib/xlsx";
import { parseImportAmount } from "./imports";

/** Account codes a month of Toast sales is recorded to (food & beverage franchise chart). */
export const toastMonthAccounts = {
  card: "1100", // Card deposits in transit (also Toast's "Other" payments, e.g. Scan to Pay)
  cash: "1000", // Cash on hand
  giftCards: "2400", // Gift cards outstanding: sold adds to it, redeemed uses it up
  tax: "2200", // Sales tax payable
  tips: "2310", // Tips payable (tips and gratuity)
  sales: "4000", // Food & beverage sales (before discounts)
  discounts: "4900", // Discounts, comps & refunds
  overShort: "6950", // Cash over/short: the few cents Toast lists as "Unpaid orders"
} as const;

export type ToastMonth = {
  /**
   * First and last day the report covers, "YYYY-MM-DD": a whole calendar month, or any days
   * within one month (a week, say). Never crosses into another month.
   */
  from: string;
  to: string;
  /** "YYYY-MM". */
  month: string;
  /** True when the report covers the whole calendar month. */
  wholeMonth: boolean;
  /** The shop name in the report (e.g. "Riverside Creamery"), or null if it has none. */
  locationName: string | null;
  // All amounts in cents.
  grossSales: bigint;
  /** Discounts and refunds together, as a positive amount. */
  discounts: bigint;
  netSales: bigint;
  tax: bigint;
  /** Tips plus gratuity, both owed to staff. */
  tips: bigint;
  giftCardsSold: bigint;
  card: bigint;
  cash: bigint;
  giftCardsRedeemed: bigint;
  /** Toast's "Other" payments (e.g. Scan to Pay); paid out by Toast like card sales. */
  otherPayments: bigint;
  /**
   * Payments minus what was owed (sales + tax + tips + gift cards sold). Above zero:
   * customers paid a little more than owed; below zero: a little less. Toast shows the
   * same amount, the other way round, as "Unpaid orders". Includes any cash rounding.
   */
  overShort: bigint;
};

export type ToastSummaryResult = { month: ToastMonth } | { error: string };

const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();

/**
 * Reads an amount from a spreadsheet cell. Excel stores amounts as binary fractions, so a
 * cell can hold 3206.20000001 for $3,206.20; anything past the cents is that noise and is
 * rounded off. Empty cells are zero. Returns cents, or null if unreadable.
 */
export function readCellAmount(cell: string | undefined, currency: string): bigint | null {
  let s = (cell ?? "").trim();
  if (s === "") return 0n;
  if (!/^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(s)) return parseImportAmount(s, currency);
  if (/e/i.test(s)) s = Number(s).toFixed(2);
  const negative = s.startsWith("-");
  const [whole, fraction = ""] = s.replace("-", "").split(".");
  let cents = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  if ((fraction[2] ?? "0") >= "5") cents += 1n; // round half away from zero
  return negative ? -cents : cents;
}

/** A sheet laid out as one header row and one row of values, read as header → value. */
function headerValues(sheet: Sheet | undefined): Map<string, string> | null {
  if (!sheet) return null;
  const rows = sheet.rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (rows.length < 2) return new Map();
  return new Map(rows[0].map((h, i) => [norm(h), rows[1][i] ?? ""]));
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Finds the period: the title cell "SalesSummary_2026-07-01_2026-07-31", or the file name. */
function findPeriod(sheets: Sheet[], fileName: string): { from: string; to: string } | null {
  const pattern = /(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})/;
  const firstCell = sheets[0]?.rows[0]?.[0] ?? "";
  const match = pattern.exec(firstCell) ?? pattern.exec(fileName);
  if (match) return { from: match[1], to: match[2] };
  // Renamed files like "2026-07_Riverside_SalesSummary.xlsx": a month at the start of the name.
  const month = /^(\d{4})-(\d{2})(?!-\d)/.exec(fileName);
  if (!month) return null;
  const [y, m] = [Number(month[1]), Number(month[2])];
  if (m < 1 || m > 12) return null;
  return { from: `${month[1]}-${month[2]}-01`, to: `${month[1]}-${month[2]}-${lastDayOfMonth(y, m)}` };
}

/** Shop names in the "All data" sheet: lines starting with "-" before the first section. */
function findLocations(sheets: Sheet[]): string[] {
  const all = sheets.find((s) => norm(s.name) === "all data") ?? sheets[0];
  const names: string[] = [];
  for (const row of all.rows.slice(1)) {
    const cell = (row[0] ?? "").trim();
    if (norm(cell) === "revenue summary") break;
    if (cell.startsWith("-") && cell.length > 1) names.push(cell.slice(1).trim());
  }
  return names;
}

/** True for real dates "YYYY-MM-DD". */
function isDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= lastDayOfMonth(y, mo);
}

/** True when from–to is exactly one calendar month. */
export function isWholeMonth(from: string, to: string): boolean {
  const [y, m, d] = from.split("-").map(Number);
  return d === 1 && to === `${from.slice(0, 8)}${String(lastDayOfMonth(y, m)).padStart(2, "0")}`;
}

/**
 * Why a report's dates can't be imported, or null when they can: any days within one
 * calendar month (a week, a whole month). A week that runs into the next month is refused,
 * so every month's sales stay in that month.
 */
export function summaryRangeProblem(from: string, to: string): string | null {
  if (!isDate(from) || !isDate(to)) return `The report's dates (${from} to ${to}) can't be read.`;
  if (to < from) return `The report ends (${to}) before it starts (${from}).`;
  if (from.slice(0, 7) !== to.slice(0, 7)) {
    const [y, m] = from.split("-").map(Number);
    const lastDay = `${from.slice(0, 8)}${String(lastDayOfMonth(y, m)).padStart(2, "0")}`;
    return (
      `The report covers ${from} to ${to}, which runs into the next month. In your POS, export ` +
      `${from} to ${lastDay} and ${to.slice(0, 8)}01 to ${to} as two files, so each month's sales stay in that month.`
    );
  }
  return null;
}

/**
 * The fingerprint of one shop's Sales Summary, so the same days are never recorded twice:
 * "toast-month:<shop>:2026-07" for a whole month, "toast-sum:<shop>:2026-07-06:2026-07-12"
 * for part of one.
 */
export function summaryRef(locationId: string, m: Pick<ToastMonth, "from" | "to" | "month" | "wholeMonth">): string {
  return m.wholeMonth ? `toast-month:${locationId}:${m.month}` : `toast-sum:${locationId}:${m.from}:${m.to}`;
}

/**
 * Which shop and days an imported sales entry covers, read from its fingerprint: monthly or
 * part-month summaries ("toast-month:", "toast-sum:") and daily imports ("pos:", "toast:").
 * Null for anything else.
 */
export function refDays(ref: string): { shop: string; from: string; to: string } | null {
  const parts = ref.split(":");
  const [kind, shop] = parts;
  if (!shop) return null;
  if (kind === "toast-month" && /^\d{4}-\d{2}$/.test(parts[2] ?? "")) {
    const [y, m] = parts[2].split("-").map(Number);
    if (m < 1 || m > 12) return null;
    return { shop, from: `${parts[2]}-01`, to: `${parts[2]}-${String(lastDayOfMonth(y, m)).padStart(2, "0")}` };
  }
  if (kind === "toast-sum" && isDate(parts[2] ?? "") && isDate(parts[3] ?? "")) return { shop, from: parts[2], to: parts[3] };
  if ((kind === "pos" || kind === "toast") && isDate(parts[2] ?? "")) return { shop, from: parts[2], to: parts[2] };
  return null;
}

/** True when two date ranges share at least one day. */
export function rangesOverlap(a: { from: string; to: string }, b: { from: string; to: string }): boolean {
  return a.from <= b.to && b.from <= a.to;
}

const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "July 2026" for a whole month; "July 6–12, 2026" for part of one. */
export function periodLabel(m: Pick<ToastMonth, "from" | "to" | "month" | "wholeMonth">): string {
  if (m.wholeMonth) return monthLabel(m.month);
  const [y, mo] = m.month.split("-").map(Number);
  const [d1, d2] = [Number(m.from.slice(8)), Number(m.to.slice(8))];
  return `${monthNames[mo - 1]} ${d1 === d2 ? d1 : `${d1}–${d2}`}, ${y}`;
}

/** "2026-07" → "July 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${monthNames[m - 1]} ${y}`;
}

/**
 * Reads one Toast Sales Summary workbook. Every total is checked: payments must equal
 * sales + tax + tips + gift cards sold, give or take Toast's "Unpaid orders" line, or
 * the file is refused with the reason.
 */
export function parseToastSummary(sheets: Sheet[], fileName: string, currency: string): ToastSummaryResult {
  const sheet = (name: string) => sheets.find((s) => norm(s.name) === name);
  const fmt = (cents: bigint) => formatMoney(money(cents, currency));

  const period = findPeriod(sheets, fileName);
  if (!period) return { error: "Couldn't find which dates the report covers." };
  const rangeProblem = summaryRangeProblem(period.from, period.to);
  if (rangeProblem) return { error: rangeProblem };
  const wholeMonth = isWholeMonth(period.from, period.to);

  const locations = findLocations(sheets);
  if (locations.length > 1) {
    return { error: `The report covers ${locations.length} shops (${locations.join(", ")}). Export one shop per file.` };
  }

  const revenue = headerValues(sheet("revenue summary"));
  const netSummary = headerValues(sheet("net sales summary"));
  const payments = sheet("payments summary");
  if (!revenue || !netSummary || !payments) {
    return {
      error:
        "This doesn't look like a POS Sales Summary: it needs the sheets Revenue summary, " +
        "Net sales summary and Payments summary.",
    };
  }

  const bad: { header?: string } = {};
  const amount = (values: Map<string, string>, header: string): bigint => {
    const cents = readCellAmount(values.get(header), currency);
    if (cents === null) {
      bad.header ??= header;
      return 0n;
    }
    return cents;
  };

  const r = {
    netSales: amount(revenue, "net sales"),
    gratuity: amount(revenue, "gratuity"),
    tax: amount(revenue, "tax amount"),
    tips: amount(revenue, "tips"),
    giftCardsSold: amount(revenue, "deferred (gift cards)"),
    cashRounding: amount(revenue, "cash rounding"),
    total: amount(revenue, "total"),
  };
  const unsupported = [
    ["deferred (house accounts)", "house account charges"],
    ["deferred (other)", "other deferred sales"],
    ["deferredtaxamount", "tax on deferred sales"],
    ["fundraising contributions", "fundraising contributions"],
    ["fundraising contribution refunds", "fundraising refunds"],
    ["paid in total", "paid-in cash"],
  ].filter(([header]) => amount(revenue, header) !== 0n);
  if (unsupported.length > 0) {
    return { error: `The report has ${unsupported.map(([, label]) => label).join(", ")}, which Augustan can't import yet.` };
  }
  if (!revenue.has("net sales") || !revenue.has("total")) {
    return { error: "The Revenue summary sheet has no Net sales or Total column." };
  }

  const n = {
    gross: amount(netSummary, "gross sales"),
    discounts: amount(netSummary, "sales discounts"),
    refunds: amount(netSummary, "sales refunds"),
    net: amount(netSummary, "net sales"),
  };

  // Payments: one row per type (Cash, Credit/debit, Gift Card, Other), then card brands
  // underneath (with a sub type), then Total. The Total column includes tips.
  const payRows = payments.rows.filter((row) => row.some((c) => c.trim() !== ""));
  const header = (payRows[0] ?? []).map(norm);
  const typeCol = header.indexOf("payment type");
  const subCol = header.indexOf("payment sub type");
  const totalCol = header.lastIndexOf("total");
  if (typeCol < 0 || totalCol < 0) return { error: "The Payments summary sheet has no Payment type or Total column." };
  const paid = { card: 0n, cash: 0n, gift: 0n, other: 0n };
  let paymentsTotal: bigint | null = null;
  for (const row of payRows.slice(1)) {
    const type = norm(row[typeCol]);
    if (subCol >= 0 && (row[subCol] ?? "").trim() !== "") continue; // card brands: already in the type's row
    const value = readCellAmount(row[totalCol], currency);
    if (value === null) return { error: `The ${row[typeCol]} payments total can't be read.` };
    if (type === "total") paymentsTotal = value;
    else if (type === "cash") paid.cash += value;
    else if (type === "credit/debit" || type === "credit" || type === "card") paid.card += value;
    else if (type === "gift card" || type === "gift cards") paid.gift += value;
    else if (type === "other") paid.other += value;
    else return { error: `The report has "${row[typeCol]}" payments, which Augustan can't import yet.` };
  }
  if (bad.header) return { error: `The "${bad.header}" amount can't be read.` };

  const paymentsSum = paid.card + paid.cash + paid.gift + paid.other;
  if (paymentsTotal !== null && paymentsTotal !== paymentsSum) {
    return { error: `The payment types add up to ${fmt(paymentsSum)}, but the report's total is ${fmt(paymentsTotal)}.` };
  }
  if (n.gross + n.discounts + n.refunds !== n.net || n.net !== r.netSales) {
    return {
      error:
        `Gross sales ${fmt(n.gross)}, discounts ${fmt(n.discounts)} and refunds ${fmt(n.refunds)} ` +
        `don't add up to net sales ${fmt(r.netSales)}.`,
    };
  }
  const owed = r.netSales + r.gratuity + r.tax + r.tips + r.giftCardsSold;
  if (owed + r.cashRounding !== r.total) {
    return { error: `Sales, tax, tips and gift cards sold add up to ${fmt(owed)}, but the report's total is ${fmt(r.total)}.` };
  }
  const unpaidValues = headerValues(sheet("unpaid orders summary"));
  const unpaid = unpaidValues ? amount(unpaidValues, "unpaid amount") : 0n;
  if (paymentsSum + unpaid !== r.total) {
    return {
      error:
        `Payments (${fmt(paymentsSum)}) plus unpaid orders (${fmt(unpaid)}) don't add up to ` +
        `the report's total (${fmt(r.total)}).`,
    };
  }

  return {
    month: {
      ...period,
      month: period.from.slice(0, 7),
      wholeMonth,
      locationName: locations[0] ?? null,
      grossSales: n.gross,
      discounts: -(n.discounts + n.refunds),
      netSales: r.netSales,
      tax: r.tax,
      tips: r.tips + r.gratuity,
      giftCardsSold: r.giftCardsSold,
      card: paid.card,
      cash: paid.cash,
      giftCardsRedeemed: paid.gift,
      otherPayments: paid.other,
      overShort: paymentsSum - owed,
    },
  };
}

/**
 * The journal lines (by account code) for one month. Always balanced: money in (card,
 * cash, gift cards used) equals sales less discounts, plus tax, tips, gift cards sold
 * and the over/short difference.
 */
export function toastMonthLines(m: ToastMonth): { code: string; debit: bigint; credit: bigint }[] {
  const a = toastMonthAccounts;
  // Each amount as debit-minus-credit; a negative amount simply moves to the other side.
  const signed: [string, bigint][] = [
    [a.card, m.card + m.otherPayments],
    [a.cash, m.cash],
    [a.giftCards, m.giftCardsRedeemed],
    [a.sales, -m.grossSales],
    [a.discounts, m.discounts],
    [a.tax, -m.tax],
    [a.tips, -m.tips],
    [a.giftCards, -m.giftCardsSold],
    [a.overShort, -m.overShort],
  ];
  return signed
    .filter(([, v]) => v !== 0n)
    .map(([code, v]) => ({ code, debit: v > 0n ? v : 0n, credit: v < 0n ? -v : 0n }));
}

/** Which accounts a month needs: over/short only when there is a difference. */
export function toastMonthCodes(m: ToastMonth): string[] {
  return [...new Set(toastMonthLines(m).map((l) => l.code))];
}
