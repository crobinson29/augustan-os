/**
 * Financial calculation tools: the ratios and "what if" math that the dashboard, the
 * chat command center and a calculators page will all share, so every screen gives the
 * same answer.
 *
 * Pure functions (no database), tested in tests/calculators.test.ts.
 *
 * Rules:
 * - Money is whole cents in a bigint (12345n = $123.45), never a decimal number.
 * - Percentages are returned as basis points: 1 bp = 0.01%, so 625 = 6.25%.
 *   Show them with formatRate() from ./franchise-fees.
 * - When a result can't be worked out (e.g. dividing by zero sales), the answer is null,
 *   never a made-up number.
 */
import { feeAccounts } from "./franchise-fees";
import { profitAndLoss, type AccountTotal } from "./reports";

// ─── Rounding helpers ────────────────────────────────────────────────────────

/** a ÷ b rounded to the nearest whole number; halves round away from zero. b must be > 0. */
export function divRound(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error("divRound needs a divisor above zero.");
  const half = b / 2n;
  return a >= 0n ? (a + half) / b : -((-a + half) / b);
}

/** a ÷ b rounded up to the next whole number, for a, b > 0 (e.g. sales needed). */
function divCeil(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

/** An amount changed by a percentage in basis points: scaleBy(10000n, 500) = 10500n (+5%). */
export function scaleBy(amount: bigint, changeBps: number): bigint {
  return divRound(amount * BigInt(10_000 + Math.round(changeBps)), 10_000n);
}

// ─── Percentages ─────────────────────────────────────────────────────────────

/** part ÷ whole as basis points (rounded), e.g. 2,500 of 10,000 → 2500 (25%). Null if whole ≤ 0. */
export function ratioBps(part: bigint, whole: bigint): number | null {
  if (whole <= 0n) return null;
  return Number(divRound(part * 10_000n, whole));
}

/** Basis points as a percentage for screens: 2805 → "28.1%", -250 → "-2.5%". */
export function formatBps(bps: number, digits = 1): string {
  return `${(bps / 100).toFixed(digits)}%`;
}

/**
 * How much a number went up or down, as basis points of the earlier one.
 * 1,000 → 1,250 is +2500 (+25%). Null when the earlier number is zero.
 * Compared with the size of the earlier number, so a loss shrinking from -100 to -50
 * shows as an improvement (+50%).
 */
export function percentChange(now: bigint, before: bigint): number | null {
  if (before === 0n) return null;
  const size = before < 0n ? -before : before;
  return Number(divRound((now - before) * 10_000n, size));
}

// ─── Shop ratios from the books ──────────────────────────────────────────────

/** Labor accounts in our numbering: 6000–6099 (wages, payroll taxes, benefits). */
export function isLaborCode(code: string): boolean {
  return code >= "6000" && code < "6100";
}

/** Costs that rise and fall with sales: card fees and the franchise fees. */
const percentOfSalesCodes = new Set<string>([feeAccounts.royalty, feeAccounts.brandFund, "6300"]);

export type CostBreakdown = {
  netSales: bigint;
  /** Food, ingredients, packaging, drinks (the cost of sales group). */
  costOfSales: bigint;
  /** Wages, payroll taxes and benefits (accounts 6000–6099). */
  labor: bigint;
  /** Royalty plus brand marketing fund. */
  franchiseFees: bigint;
  /** Costs that move with sales: cost of sales, card fees, franchise fees. */
  variableCosts: bigint;
  /** Everything else: rent, salaries, insurance, software… */
  fixedCosts: bigint;
  netProfit: bigint;
};

/**
 * Sorts a period's income and expense totals into the buckets the ratios need.
 * Pass the same totals you would give profitAndLoss(); to look at one shop, pass only
 * that shop's totals. Fixed + variable = all costs, so net sales − both = net profit
 * (plus any other income).
 */
export function costBreakdown(totals: readonly AccountTotal[]): CostBreakdown {
  const pl = profitAndLoss(totals);
  const lineTotal = (codes: (code: string) => boolean) =>
    pl.operatingExpenses.lines.filter((l) => codes(l.code)).reduce((sum, l) => sum + l.total, 0n);

  const costOfSales = pl.costOfSales.total;
  const labor = lineTotal(isLaborCode);
  const franchiseFees = lineTotal((c) => c === feeAccounts.royalty || c === feeAccounts.brandFund);
  const percentOfSales = lineTotal((c) => percentOfSalesCodes.has(c));
  const allCosts = costOfSales + pl.operatingExpenses.total + pl.otherExpenses.total;
  const variableCosts = costOfSales + percentOfSales;
  return {
    netSales: pl.netSales.total,
    costOfSales,
    labor,
    franchiseFees,
    variableCosts,
    fixedCosts: allCosts - variableCosts,
    netProfit: pl.netProfit.total,
  };
}

export type ShopRatios = {
  /** Cost of sales ÷ net sales ("food cost %"). */
  foodCostBps: number | null;
  /** Labor ÷ net sales. */
  laborBps: number | null;
  /** (Food + labor) ÷ net sales: the main number restaurants watch. */
  primeCostBps: number | null;
  /** Royalty + brand fund ÷ net sales: should match the franchise agreement. */
  franchiseFeesBps: number | null;
  /** Net profit ÷ net sales. */
  netMarginBps: number | null;
};

/** The standard food-business ratios, each as a share of net sales. */
export function shopRatios(costs: CostBreakdown): ShopRatios {
  const of = (part: bigint) => ratioBps(part, costs.netSales);
  return {
    foodCostBps: of(costs.costOfSales),
    laborBps: of(costs.labor),
    primeCostBps: of(costs.costOfSales + costs.labor),
    franchiseFeesBps: of(costs.franchiseFees),
    netMarginBps: of(costs.netProfit),
  };
}

// ─── Break-even ──────────────────────────────────────────────────────────────

/**
 * The sales needed to cover all costs (profit of exactly zero), rounded up to the cent.
 *
 * Every dollar of sales carries some variable cost (food, card and franchise fees), so
 * only the rest of it pays the fixed costs:
 *   break-even = fixed costs ÷ (1 − variable costs ÷ sales)
 *
 * Null when there are no sales to learn from, or when variable costs eat all of the
 * sales (no amount of selling would break even).
 */
export function breakEvenSales(costs: Pick<CostBreakdown, "netSales" | "variableCosts" | "fixedCosts">): bigint | null {
  const { netSales, variableCosts, fixedCosts } = costs;
  if (netSales <= 0n || variableCosts >= netSales) return null;
  if (fixedCosts <= 0n) return 0n;
  return divCeil(fixedCosts * netSales, netSales - variableCosts);
}

// ─── Daily averages ──────────────────────────────────────────────────────────

/** Days from `from` to `to`, counting both ("2026-11-01" to "2026-11-30" = 30). */
export function daysInclusive(from: string, to: string): number | null {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.round((end - start) / 86_400_000) + 1;
}

const dayText = (time: number) => new Date(time).toISOString().slice(0, 10);

/** True when the period is exactly one calendar month, e.g. 2026-11-01 to 2026-11-30. */
export function isWholeMonth(from: string, to: string): boolean {
  if (!from.endsWith("-01") || from.slice(0, 7) !== to.slice(0, 7)) return false;
  const start = Date.parse(`${from}T00:00:00Z`);
  if (Number.isNaN(start)) return false;
  const d = new Date(start);
  return to === dayText(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

/**
 * The period to compare with: the whole month before for a whole month (November is
 * compared with all of October), otherwise the same number of days just before.
 * Null for an invalid period.
 */
export function previousPeriod(from: string, to: string): { from: string; to: string } | null {
  const days = daysInclusive(from, to);
  if (days === null) return null;
  const start = Date.parse(`${from}T00:00:00Z`);
  if (isWholeMonth(from, to)) {
    const d = new Date(start);
    return {
      from: dayText(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)),
      to: dayText(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)),
    };
  }
  return { from: dayText(start - days * 86_400_000), to: dayText(start - 86_400_000) };
}

/**
 * The earlier period to compare with (see previousPeriod), but only when the books cover
 * all of it: comparing with days before anything was recorded makes nonsense like
 * ▲ 1953%. `booksStart` is the first day with any entry (YYYY-MM-DD); null means no
 * entries at all. Null when there's nothing fair to compare with.
 */
export function comparisonPeriod(from: string, to: string, booksStart: string | null): { from: string; to: string } | null {
  const before = previousPeriod(from, to);
  if (!before || booksStart === null || before.from < booksStart) return null;
  return before;
}

/**
 * The same day one year earlier (YYYY-MM-DD). A month's last day stays the last day, so
 * 2025-02-28 becomes 2024-02-29 and 2024-02-29 becomes 2023-02-28. Null for a bad date.
 */
export function yearEarlier(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || daysInclusive(day, day) === null) return null;
  const [y, m, d] = day.split("-").map(Number);
  const lastOf = (year: number) => new Date(Date.UTC(year, m, 0)).getUTCDate();
  const day2 = d === lastOf(y) ? lastOf(y - 1) : Math.min(d, lastOf(y - 1));
  return dayText(Date.UTC(y - 1, m - 1, day2));
}

/**
 * The same period one year earlier, for "compare with last year": July 2026 → July 2025,
 * Dec 1–18, 2026 → Dec 1–18, 2025. Null for an invalid period, and when the books don't
 * cover all of it (`booksStart`: the first day with any entry; null = no entries).
 */
export function priorYearPeriod(from: string, to: string, booksStart: string | null): { from: string; to: string } | null {
  if (daysInclusive(from, to) === null || booksStart === null) return null;
  const earlier = { from: yearEarlier(from)!, to: yearEarlier(to)! };
  return earlier.from < booksStart ? null : earlier;
}

/** An amount spread evenly over the days of a period, e.g. average daily sales. */
export function averagePerDay(total: bigint, from: string, to: string): bigint | null {
  const days = daysInclusive(from, to);
  return days === null ? null : divRound(total, BigInt(days));
}

// ─── Cash runway ─────────────────────────────────────────────────────────────

export type CashRunway = {
  /** Average cash lost per month (positive), or 0 when cash isn't going down. */
  burnPerMonth: bigint;
  /** Months until cash runs out at that pace, to one decimal; null when cash isn't going down. */
  months: number | null;
};

/**
 * How long the cash lasts if the recent months repeat.
 * `monthlyNetCash` is each month's cash in minus cash out (negative = cash went down),
 * oldest first. Uses the average of all months given; pass the last 3 for a recent view.
 */
export function cashRunway(cash: bigint, monthlyNetCash: readonly bigint[]): CashRunway {
  if (monthlyNetCash.length === 0) return { burnPerMonth: 0n, months: null };
  const total = monthlyNetCash.reduce((sum, m) => sum + m, 0n);
  const average = divRound(total, BigInt(monthlyNetCash.length));
  if (average >= 0n) return { burnPerMonth: 0n, months: null };
  const burn = -average;
  if (cash <= 0n) return { burnPerMonth: burn, months: 0 };
  // Tenths of a month, rounded down, so the answer never sounds better than it is.
  return { burnPerMonth: burn, months: Number((cash * 10n) / burn) / 10 };
}

// ─── Forecast ────────────────────────────────────────────────────────────────

/**
 * A simple forecast: the next `periods` months are each the average of the last
 * `window` months. Honest and easy to explain; it ignores seasons, so treat it as a
 * rough guide. Returns [] when there is no history.
 */
export function trailingAverageForecast(history: readonly bigint[], window: number, periods: number): bigint[] {
  const recent = history.slice(-Math.max(1, Math.floor(window)));
  if (recent.length === 0 || periods <= 0) return [];
  const average = divRound(recent.reduce((sum, v) => sum + v, 0n), BigInt(recent.length));
  return Array.from({ length: Math.floor(periods) }, () => average);
}

/** "2026-12" moved by a number of months: shiftMonth("2026-12", -12) = "2025-12". */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

export type MonthValue = { month: string; value: bigint };

export type SeasonalForecast = {
  months: {
    month: string;
    value: bigint;
    /** The same month a year before, when there is one. */
    lastYear: bigint | null;
    /** trend: last year × trend; last_year: last year as it was; average: recent average. */
    basis: "trend" | "last_year" | "average";
  }[];
  /**
   * The last three months compared with the same three months a year earlier, in basis
   * points (10500 = running 5% ahead of last year). Null when there's no year-earlier data.
   */
  trendBps: number | null;
};

/**
 * A forecast that respects the seasons: each month = the same month last year, scaled by
 * how the last three months compare with the same months a year earlier. Without that
 * comparison it uses last year's month as it was; without last year's month, the average
 * of the last three months. Months with nothing recorded (zero) count as no data.
 * `history` is monthly values, oldest first; `targets` are the months to forecast.
 */
export function seasonalForecast(history: readonly MonthValue[], targets: readonly string[]): SeasonalForecast {
  const byMonth = new Map(history.filter((h) => h.value !== 0n).map((h) => [h.month, h.value]));
  const recent = history.filter((h) => h.value !== 0n).slice(-3);
  if (recent.length === 0) return { months: [], trendBps: null };

  const yearAgo = recent.map((r) => byMonth.get(shiftMonth(r.month, -12)));
  const recentSum = recent.reduce((s, r) => s + r.value, 0n);
  const yearAgoSum = yearAgo.reduce<bigint>((s, v) => s + (v ?? 0n), 0n);
  const trendBps = recent.length === 3 && yearAgo.every((v) => v !== undefined) && yearAgoSum > 0n
    ? Number(divRound(recentSum * 10_000n, yearAgoSum))
    : null;
  const average = divRound(recentSum, BigInt(recent.length));

  return {
    trendBps,
    months: targets.map((month) => {
      const lastYear = byMonth.get(shiftMonth(month, -12)) ?? null;
      if (lastYear === null) return { month, value: average, lastYear, basis: "average" as const };
      if (trendBps === null) return { month, value: lastYear, lastYear, basis: "last_year" as const };
      return { month, value: divRound(lastYear * BigInt(trendBps), 10_000n), lastYear, basis: "trend" as const };
    }),
  };
}

// ─── What if ─────────────────────────────────────────────────────────────────

export type WhatIfChanges = {
  /** Change in prices, in basis points (500 = prices up 5%). */
  priceBps?: number;
  /** Change in the number of things sold (−1000 = 10% fewer customers). */
  volumeBps?: number;
  /** Change in the cost of sales per item (e.g. ingredients up 8% = 800). */
  variableCostBps?: number;
  /** Change in fixed costs (rent, salaries…). */
  fixedCostBps?: number;
};

export type WhatIfResult = {
  netSales: bigint;
  variableCosts: bigint;
  fixedCosts: bigint;
  /** Sales − variable costs − fixed costs. */
  profit: bigint;
  /** New profit − profit before the changes. */
  profitChange: bigint;
};

/**
 * Replays a period with changed prices, volumes or costs.
 * - Prices change sales only; each item costs the same to make.
 * - Volume changes sales and the cost of sales (more cones sold = more cones used).
 * - Fees charged as a share of sales (franchise and card fees) follow sales, so they
 *   rise with both prices and volume.
 * - variableCostBps changes the cost of sales (e.g. ingredients up 8%); fixedCostBps
 *   changes fixed costs (rent, salaries…).
 */
export function whatIf(
  base: Pick<CostBreakdown, "netSales" | "costOfSales" | "variableCosts" | "fixedCosts">,
  changes: WhatIfChanges,
): WhatIfResult {
  const before = base.netSales - base.variableCosts - base.fixedCosts;
  const salesFees = base.variableCosts - base.costOfSales;
  const netSales = scaleBy(scaleBy(base.netSales, changes.priceBps ?? 0), changes.volumeBps ?? 0);
  const costOfSales = scaleBy(scaleBy(base.costOfSales, changes.volumeBps ?? 0), changes.variableCostBps ?? 0);
  // Fees stay the same share of sales: fees × new sales ÷ old sales.
  const fees = base.netSales > 0n ? divRound(salesFees * netSales, base.netSales) : salesFees;
  const variableCosts = costOfSales + fees;
  const fixedCosts = scaleBy(base.fixedCosts, changes.fixedCostBps ?? 0);
  const profit = netSales - variableCosts - fixedCosts;
  return { netSales, variableCosts, fixedCosts, profit, profitChange: profit - before };
}
