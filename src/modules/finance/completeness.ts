/**
 * Data completeness: is anything obviously missing from the books for a period? Shown as
 * an "Incomplete" badge on the dashboard, every report and their downloads. It only looks
 * for gaps; it never changes a figure.
 *
 * Per shop: POS sales for every day (from the day the shop's first sale was recorded, up
 * to yesterday), and any payroll and any bills or expenses in each finished month. Per
 * company: any bank import in each finished month. And a sanity check: a net margin above
 * 60% usually means costs haven't been entered.
 *
 * Pure (no database), tested in tests/completeness.test.ts; data in completeness-data.ts.
 */
import { formatBps } from "./calculators";

/** Net margin above this (basis points) is flagged "Check: costs may be missing". */
export const HIGH_MARGIN_BPS = 6_000;
/** At most this many gaps are listed for one shop's sales; the rest are counted. */
const MAX_RANGES = 6;

export type CompletenessShop = {
  id: string;
  name: string;
  /** The shop's first recorded sale ever (YYYY-MM-DD); null if it has none. */
  firstSale: string | null;
};

export type CompletenessInput = {
  from: string;
  to: string;
  today: string;
  shops: readonly CompletenessShop[];
  /** Days with POS sales per shop id (sales entries, plus the days summary imports cover). */
  salesDays: ReadonlyMap<string, ReadonlySet<string>>;
  /** `${shopId}|YYYY-MM` for every shop-month with a payroll (labor 6000–6099) line. */
  payroll: ReadonlySet<string>;
  /** `${shopId}|YYYY-MM` for every shop-month with a bill or other cost line (not labor). */
  expenses: ReadonlySet<string>;
  /** YYYY-MM months with at least one bank import. */
  bankMonths: ReadonlySet<string>;
  /** Whether the company has a bank account to import into at all. */
  checkBank: boolean;
  /** Net sales and net profit for the whole period (name null) and per shop or company. */
  margins: readonly { name: string | null; netSales: bigint; netProfit: bigint }[];
};

export type CompletenessIssue = { kind: "sales" | "payroll" | "expenses" | "bank" | "margin"; text: string };
export type Completeness = {
  /** Gaps in the data: these make the badge say "Incomplete". */
  missing: CompletenessIssue[];
  /** Sanity checks on the figures ("Check: costs may be missing …"). */
  checks: CompletenessIssue[];
};

const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const monthShort = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const nextMonth = (month: string) => addDays(lastDay(month), 1).slice(0, 7);

/** "Nov 3", with the year when `withYear`. */
export function dayLabel(d: string, withYear: boolean): string {
  return `${monthShort[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}${withYear ? ` ${d.slice(0, 4)}` : ""}`;
}

/** "Nov 3 to 5", "Oct 30 to Nov 2", or "Nov 3" for one day. */
export function rangeLabel(from: string, to: string, withYear: boolean): string {
  if (from === to) return dayLabel(from, withYear);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${dayLabel(from, false)} to ${Number(to.slice(8, 10))}${withYear ? ` ${to.slice(0, 4)}` : ""}`;
  return `${dayLabel(from, withYear)} to ${dayLabel(to, withYear)}`;
}

/** "Nov", "Oct, Nov", "Jan to Nov" (consecutive months run together), with years when `withYear`. */
export function monthsLabel(months: readonly string[], withYear: boolean): string {
  const label = (m: string) => `${monthShort[Number(m.slice(5, 7)) - 1]}${withYear ? ` ${m.slice(0, 4)}` : ""}`;
  const sorted = [...new Set(months)].sort();
  const runs: string[][] = [];
  for (const m of sorted) {
    const run = runs.at(-1);
    if (run && nextMonth(run.at(-1)!) === m) run.push(m);
    else runs.push([m]);
  }
  return runs.map((r) => (r.length === 1 ? label(r[0]) : r.length === 2 ? `${label(r[0])}, ${label(r[1])}` : `${label(r[0])} to ${label(r.at(-1)!)}`)).join(", ");
}

/** The runs of days from `from` to `to` that are not in `have`. */
export function missingRanges(have: ReadonlySet<string>, from: string, to: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (have.has(d)) continue;
    const run = out.at(-1);
    if (run && addDays(run.to, 1) === d) run.to = d;
    else out.push({ from: d, to: d });
  }
  return out;
}

/** The months a period touches whose last day is before today: those can be checked. */
export function finishedMonths(from: string, to: string, today: string): string[] {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = nextMonth(m)) if (lastDay(m) < today) out.push(m);
  return out;
}

/** Everything that looks missing for the period, and the margin check. */
export function checkCompleteness(input: CompletenessInput): Completeness {
  const { from, to, today, shops } = input;
  const withYear = from.slice(0, 4) !== to.slice(0, 4) || to.slice(0, 4) !== today.slice(0, 4);
  const missing: CompletenessIssue[] = [];
  const yesterday = addDays(today, -1);

  // POS sales, day by day, per shop.
  for (const shop of shops) {
    const start = shop.firstSale && shop.firstSale > from ? shop.firstSale : from;
    const end = to < yesterday ? to : yesterday;
    if (shop.firstSale === null) {
      if (from <= end) missing.push({ kind: "sales", text: `No POS sales recorded for ${shop.name}` });
      continue;
    }
    if (start > end) continue;
    const gaps = missingRanges(input.salesDays.get(shop.id) ?? new Set(), start, end);
    if (gaps.length === 0) continue;
    const shown = gaps.slice(0, MAX_RANGES).map((g) => rangeLabel(g.from, g.to, withYear));
    const rest = gaps.slice(MAX_RANGES).reduce((t, g) => t + (Date.parse(g.to) - Date.parse(g.from)) / DAY + 1, 0);
    missing.push({ kind: "sales", text: `POS sales missing ${shown.join(", ")}${rest ? ` and ${rest} more day${rest === 1 ? "" : "s"}` : ""} for ${shop.name}` });
  }

  // Payroll and bills/expenses: per finished month, per shop that was selling by then.
  const months = finishedMonths(from, to, today);
  const monthly = (kind: "payroll" | "expenses", have: ReadonlySet<string>, what: string) => {
    // Group months by the shops missing, so "No payroll for Oct, Nov" reads as one line.
    const byShops = new Map<string, { names: string[]; months: string[]; all: boolean }>();
    for (const m of months) {
      const open = shops.filter((s) => s.firstSale !== null && s.firstSale <= lastDay(m));
      if (open.length === 0) continue;
      const lacking = open.filter((s) => !have.has(`${s.id}|${m}`));
      if (lacking.length === 0) continue;
      const all = lacking.length === open.length && open.length === shops.filter((s) => s.firstSale !== null).length;
      const key = all ? "*" : lacking.map((s) => s.id).join(",");
      const group = byShops.get(key) ?? { names: lacking.map((s) => s.name), months: [], all };
      group.months.push(m);
      byShops.set(key, group);
    }
    for (const g of byShops.values()) {
      missing.push({ kind, text: `No ${what} for ${monthsLabel(g.months, withYear)}${g.all ? "" : ` at ${g.names.join(", ")}`}` });
    }
  };
  monthly("payroll", input.payroll, "payroll");
  monthly("expenses", input.expenses, "bills or expenses");

  // Bank imports: per company, per finished month since sales began.
  if (input.checkBank) {
    const firstSale = shops.map((s) => s.firstSale).filter((d): d is string => d !== null).sort()[0];
    const noBank = months.filter((m) => firstSale !== undefined && firstSale <= lastDay(m) && !input.bankMonths.has(m));
    if (noBank.length) missing.push({ kind: "bank", text: `No bank imports for ${monthsLabel(noBank, withYear)}` });
  }

  // A margin no business makes usually means costs were never entered.
  const checks: CompletenessIssue[] = [];
  for (const m of input.margins) {
    if (m.netSales <= 0n || m.netProfit * 10_000n <= BigInt(HIGH_MARGIN_BPS) * m.netSales) continue;
    const bp = Number((m.netProfit * 10_000n) / m.netSales);
    checks.push({ kind: "margin", text: `Check: costs may be missing (net margin ${formatBps(bp)}${m.name ? ` at ${m.name}` : ""})` });
  }
  return { missing, checks };
}

/** True when there's something to show. */
export function hasIssues(c: Completeness): boolean {
  return c.missing.length > 0 || c.checks.length > 0;
}

/** The lines a CSV or PDF download carries at the top (empty when nothing is missing). */
export function completenessLines(c: Completeness): string[] {
  if (!hasIssues(c)) return [];
  return [...(c.missing.length ? ["Incomplete: some data is missing for this period"] : []), ...c.missing.map((i) => i.text), ...c.checks.map((i) => i.text)];
}
