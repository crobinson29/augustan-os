/**
 * Sales tax (pure, no database): filing periods and due dates, the tax each shop collected
 * against the rate the company entered, filing entries and matching payments already in the
 * books. Rates are thousandths of a percent (7000 = 7%, 9875 = 9.875%), like loan rates: sales
 * tax rates often have three decimals. Amounts are cents. Data side in ./sales-tax-data.ts.
 */
import { MoneyError, parseMoney } from "@/lib/money";
import { onOrAfterWorkday } from "@/modules/payroll/tax-dates";

export type Frequency = "MONTHLY" | "QUARTERLY" | "ANNUAL";
export const frequencies: { value: Frequency; label: string }[] = [
  { value: "MONTHLY", label: "Every month" },
  { value: "QUARTERLY", label: "Every quarter" },
  { value: "ANNUAL", label: "Once a year" },
];

export type Period = { start: string; end: string; label: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const parts = (date: string) => ({ y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)) - 1 });
export const addDaysText = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** The filing period a day falls in. */
export function periodContaining(frequency: Frequency, date: string): Period {
  const { y, m } = parts(date);
  if (frequency === "MONTHLY") return { start: ymd(y, m, 1), end: ymd(y, m + 1, 0), label: `${MONTHS[m]} ${y}` };
  if (frequency === "QUARTERLY") {
    const q = Math.floor(m / 3);
    return { start: ymd(y, q * 3, 1), end: ymd(y, q * 3 + 3, 0), label: `Q${q + 1} ${y}` };
  }
  return { start: ymd(y, 0, 1), end: ymd(y, 11, 31), label: String(y) };
}

/** Every period from the one holding `from` to the one holding `to`, newest first (at most `limit`). */
export function periodsBetween(frequency: Frequency, from: string, to: string, limit = 36): Period[] {
  const out: Period[] = [];
  let p = periodContaining(frequency, to);
  const first = periodContaining(frequency, from).start;
  while (p.start >= first && out.length < limit) {
    out.push(p);
    p = periodContaining(frequency, addDaysText(p.start, -1));
  }
  return out;
}

/**
 * The return is due on `dueDay` of the month after the period ends (the month's last day when
 * shorter); a due date on a weekend or federal holiday moves to the next weekday, as states do.
 */
export function dueDate(periodEnd: string, dueDay: number): string {
  const { y, m } = parts(periodEnd);
  const last = new Date(Date.UTC(y, m + 2, 0)).getUTCDate();
  return onOrAfterWorkday(ymd(y, m + 1, Math.min(dueDay, last)));
}

export type RateChange = { fromDate: string; rateMilli: number };
export type RateSegment = { from: string; to: string; rateMilli: number | null };

/** The days of [start, end] split where a shop's rate changes; days before its first rate have none. */
export function rateSegments(rates: readonly RateChange[], start: string, end: string): RateSegment[] {
  const sorted = [...rates].sort((a, b) => a.fromDate.localeCompare(b.fromDate));
  const rateOn = (d: string) => {
    let r: number | null = null;
    for (const c of sorted) if (c.fromDate <= d) r = c.rateMilli;
    return r;
  };
  const cuts = [start, ...sorted.map((c) => c.fromDate).filter((d) => d > start && d <= end)];
  return cuts.map((from, i) => ({ from, to: i + 1 < cuts.length ? addDaysText(cuts[i + 1], -1) : end, rateMilli: rateOn(from) }));
}

/** Tax on an amount at a rate in thousandths of a percent, rounded half away from zero. */
export function taxAt(amount: bigint, rateMilli: number): bigint {
  const n = amount * BigInt(rateMilli);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const r = (abs + 50_000n) / 100_000n;
  return neg ? -r : r;
}

/** 7000 → "7%", 9875 → "9.875%". */
export function formatTaxRate(milli: number): string {
  const whole = Math.floor(milli / 1000);
  const frac = String(milli % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""}%`;
}

/** Tax collected as a share of net sales, in thousandths of a percent; null without sales. */
export function effectiveRate(collected: bigint, netSales: bigint): number | null {
  if (netSales <= 0n) return null;
  return Number((collected * 100_000n * 2n + netSales) / (2n * netSales));
}

export type DayTax = { netSales: bigint; collected: bigint };
export type ShopPeriod = {
  netSales: bigint;
  collected: bigint;
  /** Net sales × the shop's rate on each day; null when sales fall on days with no rate. */
  expected: bigint | null;
  /** "ok", "low" (collected less than expected), "high", or "no-rate". */
  check: "ok" | "low" | "high" | "no-rate" | "no-sales";
  rateText: string;
};

/** A difference this small between collected and expected is rounding: 2% of the expected tax, at least $5. */
export function tolerance(expected: bigint): bigint {
  const two = (expected < 0n ? -expected : expected) / 50n;
  return two > 500n ? two : 500n;
}

/** One shop's figures for a period, from its days (date → net sales and tax collected). */
export function shopPeriod(days: ReadonlyMap<string, DayTax>, rates: readonly RateChange[], period: Period): ShopPeriod {
  let netSales = 0n;
  let collected = 0n;
  let expected: bigint | null = 0n;
  const segments = rateSegments(rates, period.start, period.end);
  for (const seg of segments) {
    let segSales = 0n;
    for (const [date, d] of days) {
      if (date < seg.from || date > seg.to) continue;
      segSales += d.netSales;
      collected += d.collected;
    }
    netSales += segSales;
    if (seg.rateMilli === null) {
      if (segSales !== 0n) expected = null;
    } else if (expected !== null) expected += taxAt(segSales, seg.rateMilli);
  }
  const used = [...new Set(segments.map((s) => s.rateMilli).filter((r): r is number => r !== null))];
  const rateText = used.length === 0 ? "No rate" : used.map(formatTaxRate).join(" then ");
  let check: ShopPeriod["check"];
  if (netSales === 0n && collected === 0n) check = "no-sales";
  else if (expected === null) check = "no-rate";
  else if (collected < expected - tolerance(expected)) check = "low";
  else if (collected > expected + tolerance(expected)) check = "high";
  else check = "ok";
  return { netSales, collected, expected, check, rateText };
}

export type FilingStatus =
  | { kind: "filed" }
  | { kind: "open"; due: string }
  | { kind: "due"; due: string; daysLeft: number }
  | { kind: "late"; due: string; daysLate: number };

/** Where a period stands today: filed, not over yet, due, or late. */
export function periodStatus(period: Period, filed: boolean, today: string, dueDay: number): FilingStatus {
  const due = dueDate(period.end, dueDay);
  if (filed) return { kind: "filed" };
  if (period.end >= today) return { kind: "open", due };
  if (due >= today) return { kind: "due", due, daysLeft: dayDiff(due, today) };
  return { kind: "late", due, daysLate: dayDiff(today, due) };
}

/** The oldest period that has ended and isn't filed: returns are filed in order. */
export function nextToFile(periods: readonly Period[], filedStarts: ReadonlySet<string>, today: string): Period | null {
  const ended = periods.filter((p) => p.end < today && !filedStarts.has(p.start));
  return ended.sort((a, b) => a.start.localeCompare(b.start))[0] ?? null;
}

export type FilingLine = { accountId: string; locationId: string | null; debit: bigint; credit: bigint; memo?: string };
export type TaxShare = { locationId: string | null; amount: bigint };

/**
 * The entry for a return paid here: each shop's tax collected comes off the tax account at that
 * shop (so each shop's balance goes back to zero) and the payment leaves the bank. When the state took less (a discount for filing on time) or more (a penalty),
 * the difference goes to the account chosen for it.
 */
export function filingLines(
  accounts: { tax: string; bank: string; difference: string | null },
  shares: readonly TaxShare[],
  paid: bigint,
): FilingLine[] | { error: string } {
  if (paid < 0n) return { error: "The amount paid can't be below zero." };
  const collected = shares.reduce((t, s) => t + s.amount, 0n);
  const diff = collected - paid;
  if (diff !== 0n && !accounts.difference) {
    return { error: "The amount paid isn't the tax collected: choose the account for the difference (a discount kept, or a penalty)." };
  }
  const lines: FilingLine[] = [];
  for (const s of shares) {
    if (s.amount > 0n) lines.push({ accountId: accounts.tax, locationId: s.locationId, debit: s.amount, credit: 0n });
    if (s.amount < 0n) lines.push({ accountId: accounts.tax, locationId: s.locationId, debit: 0n, credit: -s.amount });
  }
  if (paid > 0n) lines.push({ accountId: accounts.bank, locationId: null, debit: 0n, credit: paid });
  if (diff > 0n) lines.push({ accountId: accounts.difference!, locationId: null, debit: 0n, credit: diff, memo: "Kept from the sales tax return (discount)" });
  if (diff < 0n) lines.push({ accountId: accounts.difference!, locationId: null, debit: -diff, credit: 0n, memo: "Paid over the tax collected (penalty or interest)" });
  return lines;
}

export type TaxBooked = { id: string; date: string; taxDebit: bigint };
export type FilingMatch = TaxBooked & { exact: boolean };

/** How long after the due date a payment already in the books is still offered as this return's. */
export const MATCH_DAYS_AFTER_DUE = 30;

/** Entries that are probably this return's payment: tax account debits after the period, up to 30 days past due; exact amounts first. */
export function filingMatches(period: Period, due: string, collected: bigint, entries: readonly TaxBooked[]): FilingMatch[] {
  const hi = addDaysText(due, MATCH_DAYS_AFTER_DUE);
  return entries
    .filter((e) => e.date > period.end && e.date <= hi && e.taxDebit > 0n)
    .map((e) => ({ ...e, exact: e.taxDebit === collected }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || Math.abs(dayDiff(a.date, due)) - Math.abs(dayDiff(b.date, due)));
}

// ─── Reading forms ────────────────────────────────────────────────────────────

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** "7", "7%", "9.875" → thousandths of a percent. Up to 3 decimals, 0 to 25%. */
export function readTaxRate(text: string): number | null {
  const m = /^(\d{1,2})(?:\.(\d{0,3}))?\s*%?$/.exec(text.trim());
  if (!m) return null;
  const milli = Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
  return milli <= 25_000 ? milli : null;
}

export type TaxSettingsInput = { frequency: Frequency; dueDay: number; startDate: string; taxAccountId: string };

export function readTaxSettings(form: { frequency: string; dueDay: string; startDate: string; taxAccountId: string }): TaxSettingsInput | { error: string } {
  const frequency = frequencies.find((f) => f.value === form.frequency)?.value;
  if (!frequency) return { error: "Choose how often the company files sales tax." };
  const dueDay = Number(form.dueDay.trim());
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) return { error: "The due day must be a day of the month, 1 to 31." };
  if (!isDate(form.startDate)) return { error: "Give the first day to track sales tax from." };
  if (!form.taxAccountId) return { error: "Choose the account sales tax is recorded in." };
  return { frequency, dueDay, startDate: periodContaining(frequency, form.startDate).start, taxAccountId: form.taxAccountId };
}

export function readRateChange(form: { fromDate: string; rate: string }): RateChange | { error: string } {
  if (!isDate(form.fromDate)) return { error: "Give the date the rate starts." };
  const rateMilli = readTaxRate(form.rate);
  if (rateMilli === null) return { error: "Give the combined rate, like 7 or 9.875 (up to 3 decimals, at most 25%). Use 0 where sales aren't taxed." };
  return { fromDate: form.fromDate, rateMilli };
}

/** The amount and date of a payment typed on the filing form. */
export function readFiling(form: { paid: string; paidOn: string }, currency: string, today: string): { paid: bigint; paidOn: string } | { error: string } {
  if (!isDate(form.paidOn)) return { error: "Give the date it was paid." };
  if (form.paidOn > today) return { error: "The payment date can't be in the future." };
  const text = form.paid.trim().replace(/^\$/, "");
  if (!text) return { error: "Give the amount paid (0 for a return with nothing to pay)." };
  try {
    const paid = parseMoney(text, currency).amount;
    if (paid < 0n) return { error: "The amount paid can't be below zero." };
    return { paid, paidOn: form.paidOn };
  } catch (e) {
    return { error: e instanceof MoneyError ? `Amount paid: ${e.message}` : "The amount paid isn't an amount." };
  }
}

// ─── More than one return on one tax account ─────────────────────────────────

/** A shop's rate on a day (null before its first rate). */
export function rateOnDay(rates: readonly RateChange[], date: string): number | null {
  let best: RateChange | null = null;
  for (const c of rates) if (c.fromDate <= date && (!best || c.fromDate > best.fromDate)) best = c;
  return best?.rateMilli ?? null;
}

/**
 * Shares an amount out by weights to the cent (largest remainder, so the parts add up exactly; ties go
 * to the earlier part). With no weight above zero the first part takes it all. Works for negative amounts.
 */
export function splitCollected(amount: bigint, weights: readonly number[]): bigint[] {
  if (weights.length === 0) return [];
  const w = weights.map((x) => BigInt(Math.max(0, Math.round(x))));
  const total = w.reduce((t, x) => t + x, 0n);
  if (total === 0n) return weights.map((_, i) => (i === 0 ? amount : 0n));
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const parts = w.map((x) => (abs * x) / total);
  let left = abs - parts.reduce((t, x) => t + x, 0n);
  const order = w.map((x, i) => ({ i, rem: (abs * x) % total })).sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  for (const o of order) {
    if (left === 0n) break;
    parts[o.i] += 1n;
    left -= 1n;
  }
  return neg ? parts.map((p) => -p) : parts;
}

export type ReturnRates = { id: string; rates: ReadonlyMap<string, readonly RateChange[]> };

/**
 * One return's part of the tax collected when several returns use the same tax account: each shop-day's
 * tax is shared out by the returns' rates for that shop on that day (`index` is this return's place in
 * `returns`, in page order). Tax on lines without a shop ("none"), and days no return has a rate for,
 * go to the first return.
 */
export function returnShare(days: ReadonlyMap<string, ReadonlyMap<string, DayTax>>, returns: readonly ReturnRates[], index: number): Map<string, Map<string, DayTax>> {
  const out = new Map<string, Map<string, DayTax>>();
  for (const [shop, byDay] of days) {
    const mine = new Map<string, DayTax>();
    for (const [date, d] of byDay) {
      const weights = shop === "none" ? [] : returns.map((r) => rateOnDay(r.rates.get(shop) ?? [], date) ?? 0);
      const collected = returns.length <= 1 ? d.collected : shop === "none" ? (index === 0 ? d.collected : 0n) : splitCollected(d.collected, weights)[index];
      mine.set(date, { netSales: d.netSales, collected });
    }
    out.set(shop, mine);
  }
  return out;
}

/** A return's name: 1–40 characters, e.g. "State sales tax" or "City tax". */
export function readReturnName(text: string): string | { error: string } {
  const name = text.trim().replace(/\s+/g, " ");
  if (!name) return { error: "Give the return a name, like \"State sales tax\" or \"City tax\"." };
  if (name.length > 40) return { error: "Keep the name to 40 characters." };
  return name;
}
