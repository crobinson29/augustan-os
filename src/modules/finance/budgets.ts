/**
 * Budgets: what the business planned to earn and spend, compared with what happened.
 * Pure functions (no database), tested in tests/budgets.test.ts.
 *
 * Budget amounts are whole cents in the direction the profit & loss shows them: sales
 * and costs positive, discounts and refunds (contra revenue) negative. Budgets are kept
 * per month; a period that covers only part of a month gets a share of that month's
 * budget by days (10 days of a 31-day month = 10/31 of it).
 */
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import { divRound, formatBps, isLaborCode, scaleBy, shiftMonth } from "./calculators";
import { profitAndLoss, type AccountTotal, type ReportSection, type Subtotal } from "./reports";

/** One account's budget for one month ("2026-07"). */
export type BudgetAmount = {
  code: string;
  name: string;
  type: AccountType;
  group: AccountGroup;
  month: string;
  amount: bigint;
};

// ─── Months and periods ──────────────────────────────────────────────────────

const dayNumber = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/** Days in a month given as "2026-02" → 28. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * The months a period touches and how many of each month's days it covers.
 * monthsInPeriod("2026-07-15", "2026-08-31") →
 *   [{ month: "2026-07", days: 17, of: 31 }, { month: "2026-08", days: 31, of: 31 }]
 */
export function monthsInPeriod(from: string, to: string): { month: string; days: number; of: number }[] {
  if (to < from) return [];
  const result: { month: string; days: number; of: number }[] = [];
  const last = to.slice(0, 7);
  for (let month = from.slice(0, 7); month <= last; month = shiftMonth(month, 1)) {
    const of = daysInMonth(month);
    const start = from > `${month}-01` ? from : `${month}-01`;
    const endOfMonth = `${month}-${String(of).padStart(2, "0")}`;
    const end = to < endOfMonth ? to : endOfMonth;
    result.push({ month, days: dayNumber(end) - dayNumber(start) + 1, of });
  }
  return result;
}

/** A P&L-direction amount as debit and credit, so it can go through the report builders. */
function asTotal(
  a: Pick<BudgetAmount, "code" | "name" | "type" | "group">,
  amount: bigint,
  column: string,
): AccountTotal {
  // Assets and expenses go up with debits; income goes up with credits.
  const debitSide = a.type === "ASSET" || a.type === "EXPENSE";
  const positive = amount >= 0n ? amount : -amount;
  const onDebit = debitSide === amount >= 0n;
  return {
    code: a.code,
    name: a.name,
    type: a.type,
    group: a.group,
    column,
    debit: onDebit ? positive : 0n,
    credit: onDebit ? 0n : positive,
  };
}

/**
 * The budget for a period, one total per account. Whole months count in full; part
 * months get their share by days (rounded to the cent, month by month).
 */
export function budgetForPeriod(amounts: readonly BudgetAmount[], from: string, to: string): AccountTotal[] {
  const share = new Map(monthsInPeriod(from, to).map((m) => [m.month, m]));
  const byCode = new Map<string, { account: BudgetAmount; total: bigint }>();
  for (const a of amounts) {
    const m = share.get(a.month);
    if (!m) continue;
    const part = m.days === m.of ? a.amount : divRound(a.amount * BigInt(m.days), BigInt(m.of));
    const row = byCode.get(a.code) ?? { account: a, total: 0n };
    row.total += part;
    byCode.set(a.code, row);
  }
  return [...byCode.values()].map((r) => asTotal(r.account, r.total, "budget"));
}

// ─── Budget vs actual ────────────────────────────────────────────────────────

export type Variance = {
  budget: bigint;
  actual: bigint;
  /** actual − budget. */
  difference: bigint;
  /** The difference as basis points of the budget (1000 = 10%); null when the budget is zero. */
  differenceBps: number | null;
  /** True when the difference is good news, false when bad, null when there is none. */
  favorable: boolean | null;
};

/**
 * How far actual is from budget. higherIsBetter is true for sales and profit (more is
 * good) and false for costs (more is bad).
 */
export function variance(budget: bigint, actual: bigint, higherIsBetter: boolean): Variance {
  const difference = actual - budget;
  const size = budget < 0n ? -budget : budget;
  return {
    budget,
    actual,
    difference,
    differenceBps: size === 0n ? null : Number(divRound(difference * 10_000n, size)),
    favorable: difference === 0n ? null : higherIsBetter === difference > 0n,
  };
}

export type BudgetRow = Variance & { code: string; name: string };
export type BudgetSection = { key: string; title: string; rows: BudgetRow[]; total: Variance };

export type BudgetReport = {
  revenue: BudgetSection;
  contraRevenue: BudgetSection;
  netSales: Variance;
  costOfSales: BudgetSection;
  grossProfit: Variance;
  operatingExpenses: BudgetSection;
  operatingProfit: Variance;
  otherIncome: BudgetSection;
  otherExpenses: BudgetSection;
  netProfit: Variance;
  /** False when no budget amount falls in the period (nothing to compare with). */
  hasBudget: boolean;
};

/**
 * Budget vs actual, laid out like the profit & loss. Pass the budget from
 * budgetForPeriod and the actual totals for the same period and shop (any column).
 */
export function budgetVsActual(budget: readonly AccountTotal[], actual: readonly AccountTotal[]): BudgetReport {
  const pl = profitAndLoss([
    ...budget.map((t) => ({ ...t, column: "budget" })),
    ...actual.map((t) => ({ ...t, column: "actual" })),
  ]);
  const pair = (amounts: Map<string | null, bigint>, higherIsBetter: boolean) =>
    variance(amounts.get("budget") ?? 0n, amounts.get("actual") ?? 0n, higherIsBetter);
  const section = (s: ReportSection, higherIsBetter: boolean): BudgetSection => ({
    key: s.key,
    title: s.title,
    rows: s.lines.map((l) => ({ code: l.code, name: l.name, ...pair(l.amounts, higherIsBetter) })),
    total: pair(s.totals, higherIsBetter),
  });
  const subtotal = (s: Subtotal) => pair(s.amounts, true);
  return {
    revenue: section(pl.revenue, true),
    contraRevenue: section(pl.contraRevenue, true),
    netSales: subtotal(pl.netSales),
    costOfSales: section(pl.costOfSales, false),
    grossProfit: subtotal(pl.grossProfit),
    operatingExpenses: section(pl.operatingExpenses, false),
    operatingProfit: subtotal(pl.operatingProfit),
    otherIncome: section(pl.otherIncome, true),
    otherExpenses: section(pl.otherExpenses, false),
    netProfit: subtotal(pl.netProfit),
    hasBudget: budget.some((t) => t.debit !== 0n || t.credit !== 0n),
  };
}

// ─── Filling in a budget ─────────────────────────────────────────────────────

/**
 * Last year's amounts as next year's budget: each month moved forward a year and
 * changed by a percentage (500 = +5%, -1000 = −10%). Works on any rows with a month
 * ("2025-07") and an amount; other fields are kept.
 */
export function rollForward<T extends { month: string; amount: bigint }>(
  rows: readonly T[],
  changeBps: number,
  years = 1,
): T[] {
  return rows.map((r) => ({ ...r, month: shiftMonth(r.month, 12 * years), amount: scaleBy(r.amount, changeBps) }));
}

/**
 * A yearly total split into 12 months that add up exactly to it. With weights (e.g.
 * last year's monthly sales) each month gets its share of the total; without weights,
 * or when they are all zero, the months get equal shares. Only the size of a weight
 * counts, not its sign. Left-over cents go to the months that were rounded down most.
 */
export function spreadYearly(total: bigint, weights?: readonly bigint[]): bigint[] {
  if (weights && weights.length !== 12) throw new Error("spreadYearly needs 12 weights, one per month.");
  const sizes = (weights ?? []).map((w) => (w < 0n ? -w : w));
  const useWeights = sizes.length === 12 && sizes.some((w) => w > 0n);
  const parts = useWeights ? sizes : Array.from({ length: 12 }, () => 1n);
  const whole = parts.reduce((s, w) => s + w, 0n);
  const size = total < 0n ? -total : total;

  const shares = parts.map((w, i) => ({ i, cents: (size * w) / whole, left: (size * w) % whole }));
  let leftOver = size - shares.reduce((s, x) => s + x.cents, 0n);
  const order = [...shares].sort((a, b) => (a.left === b.left ? a.i - b.i : a.left > b.left ? -1 : 1));
  for (const s of order) {
    if (leftOver === 0n) break;
    s.cents += 1n;
    leftOver -= 1n;
  }
  return shares.map((s) => (total < 0n ? -s.cents : s.cents));
}

/**
 * Reads what someone typed into a budget cell: "1,200", "$1200.50", "-50" or "(50)"
 * (both mean minus 50). Blank means zero. Whole cents only.
 */
export function parseBudgetInput(input: string): bigint | { error: string } {
  let text = input.trim().replace(/[$\s,]/g, "");
  if (text === "" || text === "-") return 0n;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith("-")) {
    negative = !negative;
    text = text.slice(1);
  }
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(text);
  if (!match) return { error: `"${input.trim()}" is not an amount. Type a number like 1200 or 1,200.50.` };
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  return negative ? -cents : cents;
}

/** Cents as text for a budget cell: 120000n → "1200", 120050n → "1200.50", 0n → "". */
export function budgetText(cents: bigint): string {
  if (cents === 0n) return "";
  const sign = cents < 0n ? "-" : "";
  const size = cents < 0n ? -cents : cents;
  const dollars = size / 100n;
  const rest = size % 100n;
  return rest === 0n ? `${sign}${dollars}` : `${sign}${dollars}.${String(rest).padStart(2, "0")}`;
}

/** Rounded to the nearest whole dollar (halves away from zero): 1249_50n → 1250_00n. */
export function roundToDollar(cents: bigint): bigint {
  return divRound(cents, 100n) * 100n;
}

/**
 * A yearly total typed for one account, spread over its months. Follows the shape of
 * what is already typed in the months; if they are empty, last year's months; if those
 * are empty too, equal months. A total in whole dollars is spread in whole dollars.
 */
export function spreadTotal(total: bigint, typed: readonly bigint[], lastYear?: readonly bigint[]): bigint[] {
  const weights = typed.some((v) => v !== 0n) ? typed : lastYear && lastYear.some((v) => v !== 0n) ? lastYear : undefined;
  if (total % 100n === 0n) return spreadYearly(total / 100n, weights).map((d) => d * 100n);
  return spreadYearly(total, weights);
}

/** Every account row of a budget report, in report order, with its section's title. */
export function budgetRows(report: BudgetReport): (BudgetRow & { section: string; sectionKey: string })[] {
  return [report.revenue, report.contraRevenue, report.costOfSales, report.operatingExpenses, report.otherIncome, report.otherExpenses].flatMap(
    (s) => s.rows.map((r) => ({ ...r, section: s.title, sectionKey: s.key })),
  );
}

/**
 * The accounts that missed their budget by the most money (bad news only), largest
 * first. Accounts with no budget count too: an unplanned cost is a miss.
 */
export function biggestMisses(report: BudgetReport, count = 3): (BudgetRow & { section: string; sectionKey: string })[] {
  const size = (v: bigint) => (v < 0n ? -v : v);
  return budgetRows(report)
    .filter((r) => r.favorable === false)
    .sort((a, b) => (size(b.difference) > size(a.difference) ? 1 : size(b.difference) < size(a.difference) ? -1 : a.code.localeCompare(b.code)))
    .slice(0, count);
}

// ─── Saying it in words (the report page and Ask Augustan share these) ───────────

/** "+8.0%" / "-9.1%" / "" when there is no budget to compare with. */
export function signedBps(bps: number | null): string {
  return bps === null ? "" : `${bps > 0 ? "+" : ""}${formatBps(bps)}`;
}

/**
 * How a miss reads, by kind of line: "$1,000.00 below budget" (sales), "$50.00 more
 * than budgeted" (discounts), "$400.00 over budget" or "$400.00 with no budget" (costs).
 */
export function describeMiss(row: Pick<BudgetRow, "budget" | "difference"> & { sectionKey: string }, fmt: (cents: bigint) => string): string {
  const size = fmt(row.difference < 0n ? -row.difference : row.difference);
  if (row.sectionKey === "revenue" || row.sectionKey === "otherIncome") return `${size} below budget`;
  if (row.sectionKey === "contra") return `${size} more than budgeted`;
  return row.budget === 0n ? `${size} with no budget` : `${size} over budget`;
}

/** Labor (accounts 6000–6099) and food & packaging (cost of sales) against budget. */
export function keyCosts(report: BudgetReport): { labor: Variance; food: Variance } {
  let budget = 0n;
  let actual = 0n;
  for (const r of report.operatingExpenses.rows) {
    if (!isLaborCode(r.code)) continue;
    budget += r.budget;
    actual += r.actual;
  }
  return { labor: variance(budget, actual, false), food: report.costOfSales.total };
}

/**
 * The answer to "are we on budget?" in two or three sentences: net profit against
 * budget, sales against budget, and the biggest misses.
 */
export function budgetAnswer(report: BudgetReport, where: string, periodLabel: string, fmt: (cents: bigint) => string): string {
  if (!report.hasBudget) return `There's no budget for ${where} in ${periodLabel}, so there's nothing to compare with.`;
  const p = report.netProfit;
  const s = report.netSales;
  const size = (v: bigint) => fmt(v < 0n ? -v : v);
  const profitWord = p.actual < 0n ? `a net loss of ${size(p.actual)}` : `a net profit of ${fmt(p.actual)}`;
  const planWord = p.budget < 0n ? `a planned loss of ${size(p.budget)}` : `a budget of ${fmt(p.budget)}`;
  const verdict =
    p.difference === 0n
      ? "exactly on budget"
      : `${size(p.difference)} ${p.favorable ? "better" : "worse"} than planned${p.differenceBps === null ? "" : ` (${signedBps(p.differenceBps)})`}`;
  const sales =
    s.difference === 0n
      ? ` Sales were exactly on budget at ${fmt(s.actual)}.`
      : ` Sales were ${fmt(s.actual)}, ${size(s.difference)} ${s.difference > 0n ? "above" : "below"} budget${s.differenceBps === null ? "" : ` (${signedBps(s.differenceBps)})`}.`;
  const misses = biggestMisses(report);
  const missText =
    misses.length === 0
      ? " No account did worse than budget."
      : ` Biggest ${misses.length === 1 ? "miss" : "misses"}: ${misses
          .map((m) => `${m.name.toLowerCase()} ${describeMiss(m, fmt)}${m.differenceBps === null ? "" : ` (${signedBps(m.differenceBps)})`}`)
          .join(", ")}.`;
  const empty = nothingRecorded(report).slice(0, 3);
  const emptyText =
    empty.length === 0
      ? ""
      : ` Nothing was recorded for ${empty.map((r) => `${r.name.toLowerCase()} (budget ${fmt(r.budget)})`).join(", ")}: check ${empty.length === 1 ? "it wasn't" : "they weren't"} missed.`;
  return `${where} made ${profitWord} in ${periodLabel} against ${planWord}: ${verdict}.${sales}${missText}${emptyText}`;
}

/**
 * A period cut back to the end of last month when it runs into the current month, which
 * isn't over yet (its sales and bills aren't all recorded, but its budget would count by
 * days). A period wholly inside the current month is kept as it is. today: "2026-12-19".
 */
export function completedPeriod(from: string, to: string, today: string): { from: string; to: string; cut: boolean } {
  const thisMonth = `${today.slice(0, 7)}-01`;
  if (to < thisMonth || from >= thisMonth) return { from, to, cut: false };
  const lastDay = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10);
  return { from, to: lastDay, cut: true };
}

/**
 * Costs with a budget but nothing at all recorded: often a bill or fee that was missed.
 * Only costs big enough to matter count: at least minShareBps of budgeted net sales
 * (default 1%), so an unused small allowance (e.g. $100 for repairs) isn't flagged. With
 * no sales budget (e.g. whole-company costs only), every such cost counts.
 */
export function nothingRecorded(report: BudgetReport, minShareBps = 100): BudgetRow[] {
  const sales = report.netSales.budget;
  return [report.costOfSales, report.operatingExpenses, report.otherExpenses]
    .flatMap((s) => s.rows)
    .filter((r) => r.budget > 0n && r.actual === 0n && (sales <= 0n || r.budget * 10_000n >= sales * BigInt(minShareBps)));
}

/**
 * The shop that stands out against its budget, for a dashboard tile: "Most over:
 * Lakeside +34.8%" (costs) or "Furthest below: Mall -6.2%" (sales). Only when that shop
 * did worse than budget and is at least minSpreadBps away from the best one; otherwise
 * null (the shops are close together).
 *
 * by money (for profit, whose budget can be close to zero in a slow month, which makes
 * percentages meaningless): compares dollars instead, e.g. "Furthest below: Lakeside
 * -$2,800.00", when the gap is at least minSpreadCents.
 */
export function budgetStandout(
  rows: readonly { label: string; v: Variance }[],
  higherIsBetter: boolean,
  options: { minSpreadBps?: number } | { minSpreadCents: bigint; fmt: (cents: bigint) => string } = {},
): string | null {
  const byMoney = "minSpreadCents" in options;
  const measure = (v: Variance) => (byMoney ? v.difference : v.differenceBps === null ? null : BigInt(v.differenceBps));
  const values = rows.flatMap((r) => {
    const m = measure(r.v);
    return m === null ? [] : [{ ...r, m }];
  });
  if (values.length < 2) return null;
  const sorted = [...values].sort((a, b) => (a.m < b.m ? -1 : a.m > b.m ? 1 : 0));
  const [low, high] = [sorted[0], sorted.at(-1)!];
  const minSpread = byMoney ? options.minSpreadCents : BigInt(options.minSpreadBps ?? 500);
  if (high.m - low.m < minSpread) return null;
  const worst = higherIsBetter ? low : high;
  if (worst.v.favorable !== false) return null;
  const amount = byMoney ? (worst.v.difference > 0n ? `+${options.fmt(worst.v.difference)}` : options.fmt(worst.v.difference)) : signedBps(worst.v.differenceBps);
  return `${higherIsBetter ? "Furthest below" : "Most over"}: ${worst.label} ${amount}`;
}
