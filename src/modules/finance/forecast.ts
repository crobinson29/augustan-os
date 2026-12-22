/**
 * Forecasts (Module 7): the next 12 months' profit & loss per account, and a 13-week cash
 * forecast. Pure functions (no database), tested in tests/forecast.test.ts.
 *
 * Amounts are cents in the direction the profit & loss shows them (sales and costs
 * positive, discounts negative), like budgets, so a forecast can be saved as a budget.
 */
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import { feeAccounts } from "./franchise-fees";
import { divRound, isLaborCode, scaleBy, seasonalForecast, shiftMonth } from "./calculators";
import { budgetForPeriod, daysInMonth, type BudgetAmount } from "./budgets";
import { profitAndLoss, type AccountTotal } from "./reports";

export type ForecastMethod = "seasonal" | "share of sales" | "monthly average";

export type ForecastRow = {
  code: string;
  name: string;
  type: AccountType;
  group: AccountGroup;
  method: ForecastMethod;
  /** One amount per target month. */
  months: bigint[];
  /** The same months a year earlier (zero when nothing was recorded). */
  lastYear: bigint[];
  /** Food, labor or other: which assumption applies. */
  kind: "sales" | "food" | "labor" | "other";
};

/** Changes on top of the forecast, in basis points (300 = +3%). */
export type Assumptions = { salesBps: number; foodBps: number; laborBps: number; otherBps: number };
export const NO_CHANGES: Assumptions = { salesBps: 0, foodBps: 0, laborBps: 0, otherBps: 0 };

/** An account's total in the P&L's direction. */
export function plAmount(t: Pick<AccountTotal, "type" | "debit" | "credit">): bigint {
  return t.type === "INCOME" ? t.credit - t.debit : t.debit - t.credit;
}

const salesFeeCodes = new Set<string>([feeAccounts.royalty, feeAccounts.brandFund, "6300"]);

/** Costs that rise and fall with sales: cost of sales, labor, card and franchise fees. */
function movesWithSales(a: { code: string; group: AccountGroup }): boolean {
  return a.group === "COST_OF_SALES" || isLaborCode(a.code) || salesFeeCodes.has(a.code);
}

export type MonthTotals = { month: string; totals: readonly AccountTotal[] };

/**
 * Next months' forecast per account, from monthly history (oldest first, ideally 24 months):
 * - sales (revenue accounts): seasonalForecast: the same month last year × how the last
 *   three months ran against a year earlier (more than a year ahead: two years back × that twice);
 * - discounts and refunds, cost of sales, labor, card and franchise fees: their share of
 *   net sales over the last 12 months × the forecast net sales;
 * - every other cost and other income: the monthly average of the last 12 months (months
 *   with nothing count, so a yearly bill is spread over the year).
 * Accounts with nothing in the last 12 months are left out. Then the assumptions apply.
 */
export function forecastAccounts(history: readonly MonthTotals[], targets: readonly string[], changes: Assumptions = NO_CHANGES): ForecastRow[] {
  const accounts = new Map<string, { code: string; name: string; type: AccountType; group: AccountGroup; byMonth: Map<string, bigint> }>();
  for (const h of history) {
    for (const t of h.totals) {
      if (t.type !== "INCOME" && t.type !== "EXPENSE") continue;
      const a = accounts.get(t.code) ?? { code: t.code, name: t.name, type: t.type, group: t.group, byMonth: new Map<string, bigint>() };
      a.byMonth.set(h.month, (a.byMonth.get(h.month) ?? 0n) + plAmount(t));
      accounts.set(t.code, a);
    }
  }
  const months = history.map((h) => h.month);
  const last12 = months.slice(-12);
  const sumOver = (byMonth: Map<string, bigint>, list: readonly string[]) => list.reduce((s, m) => s + (byMonth.get(m) ?? 0n), 0n);
  const live = [...accounts.values()].filter((a) => last12.some((m) => (a.byMonth.get(m) ?? 0n) !== 0n));

  // Sales first: the other forecasts follow them.
  const revenue = live.filter((a) => a.group === "REVENUE");
  const salesRows = revenue.map((a) => {
    const f = seasonalForecast(months.map((m) => ({ month: m, value: a.byMonth.get(m) ?? 0n })), targets);
    const values = targets.map((t) => {
      const m = f.months.find((x) => x.month === t);
      // More than a year ahead (last year's month isn't in yet): two years back × the trend twice.
      const twoBack = a.byMonth.get(shiftMonth(t, -24));
      const value =
        m?.basis === "average" && twoBack && f.trendBps !== null
          ? divRound(twoBack * BigInt(f.trendBps) * BigInt(f.trendBps), 100_000_000n)
          : (m?.value ?? 0n);
      return scaleBy(value, changes.salesBps);
    });
    return { a, values, method: "seasonal" as const };
  });
  const grossForecast = targets.map((_, i) => salesRows.reduce((s, r) => s + r.values[i], 0n));
  const grossLast12 = revenue.reduce((s, a) => s + sumOver(a.byMonth, last12), 0n);
  const contra = live.filter((a) => a.group === "CONTRA_REVENUE");
  const contraRows = contra.map((a) => ({
    a,
    values: grossForecast.map((g) => (grossLast12 > 0n ? divRound(g * sumOver(a.byMonth, last12), grossLast12) : 0n)),
    method: "share of sales" as const,
  }));
  const netForecast = grossForecast.map((g, i) => g + contraRows.reduce((s, r) => s + r.values[i], 0n));
  const netLast12 = grossLast12 + contra.reduce((s, a) => s + sumOver(a.byMonth, last12), 0n);

  const kindOf = (a: { code: string; group: AccountGroup }): ForecastRow["kind"] =>
    a.group === "COST_OF_SALES" ? "food" : isLaborCode(a.code) ? "labor" : "other";
  const bpsFor = (kind: ForecastRow["kind"]) => (kind === "food" ? changes.foodBps : kind === "labor" ? changes.laborBps : changes.otherBps);
  const otherRows = live
    .filter((a) => a.group !== "REVENUE" && a.group !== "CONTRA_REVENUE")
    .map((a) => {
      const kind = kindOf(a);
      if (a.type === "EXPENSE" && movesWithSales(a)) {
        const share = sumOver(a.byMonth, last12);
        return {
          a,
          kind,
          method: "share of sales" as const,
          values: netForecast.map((n) => scaleBy(netLast12 > 0n ? divRound(n * share, netLast12) : 0n, bpsFor(kind))),
        };
      }
      const average = last12.length ? divRound(sumOver(a.byMonth, last12), BigInt(last12.length)) : 0n;
      return { a, kind, method: "monthly average" as const, values: targets.map(() => (a.type === "EXPENSE" ? scaleBy(average, bpsFor(kind)) : average)) };
    });

  const row = (a: { code: string; name: string; type: AccountType; group: AccountGroup; byMonth: Map<string, bigint> }, values: bigint[], method: ForecastMethod, kind: ForecastRow["kind"]): ForecastRow => ({
    code: a.code,
    name: a.name,
    type: a.type,
    group: a.group,
    method,
    kind,
    months: values,
    lastYear: targets.map((t) => a.byMonth.get(shiftMonth(t, -12)) ?? 0n),
  });
  return [
    ...salesRows.map((r) => row(r.a, r.values, r.method, "sales")),
    ...contraRows.map((r) => row(r.a, r.values, r.method, "sales")),
    ...otherRows.map((r) => row(r.a, r.values, r.method, r.kind)),
  ].sort((x, y) => x.code.localeCompare(y.code));
}

/** The forecast as budget amounts (one per account per month), for budgetForPeriod or saving. */
export function forecastAmounts(rows: readonly ForecastRow[], targets: readonly string[]): BudgetAmount[] {
  return rows.flatMap((r) => targets.map((month, i) => ({ code: r.code, name: r.name, type: r.type, group: r.group, month, amount: r.months[i] })));
}

export type ForecastSummary = { month: string; netSales: bigint; costOfSales: bigint; labor: bigint; otherCosts: bigint; netProfit: bigint; lastYearNetSales: bigint; lastYearNetProfit: bigint };

/** Net sales, food, labor, other costs and net profit per month, this forecast and last year. */
export function forecastSummary(rows: readonly ForecastRow[], targets: readonly string[]): ForecastSummary[] {
  return targets.map((month, i) => {
    const pick = (values: (r: ForecastRow) => bigint) =>
      rows.map((r) => ({ code: r.code, name: r.name, type: r.type, group: r.group, month, amount: values(r) }));
    const last = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
    const now = profitAndLoss(budgetForPeriod(pick((r) => r.months[i]), `${month}-01`, last));
    const before = profitAndLoss(budgetForPeriod(pick((r) => r.lastYear[i]), `${month}-01`, last));
    const labor = rows.filter((r) => r.kind === "labor").reduce((s, r) => s + r.months[i], 0n);
    const costOfSales = now.costOfSales.total;
    return {
      month,
      netSales: now.netSales.total,
      costOfSales,
      labor,
      otherCosts: now.netSales.total - costOfSales - labor - now.netProfit.total,
      netProfit: now.netProfit.total,
      lastYearNetSales: before.netSales.total,
      lastYearNetProfit: before.netProfit.total,
    };
  });
}

/** The months to forecast: this month (not finished yet) and the ones after it. 2026-12-20 → 2026-12 … 2027-11. */
export function forecastMonths(today: string, count = 12): string[] {
  const first = today.slice(0, 7);
  return Array.from({ length: count }, (_, i) => shiftMonth(first, i));
}

/** Reads "+3", "-2.5%", "" (none) → basis points. */
export function readChange(text: string, label: string): { bps: number } | { error: string } {
  const raw = text.trim().replace(/%$/, "").trim();
  if (raw === "") return { bps: 0 };
  if (!/^[+-]?\d{1,3}(\.\d{1,2})?$/.test(raw)) return { error: `${label}: type a percent like 3 or -2.5.` };
  const bps = Math.round(Number(raw) * 100);
  if (bps <= -10000 || bps > 50000) return { error: `${label}: that change is too big. Check it.` };
  return { bps };
}

// ─── Cash forecast ───────────────────────────────────────────────────────────

/** Costs that don't use cash (the account's own name says so): left out of the cash forecast. */
export function isNonCash(name: string): boolean {
  return /depreciation|amorti[sz]ation/i.test(name);
}

export type CashWeek = {
  from: string;
  to: string;
  /** Forecast net sales for the week (taken in about when earned). */
  sales: bigint;
  /** Forecast costs paid as they happen (not counting non-cash costs). */
  costs: bigint;
  /** Open bills due this week (overdue ones in the first week). */
  bills: bigint;
  /** Open invoices customers should pay this week (overdue ones in the first week). */
  invoices: bigint;
  /** Loan principal due this week (interest is already in costs). */
  loans: bigint;
  net: bigint;
  closing: bigint;
};

export type DueItem = { due: string; amount: bigint };

const addDay = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/**
 * Cash for the next weeks: today's cash, plus each week's share (by days) of the forecast
 * month's net sales less its cash costs, less open bills by due date, plus open invoices
 * by due date. Months without a forecast count as nothing. Costs already in an open bill
 * are not counted twice: bills are last month's costs, the forecast is this month's.
 */
export function cashForecast(input: {
  today: string;
  openingCash: bigint;
  weeks?: number;
  /** Per month: forecast net sales and cash costs (all costs less non-cash ones, less other income). */
  months: readonly { month: string; netSales: bigint; cashCosts: bigint }[];
  bills: readonly DueItem[];
  invoices: readonly DueItem[];
  /** Principal of scheduled loan payments not yet in the books, from tomorrow on (interest is already in the costs). */
  loans?: readonly DueItem[];
}): CashWeek[] {
  const weeks = input.weeks ?? 13;
  const byMonth = new Map(input.months.map((m) => [m.month, m]));
  const share = (amount: bigint, month: string, days: number) => divRound(amount * BigInt(days), BigInt(daysInMonth(month)));
  const out: CashWeek[] = [];
  let cash = input.openingCash;
  for (let w = 0; w < weeks; w++) {
    const from = addDay(input.today, w * 7 + 1);
    const to = addDay(from, 6);
    let sales = 0n;
    let costs = 0n;
    // Day by day, so a week across two months takes from both.
    for (let d = 0; d < 7; d++) {
      const day = addDay(from, d);
      const m = byMonth.get(day.slice(0, 7));
      if (!m) continue;
      sales += share(m.netSales, m.month, 1);
      costs += share(m.cashCosts, m.month, 1);
    }
    const due = (items: readonly DueItem[]) =>
      items.filter((i) => (w === 0 ? i.due <= to : i.due >= from && i.due <= to)).reduce((s, i) => s + i.amount, 0n);
    const bills = due(input.bills);
    const invoices = due(input.invoices);
    const loans = (input.loans ?? []).filter((i) => i.due >= from && i.due <= to).reduce((s, i) => s + i.amount, 0n);
    const net = sales - costs - bills + invoices - loans;
    cash += net;
    out.push({ from, to, sales, costs, bills, invoices, loans, net, closing: cash });
  }
  return out;
}

/** The lowest closing cash and its week, and the first week below zero (if any). */
export function cashLow(weeks: readonly CashWeek[]): { lowest: CashWeek | null; firstBelowZero: CashWeek | null } {
  let lowest: CashWeek | null = null;
  for (const w of weeks) if (!lowest || w.closing < lowest.closing) lowest = w;
  return { lowest, firstBelowZero: weeks.find((w) => w.closing < 0n) ?? null };
}

/** Per forecast month: net sales and the costs that use cash (non-cash costs and other income left out). */
export function cashMonths(rows: readonly ForecastRow[], targets: readonly string[]): { month: string; netSales: bigint; cashCosts: bigint }[] {
  return targets.map((month, i) => {
    let netSales = 0n;
    let cashCosts = 0n;
    for (const r of rows) {
      if (r.group === "REVENUE" || r.group === "CONTRA_REVENUE") netSales += r.months[i];
      else if (r.type === "EXPENSE" && !isNonCash(r.name)) cashCosts += r.months[i];
      else if (r.type === "INCOME") cashCosts -= r.months[i];
    }
    return { month, netSales, cashCosts };
  });
}

/** Years a forecast may be saved as the budget of: next year, and this year while it's still January. */
export function budgetYears(today: string): number[] {
  const year = Number(today.slice(0, 4));
  return today.slice(5, 7) === "01" ? [year, year + 1] : [year + 1];
}

// ─── Saved scenarios ─────────────────────────────────────────────────────────

/** A scenario's name: 1 to 60 characters, spaces tidied. */
export function readScenarioName(text: string): { name: string } | { error: string } {
  const name = text.replace(/\s+/g, " ").trim();
  if (!name) return { error: "Give the scenario a name." };
  if (name.length > 60) return { error: "Keep the name under 60 characters." };
  return { name };
}

/** A change in basis points as the percent typed in the What if boxes: 300 → "3", -250 → "-2.5", 0 → "". */
export function changeText(bps: number): string {
  if (bps === 0) return "";
  const sign = bps < 0 ? "-" : "";
  const abs = Math.abs(bps);
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  return `${sign}${whole}${cents ? `.${String(cents).padStart(2, "0").replace(/0$/, "")}` : ""}`;
}

/** "Sales +3%, labor -2.5%" (or "No changes"). */
export function describeScenario(a: Assumptions): string {
  const parts = ([["Sales", a.salesBps], ["food cost", a.foodBps], ["labor", a.laborBps], ["other costs", a.otherBps]] as const)
    .filter(([, v]) => v !== 0)
    .map(([label, v]) => `${label} ${v > 0 ? "+" : ""}${changeText(v)}%`);
  if (!parts.length) return "No changes";
  const text = parts.join(", ");
  return text[0].toUpperCase() + text.slice(1);
}
