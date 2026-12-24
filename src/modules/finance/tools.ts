/**
 * The financial tools: one list of named calculations that the calculators page, the
 * chat command center and later the AI assistant all use, so they always agree.
 *
 * Every tool:
 * - says what it does, which inputs it takes and example questions it answers;
 * - reads only the signed-in user's organization (runTool checks access first);
 * - returns an answer in plain English, the key figures, how it was worked out, and
 *   links to the reports and transactions behind it, so nothing is a black box.
 *
 * The math lives in ./calculators.ts and the input reading in ./tool-inputs.ts; this
 * file loads the numbers from the database and puts the pieces together.
 */
import "server-only";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { requireMember, type MemberContext } from "@/lib/session";
import { ledgerHref } from "@/app/(app)/reports/report-parts";
import {
  breakEvenSales,
  cashRunway,
  costBreakdown,
  formatBps,
  isLaborCode,
  priorYearPeriod,
  ratioBps,
  seasonalForecast,
  shiftMonth,
  shopRatios,
  whatIf,
  type CostBreakdown,
} from "./calculators";
import { budgetAmountsFor } from "./budget-data";
import {
  biggestMisses,
  budgetAnswer,
  budgetForPeriod,
  budgetVsActual,
  completedPeriod,
  describeMiss,
  keyCosts,
  monthsInPeriod,
  signedBps,
  type Variance,
} from "./budgets";
import { attentionAnswer, feeFindings, monthFindings, MONTH_GAP_BPS, SHOP_GAP_BPS, shopFindings, sortFindings, type Finding } from "./attention";
import { checkFees } from "./fee-check";
import { feeAccounts, formatRate, monthRange } from "./franchise-fees";
import { accountTotals, booksStartDate, cashOnDate, loadScope, monthlyAccountTotals, monthlyTotals, type ReportScope } from "./report-data";
import { profitAndLoss as buildProfitAndLoss, type AccountTotal } from "./reports";
import {
  COST_LINE_FASTER_BPS,
  COST_LINE_GROWTH_BPS,
  COST_LINE_MIN_CENTS,
  findTrends,
  MOMENTUM_GAP_BPS,
  RATIO_TREND_BPS,
  SALES_DROP_BPS,
  SHOP_SALES_GAP_BPS,
  trendsAnswer,
  type CostLine,
  type Trend,
  type TrendGroup,
} from "./trends";
import { compareShops, type CompareRowKey } from "./shop-compare";
import { billFindings, billsDue, cashFindings, documentFindings, salesTaxFindings } from "./business-findings";
import { loadSalesTaxReturns } from "./sales-tax-data";
import { NO_CHANGES } from "./forecast";
import { loadCashForecast } from "./forecast-data";
import { openBills } from "@/modules/operations/bill-pay-data";
import { businessTools } from "./tools-business";
import { payrollTools } from "./tools-payroll";
import { isInputError, parsePercentChange, parsePeriod, parseShop, parseShops, type Period, type ShopOption } from "./tool-inputs";
import { applyCoverage, type PeriodCoverage } from "./data-sources";
import { loadCompleteness } from "./completeness-data";
import { notClosingEntry } from "./year-end";

// ─── Shapes ─────────────────────────────────────────────────────────────────

export type ToolFigure = {
  label: string;
  value: string;
  href?: string;
  tone?: "good" | "bad" | "warn";
  /** A sentence under the figure with the numbers behind it (trends use it). */
  detail?: string;
};
export type ToolLink = { label: string; href: string };

export type ToolResult = {
  title: string;
  /** One or two sentences that answer the question. */
  answer: string;
  figures: ToolFigure[];
  /** How the numbers were worked out, in plain words. */
  method: string;
  /** Where to see the numbers behind the answer. */
  sources: ToolLink[];
  /** Things to keep in mind (e.g. a forecast that ignores seasons). */
  notes?: string[];
  /** A side-by-side table, e.g. one column per shop when comparing shops. */
  table?: ToolTable;
  /**
   * Whether the data behind the answer was all there. "incomplete": something is missing (listed in
   * dataUsed); "unavailable": nothing to answer from. Missing data is never shown as zero. Absent = complete.
   */
  status?: "complete" | "incomplete" | "unavailable";
  /** Each source the answer used: what, which dates or shops, and whether it was all there. */
  dataUsed?: DataSource[];
  /** What to do next when something is missing. */
  nextStep?: string;
  /** A specific question for the person, only when the answer can't go on without it. */
  question?: string;
};

export type DataSource = { name: string; detail: string; status: "ok" | "partial" | "missing" | "error" };

export type ToolTable = {
  columns: string[];
  rows: { label: string; cells: { value: string; href?: string; tone?: "good" | "bad" }[] }[];
};

export type ToolParamName = "period" | "shop" | "shops" | "price" | "volume" | "cost" | "fixed";
export type ToolParam = { name: ToolParamName; label: string; placeholder: string };
export type ToolInfo = { name: ToolName; title: string; description: string; examples: string[]; params: ToolParam[] };
export type ToolInput = Partial<Record<ToolParamName, string>> & { entity?: string };

export type Context = { scope: ReportScope; today: Date; organizationId: string; role: MemberContext["role"] };
export type Tool = ToolInfo & { run(ctx: Context, input: ToolInput): Promise<ToolResult | { error: string }> };

const param = {
  period: { name: "period", label: "Period", placeholder: "last month, July 2026, Q3, last 3 months…" },
  shop: { name: "shop", label: "Shop", placeholder: "all shops, or e.g. Lakeside / S4" },
  shops: { name: "shops", label: "Shops to compare", placeholder: "all shops, or e.g. Lakeside, Mall" },
  price: { name: "price", label: "Price change", placeholder: "e.g. +5%" },
  volume: { name: "volume", label: "Customers / volume change", placeholder: "e.g. -10%" },
  cost: { name: "cost", label: "Food & packaging cost change", placeholder: "e.g. +8%" },
  fixed: { name: "fixed", label: "Fixed cost change", placeholder: "e.g. +3% (rent, salaries…)" },
} satisfies Record<ToolParamName, ToolParam>;

// ─── Shared steps ───────────────────────────────────────────────────────────

const lastMonth = (today: Date): Period => parsePeriod("last month", today) as Period;

function readPeriod(input: ToolInput, today: Date): Period | { error: string } {
  return parsePeriod(input.period ?? "", today) ?? lastMonth(today);
}

function readShop(input: ToolInput, scope: ReportScope): ShopOption | null | { error: string } {
  if (!input.shop?.trim()) return null;
  if (!scope.locations) return { error: "Choose one company first: shops can only be picked within one company." };
  return parseShop(input.shop, scope.locations);
}

/** A period's income and expense totals, for one shop or all of them (one column per shop). */
async function periodTotals(scope: ReportScope, period: Period, shop: ShopOption | null) {
  const totals = await accountTotals({ scope, from: period.from, to: period.to, columns: "location", incomeAndExpenseOnly: true });
  return shop ? totals.filter((t) => t.column === shop.id) : totals;
}

const money$ = (scope: ReportScope) => (n: bigint) => formatMoney(money(n, scope.currency));
const pct = (bps: number | null) => (bps === null ? "–" : formatBps(bps));
const where = (shop: ShopOption | null) => (shop ? shop.name : "All shops");
const plLink = (scope: ReportScope, p: Period): ToolLink => ({
  label: `Profit & loss, ${p.label}`,
  href: `/reports?entity=${scope.key}&from=${p.from}&to=${p.to}`,
});
const shopNote = (shop: ShopOption | null) =>
  shop
    ? `Only costs recorded against ${shop.name} are included; whole-company costs such as insurance, software and loan interest are not.`
    : undefined;
const noSales = (shop: ShopOption | null, p: Period) => `${where(shop)} had no sales recorded in ${p.label}.`;

// ─── The tools ──────────────────────────────────────────────────────────────

const profitAndLoss: Tool = {
  name: "profit_and_loss",
  title: "Profit & loss",
  description: "Sales, costs, net profit and margin for a period, for all shops or one.",
  examples: ["profit last month", "how did Lakeside do in July", "sales and profit this year"],
  params: [param.period, param.shop],
  async run({ scope, today }, input) {
    const period = readPeriod(input, today);
    if (isInputError(period)) return period;
    const shop = readShop(input, scope);
    if (isInputError(shop)) return shop;
    const fmt = money$(scope);
    const totals = await periodTotals(scope, period, shop);
    const c = costBreakdown(totals);
    const costs = c.variableCosts + c.fixedCosts;
    const marginBps = ratioBps(c.netProfit, c.netSales);
    const figures: ToolFigure[] = [
      { label: "Net sales", value: fmt(c.netSales) },
      { label: "Costs", value: fmt(costs) },
      { label: "Net profit", value: fmt(c.netProfit), tone: c.netProfit < 0n ? "bad" : "good" },
      { label: "Margin", value: pct(marginBps) },
    ];
    // Without a shop: each shop's profit too, best first.
    // Without a shop: each shop's profit too, best first, and which shops lost money.
    let byShop = "";
    if (!shop && scope.locations && scope.locations.length > 1) {
      const rows = scope.locations
        .map((l) => ({ l, c: costBreakdown(totals.filter((t) => t.column === l.id)) }))
        .filter((x) => x.c.netSales !== 0n || x.c.netProfit !== 0n)
        .sort((a, b) => Number(b.c.netProfit - a.c.netProfit));
      for (const { l, c: sc } of rows) {
        figures.push({ label: `${l.name} profit`, value: `${fmt(sc.netProfit)} (${pct(ratioBps(sc.netProfit, sc.netSales))})`, tone: sc.netProfit < 0n ? "bad" : undefined });
      }
      const losing = rows.filter((x) => x.c.netProfit < 0n);
      if (rows.length > 0) {
        byShop =
          ` Best: ${rows[0].l.name} (${fmt(rows[0].c.netProfit)}).` +
          (losing.length === 0
            ? " Every shop made a profit before whole-company costs."
            : ` Losing money: ${losing.map((x) => `${x.l.name} (${fmt(x.c.netProfit)})`).join(", ")}.`);
      }
    }
    const made = c.netProfit >= 0n ? `made a net profit of ${fmt(c.netProfit)}` : `lost ${fmt(-c.netProfit)}`;
    return {
      title: `Profit & loss: ${where(shop)}, ${period.label}`,
      answer:
        c.netSales === 0n && costs === 0n
          ? `Nothing was recorded for ${where(shop)} in ${period.label}.`
          : `${where(shop)} ${made} on ${fmt(c.netSales)} of sales in ${period.label}${marginBps === null ? "" : ` (a ${formatBps(marginBps)} margin)`}.${byShop}`,
      figures,
      method: "Net sales minus all costs (food, labor, rent, fees and everything else) recorded in the period. Margin is net profit as a share of net sales.",
      sources: [plLink(scope, period)],
      notes: [shopNote(shop)].filter((n): n is string => Boolean(n)),
    };
  },
};

const costRatios: Tool = {
  name: "cost_ratios",
  title: "Cost ratios",
  description: "Food cost, labor, prime cost and franchise fees as a share of sales, with the shop that stands out.",
  examples: ["food cost % last month", "labor at Lakeside in July", "prime cost this year"],
  params: [param.period, param.shop],
  async run({ scope, today }, input) {
    const period = readPeriod(input, today);
    if (isInputError(period)) return period;
    const shop = readShop(input, scope);
    if (isInputError(shop)) return shop;
    const totals = await periodTotals(scope, period, shop);
    const r = shopRatios(costBreakdown(totals));
    if (r.foodCostBps === null) return { title: `Cost ratios: ${where(shop)}, ${period.label}`, answer: noSales(shop, period), figures: [], method: "", sources: [plLink(scope, period)] };

    const figures: ToolFigure[] = [
      { label: "Food cost", value: pct(r.foodCostBps), href: ledgerHref({ scope: scope.key, code: "5000", from: period.from, to: period.to, location: shop?.id }) },
      { label: "Labor", value: pct(r.laborBps), href: ledgerHref({ scope: scope.key, code: "6000", from: period.from, to: period.to, location: shop?.id }) },
      { label: "Prime cost (food + labor)", value: pct(r.primeCostBps) },
      { label: "Franchise fees", value: pct(r.franchiseFeesBps), href: ledgerHref({ scope: scope.key, code: "6100", from: period.from, to: period.to, location: shop?.id }) },
    ];
    // Without a shop: point at the shop with the highest prime cost.
    let standout = "";
    if (!shop && scope.locations && scope.locations.length > 1) {
      const perShop = scope.locations
        .map((l) => ({ l, r: shopRatios(costBreakdown(totals.filter((t) => t.column === l.id))) }))
        .filter((x) => x.r.primeCostBps !== null);
      for (const x of perShop) figures.push({ label: `${x.l.name}: food / labor`, value: `${pct(x.r.foodCostBps)} / ${pct(x.r.laborBps)}` });
      const worst = [...perShop].sort((a, b) => b.r.laborBps! - a.r.laborBps!)[0];
      const best = [...perShop].sort((a, b) => a.r.laborBps! - b.r.laborBps!)[0];
      if (worst && best && worst.r.laborBps! - best.r.laborBps! >= 100) {
        standout = ` Labor is highest at ${worst.l.name} (${pct(worst.r.laborBps)}, against ${pct(best.r.laborBps)} at ${best.l.name}).`;
      }
    }
    return {
      title: `Cost ratios: ${where(shop)}, ${period.label}`,
      answer: `In ${period.label}, ${where(shop).toLowerCase() === "all shops" ? "the shops" : where(shop)} spent ${pct(r.foodCostBps)} of sales on food and packaging and ${pct(r.laborBps)} on labor, a prime cost of ${pct(r.primeCostBps)}.${standout}`,
      figures,
      method: "Each cost divided by net sales for the same period. Food = the cost of sales accounts (food, packaging, drinks). Labor = accounts 6000–6099 (wages, payroll taxes, benefits). Franchise fees = royalty + brand fund.",
      sources: [plLink(scope, period)],
      notes: [shopNote(shop)].filter((n): n is string => Boolean(n)),
    };
  },
};

const breakEven: Tool = {
  name: "break_even",
  title: "Break-even sales",
  description: "How much a shop (or the business) must sell to cover all its costs, compared with what it sold.",
  examples: ["break-even for the Mall last month", "what sales do we need to break even in January"],
  params: [param.period, param.shop],
  async run({ scope, today }, input) {
    const period = readPeriod(input, today);
    if (isInputError(period)) return period;
    const shop = readShop(input, scope);
    if (isInputError(shop)) return shop;
    const fmt = money$(scope);
    const c = costBreakdown(await periodTotals(scope, period, shop));
    const target = breakEvenSales(c);
    const title = `Break-even: ${where(shop)}, ${period.label}`;
    if (target === null) {
      return {
        title,
        answer: c.netSales <= 0n ? noSales(shop, period) : `Costs that rise with sales take up all of the sales, so no amount of selling would break even. Check prices and food costs.`,
        figures: [{ label: "Net sales", value: fmt(c.netSales) }, { label: "Variable costs", value: fmt(c.variableCosts) }],
        method: "",
        sources: [plLink(scope, period)],
      };
    }
    const gap = c.netSales - target;
    return {
      title,
      answer:
        gap >= 0n
          ? `${where(shop)} needed ${fmt(target)} of sales to cover its costs in ${period.label}, and sold ${fmt(c.netSales)}: ${fmt(gap)} above break-even.`
          : `${where(shop)} needed ${fmt(target)} of sales to cover its costs in ${period.label}, but sold ${fmt(c.netSales)}: ${fmt(-gap)} short.`,
      figures: [
        { label: "Break-even sales", value: fmt(target) },
        { label: "Actual net sales", value: fmt(c.netSales) },
        { label: gap >= 0n ? "Above break-even" : "Short of break-even", value: fmt(gap >= 0n ? gap : -gap), tone: gap >= 0n ? "good" : "bad" },
        { label: "Fixed costs", value: fmt(c.fixedCosts) },
        { label: "Variable costs as share of sales", value: pct(ratioBps(c.variableCosts, c.netSales)) },
      ],
      method:
        "Variable costs rise and fall with sales (food, packaging, card fees, franchise fees); the rest are fixed (rent, wages, insurance…). Each dollar of sales keeps (1 − variable share) to pay fixed costs, so break-even = fixed costs ÷ (1 − variable share). Wages are treated as fixed here, which is cautious: in practice hours are cut when it's quiet.",
      sources: [plLink(scope, period)],
      notes: [shopNote(shop)].filter((n): n is string => Boolean(n)),
    };
  },
};

const whatIfTool: Tool = {
  name: "what_if",
  title: "What if…",
  description: "Replays a period with different prices, customer numbers or costs, and shows the effect on profit.",
  examples: ["what if prices go up 5%", "what if we had 10% fewer customers in July", "what if food costs rise 8% at Lakeside"],
  params: [param.period, param.shop, param.price, param.volume, param.cost, param.fixed],
  async run({ scope, today }, input) {
    const period = readPeriod(input, today);
    if (isInputError(period)) return period;
    const shop = readShop(input, scope);
    if (isInputError(shop)) return shop;
    const changes = {
      priceBps: parsePercentChange(input.price ?? ""),
      volumeBps: parsePercentChange(input.volume ?? ""),
      variableCostBps: parsePercentChange(input.cost ?? ""),
      fixedCostBps: parsePercentChange(input.fixed ?? ""),
    };
    for (const v of Object.values(changes)) if (isInputError(v)) return v;
    const ch = changes as Record<keyof typeof changes, number>;
    const fmt = money$(scope);
    const c: CostBreakdown = costBreakdown(await periodTotals(scope, period, shop));
    if (c.netSales <= 0n) return { title: "What if…", answer: noSales(shop, period), figures: [], method: "", sources: [plLink(scope, period)] };

    const r = whatIf(c, ch);
    const before = c.netSales - c.variableCosts - c.fixedCosts;
    const sign = (bps: number) => `${bps > 0 ? "+" : ""}${formatBps(bps)}`;
    const described = [
      ch.priceBps && `prices ${sign(ch.priceBps)}`,
      ch.volumeBps && `customers ${sign(ch.volumeBps)}`,
      ch.variableCostBps && `food & packaging costs ${sign(ch.variableCostBps)}`,
      ch.fixedCostBps && `fixed costs ${sign(ch.fixedCostBps)}`,
    ].filter(Boolean);
    if (described.length === 0) {
      return { title: "What if…", answer: "Tell me what to change: prices, customers, food costs or fixed costs (for example, prices +5%).", figures: [], method: "", sources: [] };
    }
    return {
      title: `What if: ${described.join(", ")} (${where(shop)}, ${period.label})`,
      answer: `With ${described.join(", ")}, ${where(shop)}'s profit for ${period.label} would have been ${fmt(r.profit)} instead of ${fmt(before)}: ${r.profitChange >= 0n ? `${fmt(r.profitChange)} more` : `${fmt(-r.profitChange)} less`}.`,
      figures: [
        { label: "Net sales", value: `${fmt(r.netSales)} (was ${fmt(c.netSales)})` },
        { label: "Variable costs", value: `${fmt(r.variableCosts)} (was ${fmt(c.variableCosts)})` },
        { label: "Fixed costs", value: `${fmt(r.fixedCosts)} (was ${fmt(c.fixedCosts)})` },
        { label: "Profit", value: `${fmt(r.profit)} (was ${fmt(before)})`, tone: r.profitChange >= 0n ? "good" : "bad" },
        { label: "Change in profit", value: `${r.profitChange >= 0n ? "+" : "−"}${fmt(r.profitChange >= 0n ? r.profitChange : -r.profitChange)}`, tone: r.profitChange >= 0n ? "good" : "bad" },
      ],
      method:
        "Starts from what was actually recorded. Price changes affect sales only. Customer changes affect sales and food & packaging. Card and franchise fees stay the same share of sales. Fixed cost changes affect everything else.",
      sources: [plLink(scope, period)],
      notes: ["A simple model: in reality, raising prices can also change how many customers come in. Combine a price and a customer change to test that."],
    };
  },
};

const runway: Tool = {
  name: "cash_runway",
  title: "Cash runway",
  description: "Cash in the bank and registers today, and how long it lasts if the last three months repeat.",
  examples: ["how long will our cash last", "cash runway"],
  params: [],
  async run({ scope, today }) {
    const fmt = money$(scope);
    const todayText = today.toISOString().slice(0, 10);
    // Cash at the end of each of the last four whole months gives three months of change.
    const monthEnds = [4, 3, 2, 1].map((back) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back + 1, 0)).toISOString().slice(0, 10));
    const [cash, ...ends] = await Promise.all([cashOnDate(scope, todayText), ...monthEnds.map((d) => cashOnDate(scope, d))]);
    const changes = ends.slice(1).map((e, i) => e - ends[i]);
    const r = cashRunway(cash, changes);
    const label = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
    return {
      title: "Cash runway",
      answer:
        r.months === null
          ? `You have ${fmt(cash)} in cash, and cash grew on average over the last three months, so it isn't running down.`
          : `You have ${fmt(cash)} in cash. Over the last three months cash went down by ${fmt(r.burnPerMonth)} a month on average; at that pace it lasts about ${r.months} months.`,
      figures: [
        { label: "Cash today", value: fmt(cash) },
        ...changes.map((c, i) => ({ label: `Change in ${label(monthEnds[i + 1])}`, value: `${c >= 0n ? "+" : "−"}${fmt(c >= 0n ? c : -c)}`, tone: c >= 0n ? ("good" as const) : ("bad" as const) })),
        { label: "Months of cash at that pace", value: r.months === null ? "Not running down" : String(r.months) },
      ],
      method: "Cash = registers, safe and bank accounts (1000–1099). The runway divides today's cash by the average monthly drop over the last three whole months.",
      sources: [{ label: "Cash flow report", href: `/reports/cash-flow?entity=${scope.key}` }],
      notes: ["Seasonal businesses: a quiet winter burns cash faster than the average suggests, and summer refills it."],
    };
  },
};

const forecast: Tool = {
  name: "sales_forecast",
  title: "Sales forecast",
  description: "Forecasts the next three months' sales from the same months last year, adjusted for how this year is going.",
  examples: ["forecast sales", "what will sales be next month"],
  params: [],
  async run({ scope, today }) {
    const fmt = money$(scope);
    // The last whole month and the 14 before it: enough to compare the last three months
    // with the same months a year earlier.
    const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0)).toISOString().slice(0, 10);
    const history = (await monthlyTotals(scope, end, 15)).map((m) => ({ month: m.month, value: m.netSales }));
    const next = [0, 1, 2].map((k) => shiftMonth(end.slice(0, 7), k + 1));
    const f = seasonalForecast(history, next);
    if (f.months.length === 0) return { title: "Sales forecast", answer: "There are no sales recorded yet to forecast from.", figures: [], method: "", sources: [] };

    const label = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    const plFor = (m: string) => ({ label: `Profit & loss, ${label(m)}`, href: `/reports?entity=${scope.key}&from=${m}-01&to=${monthRange(m)!.lastDay.toISOString().slice(0, 10)}` });
    const trend = f.trendBps === null ? null : f.trendBps - 10_000;
    const basisText = { trend: "last year, adjusted", last_year: "same as last year", average: "recent average" } as const;
    const first = f.months[0];
    const answer =
      first.basis === "average"
        ? `There's no ${label(first.month).split(" ")[0]} from last year to go by, so this uses the average of the last three months: about ${fmt(first.value)} a month.`
        : `${label(first.month)} should bring in about ${fmt(first.value)}` +
          (trend === null
            ? `, the same as last year (there isn't a year-earlier period yet to tell whether sales are up or down).`
            : `: last year's ${fmt(first.lastYear!)}, ${trend >= 0 ? "up" : "down"} ${formatBps(Math.abs(trend))} because the last three months ran ${trend >= 0 ? "ahead of" : "behind"} the same months a year earlier.`);
    const notes: string[] = [];
    if (f.months.some((m) => m.basis === "average")) notes.push("Where last year's month is missing, the average of the last three months is used; for a seasonal business that can be far off.");
    if (trend === null && f.months.some((m) => m.basis !== "average")) notes.push("Once there are 15 months of history, the forecast will also adjust for whether this year is running ahead of or behind last year.");

    return {
      title: "Sales forecast, next three months",
      answer,
      figures: [
        ...f.months.map((m) => ({ label: label(m.month), value: `${fmt(m.value)} (${basisText[m.basis]})` })),
        ...(trend === null ? [] : [{ label: "Last 3 months vs a year earlier", value: `${trend >= 0 ? "+" : ""}${formatBps(trend)}`, tone: trend >= 0 ? ("good" as const) : ("bad" as const) }]),
      ],
      method:
        "Each coming month = the same month last year × (the last three months' sales ÷ the same three months a year earlier). Without that comparison, last year's month is used as it was; without last year's month, the average of the last three months.",
      sources: f.months.filter((m) => m.lastYear !== null).map((m) => plFor(shiftMonth(m.month, -12))),
      notes,
    };
  },
};

const franchiseFees: Tool = {
  name: "franchise_fees",
  title: "Franchise fee check",
  description: "Checks each shop's recorded royalty and brand fund against the agreed % of its sales for a month.",
  examples: ["check franchise fees for July", "did we pay all royalties last month"],
  params: [param.period],
  async run({ scope, today }, input) {
    const period = readPeriod(input, today);
    if (isInputError(period)) return period;
    if (scope.entityIds.length !== 1) return { error: "Choose one company first: franchise fees are checked per company." };
    // The fee check works on whole months: use the month the period ends in.
    const month = period.to.slice(0, 7);
    const range = monthRange(month)!;
    const entity = await db.entity.findUnique({ where: { id: scope.entityIds[0] }, select: { royaltyRateBps: true, brandFundRateBps: true, organization: { select: { franchiseFeesEnabled: true } } } });
    // Turned off (Settings → Connections): no franchise fee checks at all.
    const feesOn = entity?.organization.franchiseFeesEnabled ?? false;
    const royalty = feesOn ? (entity?.royaltyRateBps ?? 0) : 0;
    const fund = feesOn ? (entity?.brandFundRateBps ?? 0) : 0;
    const label = range.start.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    const source = { label: `Franchise fees, ${label}`, href: `/franchise-fees?entity=${scope.key}&month=${month}` };
    if (!feesOn) return { title: "Franchise fee check", answer: "Franchise fees are turned off for this organization. An admin can turn them on in Settings → Connections.", figures: [], method: "", sources: [{ label: "Settings → Connections", href: "/settings/connections" }] };
    if (!royalty && !fund) return { title: "Franchise fee check", answer: "No franchise fee rates are set for this company. Set them on the Franchise fees page.", figures: [], method: "", sources: [source] };

    const fmt = money$(scope);
    const rows = await checkFees(db, { entityId: scope.entityIds[0], start: range.start, end: range.end, royaltyBps: royalty, brandFundBps: fund });
    const problems: string[] = [];
    const figures: ToolFigure[] = rows.map((r) => {
      const short = r.royaltyExpected - r.royaltyRecorded + (r.brandFundExpected - r.brandFundRecorded);
      if (r.royaltyExpected > r.royaltyRecorded) problems.push(`${r.locationName} is ${fmt(r.royaltyExpected - r.royaltyRecorded)} short on the royalty`);
      if (r.brandFundExpected > r.brandFundRecorded) problems.push(`${r.locationName} is ${fmt(r.brandFundExpected - r.brandFundRecorded)} short on the brand fund`);
      return {
        label: r.locationName,
        value: short === 0n ? `All recorded (${fmt(r.royaltyRecorded + r.brandFundRecorded)})` : short > 0n ? `${fmt(short)} short` : `${fmt(-short)} more than expected`,
        tone: short === 0n ? "good" : "bad",
      };
    });
    return {
      title: `Franchise fee check, ${label}`,
      answer: problems.length === 0 ? `All franchise fees for ${label} are recorded in full.` : `For ${label}: ${problems.join("; ")}.`,
      figures,
      method: `Expected = net sales × ${formatRate(royalty)} royalty and ${formatRate(fund)} brand fund, rounded to the cent, per shop. Recorded = what is in the royalty (6100) and brand fund (6110) accounts for that shop and month.`,
      sources: [source],
      notes: period.from.slice(0, 7) !== month ? [`Franchise fees are checked by month, so this shows ${label} (the month your period ends in).`] : undefined,
    };
  },
};

const attentionTool: Tool = {
  name: "needs_attention",
  title: "Needs attention",
  description:
    "Looks for problems an owner should hear about first: franchise fees recorded short, a shop whose labor or food cost is well above the others, and months where food cost jumped.",
  examples: ["what needs attention", "any problems", "anything I should worry about this year"],
  params: [param.period],
  async run({ scope, today, organizationId }, input) {
    // Default: the last 12 finished months.
    const asked = parsePeriod(input.period ?? "", today) ?? (parsePeriod("last 12 months", today) as Period);
    if (isInputError(asked)) return asked;
    // A half-finished month would look like a jump: a longer period stops at the end of last month.
    const done = completedPeriod(asked.from, asked.to, today.toISOString().slice(0, 10));
    const period: Period = done.cut ? { from: done.from, to: done.to, label: `${done.from} to ${done.to}` } : asked;
    if (scope.entityIds.length !== 1 || !scope.locations) return { error: "Choose one company first: problems are looked for per company." };
    const fmt = money$(scope);
    const todayText = today.toISOString().slice(0, 10);
    const months = monthsInPeriod(period.from, period.to).map((m) => {
      const range = monthRange(m.month)!;
      return { ...m, range, label: range.start.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) };
    });
    // Fees are checked for whole months that are due: by the 10th of the next month.
    const dueMonths = months.filter((m) => m.days === m.of && `${shiftMonth(m.month, 1)}-10` <= todayText);

    const entity = await db.entity.findUnique({ where: { id: scope.entityIds[0] }, select: { royaltyRateBps: true, brandFundRateBps: true, organization: { select: { franchiseFeesEnabled: true } } } });
    // Turned off (Settings → Connections): no franchise fee checks at all.
    const feesOn = entity?.organization.franchiseFeesEnabled ?? false;
    const royalty = feesOn ? (entity?.royaltyRateBps ?? 0) : 0;
    const fund = feesOn ? (entity?.brandFundRateBps ?? 0) : 0;
    const [byShop, byMonth, feeRows, bills, cash, documents, salesTax] = await Promise.all([
      accountTotals({ scope, from: period.from, to: period.to, columns: "location", incomeAndExpenseOnly: true }),
      Promise.all(
        months.map((m) => {
          const from = period.from > `${m.month}-01` ? period.from : `${m.month}-01`;
          const end = `${m.month}-${String(m.of).padStart(2, "0")}`;
          return accountTotals({ scope, from, to: period.to < end ? period.to : end, columns: "none", incomeAndExpenseOnly: true });
        }),
      ),
      royalty || fund
        ? Promise.all(dueMonths.map((m) => checkFees(db, { entityId: scope.entityIds[0], start: m.range.start, end: m.range.end, royaltyBps: royalty, brandFundBps: fund })))
        : Promise.resolve([]),
      // The rest of the business, as of today: overdue bills, the cash forecast, expiring documents.
      openBills(scope.entityIds[0]),
      loadCashForecast(scope, todayText, NO_CHANGES).then((c) => c.weeks).catch(() => []),
      db.document.findMany({
        where: { organizationId: organizationId, expiresOn: { not: null } },
        select: { id: true, title: true, kind: true, expiresOn: true, contact: { select: { name: true } }, entity: { select: { name: true } } },
      }),
      loadSalesTaxReturns(organizationId, scope.entityIds[0], todayText).catch(() => []),
    ]);
    const taxReturns = salesTax.flatMap((page) =>
      page.periods
      .filter((r) => !r.filing && r.status.kind !== "open")
      .map((r) => ({
        label: salesTax.length > 1 ? `${page.settings.name}, ${r.period.label}` : r.period.label,
        due: "due" in r.status ? r.status.due : "",
        collected: r.collected,
        late: r.status.kind === "late",
        offShops: r.shops.filter((s) => s.figures.check === "low" || s.figures.check === "high").map((s) => s.name),
      })),
    );

    const findings = sortFindings([
      ...billFindings(billsDue(bills, todayText), fmt),
      ...cashFindings(cash, fmt),
      ...salesTaxFindings(taxReturns, fmt),
      ...documentFindings(
        documents.map((d) => ({ id: d.id, title: d.title, kind: d.kind, expiresOn: d.expiresOn!.toISOString().slice(0, 10), with: d.contact?.name ?? d.entity?.name ?? "organization" })),
        todayText,
      ),
      ...feeFindings(dueMonths.map((m, i) => ({ month: m.month, label: m.label, rows: feeRows[i] ?? [] })), fmt),
      ...shopFindings(scope.locations.map((l) => ({ id: l.id, name: l.name, costs: costBreakdown(byShop.filter((t) => t.column === l.id)) })), fmt),
      ...monthFindings(months.map((m, i) => ({ month: m.month, label: m.label, costs: costBreakdown(byMonth[i]) })), fmt),
    ]);

    const periodText = `${period.from} to ${period.to}`;
    const hrefOf = (f: Finding): string => {
      const s = f.source;
      if (s.kind === "fees") return `/franchise-fees?entity=${scope.key}&month=${s.month}`;
      if (s.kind === "bills") return `/bills/pay?entity=${scope.entityIds[0]}`;
      if (s.kind === "cash") return `/forecast?entity=${scope.entityIds[0]}`;
      if (s.kind === "documents") return "/documents";
      if (s.kind === "sales-tax") return `/sales-tax?entity=${scope.entityIds[0]}`;
      if (s.kind === "month") {
        const end = `${s.month}-${String(daysInMonthOf(s.month)).padStart(2, "0")}`;
        return `/reports?entity=${scope.key}&from=${s.month}-01&to=${end}`;
      }
      const shop = scope.locations!.find((l) => l.id === s.shopId);
      return `/tools?${new URLSearchParams({ tool: "cost_ratios", period: periodText, shop: shop?.code ?? shop?.name ?? "" })}#cost_ratios`;
    };
    const monthName = (month: string) => monthRange(month)!.start.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    const sourceLabel = (f: Finding) => {
      const s = f.source;
      if (s.kind === "fees") return `Franchise fees, ${monthName(s.month)}`;
      if (s.kind === "bills") return "Pay bills";
      if (s.kind === "cash") return "Cash forecast";
      if (s.kind === "documents") return "Documents";
      if (s.kind === "sales-tax") return "Sales tax";
      if (s.kind === "month") return `Profit & loss, ${monthName(s.month)}`;
      return `Cost ratios, ${scope.locations!.find((l) => l.id === s.shopId)?.name ?? "shop"}`;
    };
    // One link per page: two shops short in the same month share the franchise fee page.
    const findingLinks = [...new Map(findings.map((f) => [hrefOf(f), { label: sourceLabel(f), href: hrefOf(f) }])).values()];

    const notes: string[] = [];
    if (done.cut) {
      const thisMonth = today.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
      notes.push(`${thisMonth} isn't finished yet, so this looks at ${done.from} to ${done.to}.`);
    }
    if (!feesOn) {
      // Turned off: say nothing about franchise fees.
    } else if (!royalty && !fund) notes.push("No franchise fee rates are set for this company, so fees weren't checked.");
    else if (dueMonths.length < months.length) notes.push("Franchise fees are checked only for whole months whose fees were due by the 10th of the next month.");
    return {
      title: `Needs attention, ${period.label}`,
      answer: attentionAnswer(findings, period.label),
      figures: findings.map((f) => ({
        label: f.title,
        value: f.source.kind === "documents" ? "Renew" : f.source.kind === "sales-tax" ? (f.amount > 0n ? `${fmt(f.amount)} to file` : "Check") : f.source.kind === "bills" ? `${fmt(f.amount)} overdue` : f.source.kind === "cash" ? `−${fmt(f.amount)} at the lowest` : `${fmt(f.amount)} ${f.severity === "bad" ? "missing" : "more"}`,
        href: hrefOf(f),
        tone: f.severity === "bad" ? "bad" : "warn",
      })),
      method:
        `Franchise fees: each shop's recorded royalty and brand fund against ${formatRate(royalty)} and ${formatRate(fund)} of its sales, month by month (gaps under $1 or 1% are rounding). ` +
        `Shops: labor and food cost as a share of sales, against the other shops together; a gap of ${SHOP_GAP_BPS / 100} points or more counts. ` +
        `Months: food cost as a share of sales, against the middle (median) month; ${MONTH_GAP_BPS / 100} points or more above counts. ` +
        `Amounts are the sales × the gap. ` +
        `Also, as of today: bills more than 30 days overdue, the 13-week cash forecast going below zero, and insurance, licenses, permits or contracts expired or expiring within 30 days.`,
      sources: [
        plLink(scope, period),
        ...findingLinks,
      ],
      notes: notes.length > 0 ? notes : undefined,
    };
  },
};

/** Days in a "YYYY-MM" month. */
const daysInMonthOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

const budgetTool: Tool = {
  name: "budget_vs_actual",
  title: "Budget vs actual",
  description: "Sales, costs and profit against the budget for a period, for all shops or one, with labor, food cost and the biggest misses.",
  examples: ["are we on budget this year", "are we over budget on labor", "Lakeside vs budget in July"],
  params: [param.period, param.shop],
  async run({ scope, today }, input) {
    const asked = readPeriod(input, today);
    if (isInputError(asked)) return asked;
    // The current month isn't over: a longer period stops at the end of last month.
    const done = completedPeriod(asked.from, asked.to, today.toISOString().slice(0, 10));
    const period: Period = done.cut ? { from: done.from, to: done.to, label: `${done.from} to ${done.to}` } : asked;
    const thisMonth = today.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
    const cutNote = done.cut
      ? `${thisMonth} isn't finished yet, so this compares ${done.from} to ${done.to}. Ask about ${thisMonth} on its own to see it so far.`
      : undefined;
    const shop = readShop(input, scope);
    if (isInputError(shop)) return shop;
    const fmt = money$(scope);
    // One shop: that shop's budget and transactions. All shops: everything, including the
    // whole-company budget and costs not tied to a shop.
    const location = shop ? shop.id : undefined;
    const [amounts, actual] = await Promise.all([
      budgetAmountsFor({ entityIds: scope.entityIds, from: period.from, to: period.to, shop: location }),
      accountTotals({ scope, from: period.from, to: period.to, columns: "none", incomeAndExpenseOnly: true, locationId: location }),
    ]);
    const report = budgetVsActual(budgetForPeriod(amounts, period.from, period.to), actual);
    const reportLink: ToolLink = {
      label: `Budget vs actual, ${period.label}`,
      href: `/reports/budget?${new URLSearchParams({ entity: scope.key, from: period.from, to: period.to, ...(shop ? { shop: shop.id } : {}) })}`,
    };
    const title = `Budget vs actual: ${where(shop)}, ${period.label}`;
    const answer = budgetAnswer(report, where(shop), period.label, fmt);
    if (!report.hasBudget) {
      return {
        title,
        answer: `${answer} An admin or owner can set one up under Reports → Budget vs actual → Edit budget.`,
        notes: cutNote ? [cutNote] : undefined,
        figures: [],
        method: "",
        sources: [reportLink],
      };
    }

    const versus = (v: Variance) =>
      `${fmt(v.actual)} vs ${fmt(v.budget)}${v.difference === 0n ? "" : ` (${v.differenceBps === null ? (v.difference > 0n ? "+" : "") + fmt(v.difference) : signedBps(v.differenceBps)})`}`;
    const tone = (v: Variance): ToolFigure["tone"] => (v.favorable === true ? "good" : v.favorable === false ? "bad" : undefined);
    const ledger = (code: string) => ledgerHref({ scope: scope.key, code, from: period.from, to: period.to, ...(shop ? { location: shop.id } : {}) });
    const { labor, food } = keyCosts(report);
    const figures: ToolFigure[] = [
      { label: "Net sales (actual vs budget)", value: versus(report.netSales), tone: tone(report.netSales) },
      { label: "Food & packaging", value: versus(food), tone: tone(food) },
      { label: "Labor", value: versus(labor), tone: tone(labor) },
      { label: "Gross profit", value: versus(report.grossProfit), tone: tone(report.grossProfit) },
      { label: "Net profit", value: versus(report.netProfit), tone: tone(report.netProfit) },
      ...biggestMisses(report).map((m) => ({
        label: `Miss: ${m.code} ${m.name}`,
        value: `${describeMiss(m, fmt)}${m.differenceBps === null ? "" : ` (${signedBps(m.differenceBps)})`}`,
        href: ledger(m.code),
        tone: "bad" as const,
      })),
    ];
    const partMonths = monthsInPeriod(period.from, period.to).some((m) => m.days !== m.of);
    return {
      title,
      answer,
      figures,
      method:
        "Actual = income and costs recorded in the period (the same figures as the profit & loss). Budget = the amounts in the budget for the months in the period. Difference = actual − budget; more sales and lower costs are better than budget. Labor = accounts 6000–6099; food & packaging = cost of sales.",
      sources: [reportLink, plLink(scope, period)],
      notes: [
        cutNote,
        partMonths ? "The period covers part of a month, so that month's budget is counted by days (e.g. 10 of 31 days = 10/31 of it)." : undefined,
        shop ? `Only ${shop.name}'s own budget and costs are compared; whole-company items such as insurance and loan interest are not.` : undefined,
      ].filter((n): n is string => Boolean(n)),
    };
  },
};

const compareTool: Tool = {
  name: "compare_shops",
  title: "Compare shops",
  description: "Two or more shops side by side for a period: sales, profit, margin, food cost, labor, franchise fees and profit against budget.",
  examples: ["compare Lakeside and the Mall in July", "Downtown vs Riverside labor last month", "compare all shops this year"],
  params: [param.period, param.shops],
  async run({ scope, today }, input) {
    const period = readPeriod(input, today);
    if (isInputError(period)) return period;
    if (!scope.locations || scope.locations.length < 2) {
      return { error: "Comparing shops needs one company with at least two shops: choose a company first." };
    }
    const chosen = parseShops(input.shops ?? "", scope.locations);
    if (isInputError(chosen)) return chosen;
    const fmt = money$(scope);

    // Budget: the same period, stopping at the end of last month if it runs into the
    // unfinished current month (as the budget tool does).
    const bp = completedPeriod(period.from, period.to, today.toISOString().slice(0, 10));
    const [totals, budgetLines, budgetActual] = await Promise.all([
      periodTotals(scope, period, null),
      budgetAmountsFor({ entityIds: scope.entityIds, from: bp.from, to: bp.to }),
      bp.cut
        ? accountTotals({ scope, from: bp.from, to: bp.to, columns: "location", incomeAndExpenseOnly: true })
        : Promise.resolve(null),
    ]);
    const shops = chosen.map((shop) => {
      const own = totals.filter((t) => t.column === shop.id);
      const lines = budgetLines.filter((b) => b.locationId === shop.id);
      const report = budgetVsActual(budgetForPeriod(lines, bp.from, bp.to), (budgetActual ?? totals).filter((t) => t.column === shop.id));
      return { name: shop.name, costs: costBreakdown(own), budget: report.hasBudget ? report.netProfit : null };
    });
    const { answer, table } = compareShops(shops, period.label, fmt);

    // Links: profit to the P&L, food and labor to each shop's transactions.
    const ledgerCode: Partial<Record<CompareRowKey, string>> = { food: "5000", labor: "6000", fees: "6100" };
    const budgetHref = (shop: ShopOption) => `/reports/budget?${new URLSearchParams({ entity: scope.key, from: bp.from, to: bp.to, shop: shop.id })}`;
    const linked = {
      columns: table.columns,
      rows: table.rows.map((row) => ({
        label: row.key === "budget" && bp.cut ? `${row.label} (to ${bp.to})` : row.label,
        cells: row.cells.map((cell, i) => {
          const shop = chosen[i];
          const href =
            row.key === "budget"
              ? budgetHref(shop)
              : ledgerCode[row.key]
                ? ledgerHref({ scope: scope.key, code: ledgerCode[row.key]!, from: period.from, to: period.to, location: shop.id })
                : undefined;
          return { ...cell, ...(href && cell.value !== "–" ? { href } : {}) };
        }),
      })),
    };
    return {
      title: `Compare shops: ${chosen.map((c) => c.name).join(", ")}, ${period.label}`,
      answer,
      figures: [],
      table: linked,
      method:
        "Each shop's own income and costs for the period, as in the profit & loss by shop. Ratios are each cost divided by that shop's net sales. Whole-company costs (insurance, software, loan interest) belong to no shop, so they are left out of every column. Red marks the shop that stands out: the highest cost ratio when it is at least a point above the lowest, or franchise fees 0.1 points below the others (a fee may be missing).",
      sources: [plLink(scope, period)],
      notes: [
        "Whole-company costs are not in any shop's column, so the shops' profits add up to more than the company's.",
        bp.cut && table.rows.some((r) => r.key === "budget") ? `The budget row stops at ${bp.to}, because the current month isn't finished yet.` : undefined,
      ].filter((n): n is string => Boolean(n)),
    };
  },
};

// ─── Trends ─────────────────────────────────────────────────────────────────

const trendsTool: Tool = {
  name: "trends",
  title: "Trends",
  description:
    "Compares a period with the same months last year (so seasons don't mislead) and picks out the trends worth addressing: sales growing or falling, a shop falling behind, growth slowing lately, food cost, labor or margin drifting, and cost lines growing much faster than sales. Also says what's going well.",
  examples: ["what trends are worth addressing", "are we doing better than last year", "labor trend at Lakeside"],
  params: [param.period, param.shop],
  async run({ scope, today }, input) {
    // Default: the last 12 finished months. A half-finished month would look like a drop.
    const asked = parsePeriod(input.period ?? "", today) ?? (parsePeriod("last 12 months", today) as Period);
    if (isInputError(asked)) return asked;
    const done = completedPeriod(asked.from, asked.to, today.toISOString().slice(0, 10));
    const period: Period = done.cut ? { from: done.from, to: done.to, label: `${done.from} to ${done.to}` } : asked;
    const shop = readShop(input, scope);
    if (isInputError(shop)) return shop;
    const fmt = money$(scope);
    const title = `Trends: ${where(shop)}, ${period.label}`;
    const method =
      "Everything is compared with the same months last year, so seasons don't count as trends (July against last July). " +
      `Sales: the business when it moved ${formatBps(SALES_DROP_BPS)} or more; a shop that fell ${formatBps(SALES_DROP_BPS)} or more, or grew ${SHOP_SALES_GAP_BPS / 100} points slower or faster than the business; ` +
      `the last 3 months growing ${MOMENTUM_GAP_BPS / 100} points slower or faster than the whole period. ` +
      `Food cost, labor, prime cost and net margin as a share of sales: a move of ${RATIO_TREND_BPS / 100} point or more (for a shop, ${RATIO_TREND_BPS / 100} point away from the middle shop's move). ` +
      `Cost lines (not food, labor or franchise fees): up ${formatBps(COST_LINE_GROWTH_BPS)} or more and ${COST_LINE_FASTER_BPS / 100} points faster than sales, or down ${formatBps(COST_LINE_GROWTH_BPS)} or more, by ${fmt(COST_LINE_MIN_CENTS)} or more. ` +
      "Amounts are what the change is worth over the period.";

    const booksStart = await booksStartDate(scope);
    const prior = priorYearPeriod(period.from, period.to, booksStart);
    if (!prior) {
      return {
        title,
        answer: booksStart
          ? `Trends compare with the same months last year, but the books start ${booksStart}, so ${period.label} has nothing a year earlier to compare with.`
          : "Nothing has been recorded yet, so there are no trends to look at.",
        figures: [],
        method,
        sources: [plLink(scope, period)],
      };
    }
    const priorPeriod: Period = { ...prior, label: `${prior.from} to ${prior.to}` };
    const monthCount = monthsInPeriod(period.from, period.to).length;
    const [nowTotals, thenTotals, monthly] = await Promise.all([
      accountTotals({ scope, from: period.from, to: period.to, columns: "location", incomeAndExpenseOnly: true }),
      accountTotals({ scope, from: prior.from, to: prior.to, columns: "location", incomeAndExpenseOnly: true }),
      // The period's months and the 12 before each of them.
      monthlyAccountTotals(scope, period.to, monthCount + 12, "location"),
    ]);
    const shortMonth = (month: string) =>
      new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
    const groupOf = (id: string | null, name: string, keep: (t: AccountTotal) => boolean): TrendGroup => ({
      id,
      name,
      now: costBreakdown(nowTotals.filter(keep)),
      then: costBreakdown(thenTotals.filter(keep)),
      months: monthly.slice(12).map((m, i) => ({
        label: shortMonth(m.month),
        now: costBreakdown(m.totals.filter(keep)),
        then: costBreakdown(monthly[i].totals.filter(keep)),
      })),
    });
    const inShop = shop ? (t: AccountTotal) => t.column === shop.id : () => true;
    const whole = groupOf(shop?.id ?? null, shop?.name ?? "All shops", inShop);
    const shops =
      shop || !scope.locations || scope.locations.length < 2
        ? []
        : scope.locations.map((l) => groupOf(l.id, l.name, (t) => t.column === l.id));

    // Cost lines worth looking at one by one: not food, labor or franchise fees (the ratios cover them).
    const linesOf = (totals: readonly AccountTotal[]) => {
      const pl = buildProfitAndLoss(totals.filter(inShop));
      return [...pl.operatingExpenses.lines, ...pl.otherExpenses.lines];
    };
    const skip = (code: string) => isLaborCode(code) || code === feeAccounts.royalty || code === feeAccounts.brandFund;
    const lineMap = new Map<string, CostLine>();
    for (const l of linesOf(nowTotals)) if (!skip(l.code)) lineMap.set(l.code, { code: l.code, name: l.name, now: l.total, then: 0n });
    for (const l of linesOf(thenTotals)) {
      if (skip(l.code)) continue;
      const had = lineMap.get(l.code);
      lineMap.set(l.code, { code: l.code, name: l.name, now: had?.now ?? 0n, then: l.total });
    }

    const trends = findTrends({ whole, shops, lines: [...lineMap.values()] }, fmt);
    const periodText = `${period.from} to ${period.to}`;
    const hrefOf = (t: Trend): string => {
      const s = t.source;
      if (s.kind === "account") return ledgerHref({ scope: scope.key, code: s.code, from: period.from, to: period.to, location: shop?.id });
      if (s.metric === "food" || s.metric === "labor" || s.metric === "prime") {
        const l = scope.locations?.find((x) => x.id === s.groupId);
        return `/tools?${new URLSearchParams({ tool: "cost_ratios", period: periodText, shop: l ? (l.code ?? l.name) : "" })}#cost_ratios`;
      }
      return plLink(scope, period).href;
    };

    const notes: string[] = [];
    if (done.cut) {
      const thisMonth = today.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
      notes.push(`${thisMonth} isn't finished yet, so this looks at ${done.from} to ${done.to}.`);
    }
    const note = shopNote(shop);
    if (note) notes.push(note);
    return {
      title,
      answer: trendsAnswer(trends, period.label),
      figures: trends.map((t) => ({
        label: t.title,
        value: t.change,
        detail: t.detail,
        href: hrefOf(t),
        tone: t.direction === "worse" ? "warn" : "good",
      })),
      method,
      sources: [plLink(scope, period), { label: `Profit & loss, same months last year (${priorPeriod.label})`, href: plLink(scope, priorPeriod).href }],
      notes: notes.length > 0 ? notes : undefined,
    };
  },
};

// ─── The list ───────────────────────────────────────────────────────────────

const tools: Tool[] = [profitAndLoss, costRatios, breakEven, whatIfTool, runway, forecast, franchiseFees, budgetTool, compareTool, attentionTool, trendsTool, ...businessTools, ...payrollTools];
export type ToolName =
  | "profit_and_loss"
  | "cost_ratios"
  | "break_even"
  | "what_if"
  | "cash_runway"
  | "sales_forecast"
  | "franchise_fees"
  | "budget_vs_actual"
  | "compare_shops"
  | "needs_attention"
  | "trends"
  | "daily_sales"
  | "bills_due"
  | "cash_forecast"
  | "scheduled_labor"
  | "menu_costs"
  | "purchase_orders"
  | "expiring_documents"
  | "vendor_1099"
  | "loans"
  | "sales_tax"
  | "fixed_assets"
  | "expense_review"
  | "payroll_hours"
  | "data_sources";

/** What each tool does and takes, without the code: safe to show on any page. */
export const toolList: ToolInfo[] = tools.map(({ name, title, description, examples, params }) => ({ name, title, description, examples, params }));

export function isToolName(name: string): name is ToolName {
  return tools.some((t) => t.name === name);
}

/**
 * Runs a tool for the signed-in user. Checks access first: only members of an
 * organization can run tools, and only on that organization's data.
 */
export async function runTool(name: string, input: ToolInput): Promise<ToolResult | { error: string }> {
  const { organization, role } = await requireMember();
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { error: `There's no tool called "${name}".` };
  const scope = await loadScope(organization.id, input.entity || "all");
  if (!scope) return { error: "There are no companies set up yet." };
  if (scope.problem) return { error: scope.problem };
  const today = new Date();
  const result = await tool.run({ scope, today, organizationId: organization.id, role }, input);
  if ("error" in result || !PERIOD_TOOLS.includes(tool.name)) return result;
  return applyCoverage(result, await periodCoverage(scope, tool.name, input, today));
}

/** Tools that answer from the books for a period: each answer says what the books hold for it (data-sources.ts). */
const PERIOD_TOOLS: ToolName[] = ["profit_and_loss", "cost_ratios", "compare_shops", "budget_vs_actual", "break_even", "what_if", "trends"];

async function periodCoverage(scope: ReportScope, name: ToolName, input: ToolInput, today: Date): Promise<PeriodCoverage> {
  const typed = input.period?.trim() ? parsePeriod(input.period, today) : null;
  const period: Period =
    typed && !isInputError(typed) ? typed : name === "trends" ? (parsePeriod("last 12 months", today) as Period) : lastMonth(today);
  const where = { entityId: { in: scope.entityIds }, date: { gte: new Date(`${period.from}T00:00:00Z`), lte: new Date(`${period.to}T00:00:00Z`) }, ...notClosingEntry };
  const [entries, first, last, completeness] = await Promise.all([
    db.journalEntry.count({ where }),
    db.journalEntry.findFirst({ where: { entityId: { in: scope.entityIds } }, orderBy: { date: "asc" }, select: { date: true } }),
    db.journalEntry.findFirst({ where: { entityId: { in: scope.entityIds } }, orderBy: { date: "desc" }, select: { date: true } }),
    loadCompleteness(scope, period.from, period.to, today),
  ]);
  // One shop asked about: its own gaps and the company-wide ones (bank imports), not the other shops'.
  const shop = input.shop?.trim() && scope.locations ? parseShop(input.shop, scope.locations) : null;
  const otherShops = shop && !isInputError(shop) ? (scope.locations ?? []).filter((l) => l.id !== shop.id).map((l) => l.name) : [];
  const missing = completeness.missing.map((m) => m.text).filter((t) => !otherShops.some((n) => t.includes(n)));
  return {
    label: period.label,
    entries,
    books: first && last ? { from: first.date.toISOString().slice(0, 10), to: last.date.toISOString().slice(0, 10) } : null,
    missing,
  };
}
