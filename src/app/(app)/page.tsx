import Link from "next/link";
import { Suspense } from "react";
import { BarList, GroupedBarChart, YearCompareChart, type YearCompareDatum } from "@/components/charts";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { GroupTabs } from "@/components/group-tabs";
import { formatMoney, money } from "@/lib/money";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import {
  comparisonPeriod,
  costBreakdown,
  formatBps,
  isWholeMonth,
  percentChange,
  priorYearPeriod,
  ratioBps,
  shopRatios,
  yearEarlier,
  type CostBreakdown,
  type ShopRatios,
} from "@/modules/finance/calculators";
import { budgetAmountsFor } from "@/modules/finance/budget-data";
import {
  budgetForPeriod,
  budgetStandout,
  budgetVsActual,
  completedPeriod,
  keyCosts,
  signedBps,
  type Variance,
} from "@/modules/finance/budgets";
import { toDateInput } from "@/modules/finance/journal";
import { CompletenessBadge } from "@/components/completeness-badge";
import { hasRole } from "@/lib/roles";
import { loadCompleteness } from "@/modules/finance/completeness-data";
import { accountTotals, booksStartDate, cashOnDate, loadScope, monthlyAccountTotals, readPeriod } from "@/modules/finance/report-data";
import { profitAndLoss, quickPeriods } from "@/modules/finance/reports";
import { runTool } from "@/modules/finance/tools";
import { ask } from "./command/actions";
import { ReportFilters } from "./reports/report-parts";

export default function DashboardPage({ searchParams }: PageProps<"/">) {
  return (
    <>
      <PageHeader title="Dashboard" description="Cash, sales, costs and profit at a glance. Click any number for the detail." />
      <GroupTabs group="overview" active="dashboard" />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <DashboardView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
const longMonth = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

async function DashboardView({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const feesOn = (await db.organization.findUnique({ where: { id: organization.id }, select: { franchiseFeesEnabled: true } }))?.franchiseFeesEnabled ?? false;
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity) || "all");
  if (!scope) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;

  // The period: ?from=&to= from the date picker, or last month. (Older links used
  // ?period=this for "this month so far".)
  const today = toDateInput(new Date());
  const quick = quickPeriods(new Date());
  const [thisMonth, lastMonth] = quick;
  const { from, to } = readPeriod(one(params.from), one(params.to), one(params.period) === "this" ? thisMonth : lastMonth);
  const byCompany = scope.key === "all";
  // Compare with the period before only when the books cover all of it.
  const booksStart = await booksStartDate(scope);
  const before = comparisonPeriod(from, to, booksStart);
  // "Compare with last year": the same days a year earlier, when the books reach back that far.
  const lastYear = priorYearPeriod(from, to, booksStart);
  const cashDayLastYear = yearEarlier(today)!;
  const hasCashLastYear = booksStart !== null && cashDayLastYear >= booksStart;

  const [cash, cashLastYear, monthly, totals, beforeTotals, lastYearTotals, completeness] = await Promise.all([
    cashOnDate(scope, today),
    hasCashLastYear ? cashOnDate(scope, cashDayLastYear) : null,
    // 24 months: the 12 up to the period's end, and the same 12 a year earlier.
    monthlyAccountTotals(scope, to, 24),
    accountTotals({ scope, from, to, columns: byCompany ? "entity" : "location", incomeAndExpenseOnly: true }),
    before ? accountTotals({ scope, from: before.from, to: before.to, columns: "none", incomeAndExpenseOnly: true }) : null,
    lastYear ? accountTotals({ scope, from: lastYear.from, to: lastYear.to, columns: "none", incomeAndExpenseOnly: true }) : null,
    loadCompleteness(scope, from, to),
  ]);
  const pl = profitAndLoss(totals);
  const costs = costBreakdown(totals);
  const earlier = beforeTotals ? costBreakdown(beforeTotals) : null;
  const ratios = shopRatios(costs);
  const allCosts = costs.variableCosts + costs.fixedCosts;
  const lastYearCosts = lastYearTotals ? costBreakdown(lastYearTotals) : null;
  const lastYearRatios = lastYearCosts ? shopRatios(lastYearCosts) : null;
  const byMonth = monthly.map((m) => ({ month: m.month, costs: costBreakdown(m.totals) }));
  const [yearBefore, recent] = [byMonth.slice(0, 12), byMonth.slice(12)];
  // A month counts only from the day the books start: before that there's nothing to show.
  const recorded = (month: string) => booksStart !== null && `${month}-01` >= booksStart;

  const cur = scope.currency;
  const fmt = (n: bigint) => formatMoney(money(n, cur));
  const whole = (n: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(n);
  const plHref = `/reports?entity=${scope.key}&from=${from}&to=${to}`;

  const periodLabel =
    quick.find((p) => p.from === from && p.to === to)?.label ??
    (isWholeMonth(from, to) ? longMonth(from) : `${from} to ${to}`);
  const compareLabel = !before
    ? ""
    : isWholeMonth(before.from, before.to)
      ? longMonth(before.from).split(" ")[0]
      : "the days before";
  const shortDay = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  // Said instead of a percentage when the books don't reach back far enough.
  const nothingEarlier = booksStart
    ? `No records before ${shortDay(booksStart)}`
    : "Nothing earlier to compare";

  /** "▲ 12.5% vs October", green when the change is good news. */
  const percentNote = (now: bigint, then: bigint, goodWhenUp: boolean, vs: string) => {
    const bps = percentChange(now, then);
    if (bps === null) return null;
    const up = bps >= 0;
    return (
      <span className={up === goodWhenUp ? "text-good" : "text-bad"}>
        {up ? "▲" : "▼"} {formatBps(Math.abs(bps))} vs {vs}
      </span>
    );
  };
  const change = (now: bigint, then: bigint | null, goodWhenUp: boolean) =>
    then === null ? nothingEarlier : percentNote(now, then, goodWhenUp, compareLabel);

  // ── Last year, for each tile's "Compare with last year" drop-down ──
  const lastYearLabel = !lastYear
    ? ""
    : isWholeMonth(lastYear.from, lastYear.to)
      ? longMonth(lastYear.from)
      : `${shortDay(lastYear.from)} – ${shortDay(lastYear.to)}`;
  const lastYearHref = lastYear ? `/reports?entity=${scope.key}&from=${lastYear.from}&to=${lastYear.to}` : plHref;
  const noLastYear = booksStart
    ? `No records for the same days last year: the books start ${shortDay(booksStart)}.`
    : "Nothing recorded yet.";
  const compactMoney = (n: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: cur, notation: "compact", maximumFractionDigits: 1 }).format(n);
  const percent = (n: number) => `${n.toFixed(1)}%`;
  /** This year's 12 months against the same months last year, for one figure. */
  const yearChart = (pick: (c: CostBreakdown) => number | null): YearCompareDatum[] =>
    recent.map((m, i) => ({
      label: monthLabel(m.month),
      lastLabel: monthLabel(yearBefore[i].month),
      thisYear: recorded(m.month) ? pick(m.costs) : null,
      lastYear: recorded(yearBefore[i].month) ? pick(yearBefore[i].costs) : null,
    }));
  const moneyChart = (title: string, pick: (c: CostBreakdown) => bigint) => (
    <YearCompareChart title={title} format={whole} axisFormat={compactMoney} data={yearChart((c) => Number(pick(c)) / 100)} />
  );
  const ratioChart = (title: string, key: keyof ShopRatios) => (
    <YearCompareChart
      title={title}
      format={percent}
      axisFormat={(n) => `${Math.round(n)}%`}
      data={yearChart((c) => {
        const bps = shopRatios(c)[key];
        return bps === null ? null : bps / 100;
      })}
    />
  );
  /** "▲ $1,234 vs last year": for profit, where a small base makes percentages meaningless. */
  const dollarsNote = (now: bigint, then: bigint) => {
    const diff = now - then;
    return (
      <span className={diff >= 0n ? "text-good" : "text-bad"}>
        {diff >= 0n ? "▲" : "▼"} {fmt(diff < 0n ? -diff : diff)} vs last year
      </span>
    );
  };
  const moneyCompare = (pick: (c: CostBreakdown) => bigint, goodWhenUp: boolean, title: string, inDollars = false): TileCompare =>
    lastYearCosts
      ? {
          label: lastYearLabel,
          value: fmt(pick(lastYearCosts)),
          href: lastYearHref,
          change: inDollars
            ? dollarsNote(pick(costs), pick(lastYearCosts))
            : percentNote(pick(costs), pick(lastYearCosts), goodWhenUp, "last year"),
          chart: moneyChart(title, pick),
        }
      : { missing: noLastYear, chart: moneyChart(title, pick) };
  /** "▲ 1.2 pts vs last year" for a ratio; costs going up are bad news, fees are neutral. */
  const pointsNote = (now: number | null, then: number | null, upIsBad: boolean | null) => {
    if (now === null || then === null) return null;
    const diff = now - then;
    // Under 0.05 points shows as 0.0, so say it in words.
    if (Math.abs(diff) < 5) return <span className="text-muted">Same as last year</span>;
    const tone = upIsBad === null || diff === 0 ? "text-muted" : (diff > 0) === upIsBad ? "text-bad" : "text-good";
    return (
      <span className={tone}>
        {diff >= 0 ? "▲" : "▼"} {(Math.abs(diff) / 100).toFixed(1)} pts vs last year
      </span>
    );
  };
  const ratioCompare = (key: keyof ShopRatios, upIsBad: boolean | null, title: string): TileCompare =>
    lastYearRatios
      ? {
          label: lastYearLabel,
          value: pct(lastYearRatios[key]),
          href: lastYearHref,
          change: pointsNote(ratios[key], lastYearRatios[key], upIsBad),
          chart: ratioChart(title, key),
        }
      : { missing: noLastYear, chart: ratioChart(title, key) };

  const moneyTiles: TileProps[] = [
    {
      label: "Cash today",
      value: fmt(cash),
      href: `/reports/cash-flow?entity=${scope.key}`,
      note: "Registers, safe and bank",
      compare:
        cashLastYear === null
          ? { missing: booksStart ? `No records a year ago: the books start ${shortDay(booksStart)}.` : "Nothing recorded yet." }
          : {
              label: shortDay(cashDayLastYear),
              value: fmt(cashLastYear),
              href: `/reports/balance-sheet?entity=${scope.key}&to=${cashDayLastYear}`,
              change: percentNote(cash, cashLastYear, true, "a year ago"),
            },
    },
    {
      label: "Net sales",
      value: fmt(costs.netSales),
      href: plHref,
      note: change(costs.netSales, earlier?.netSales ?? null, true),
      compare: moneyCompare((c) => c.netSales, true, "Net sales by month, this year and last year"),
    },
    {
      label: "Costs",
      value: fmt(allCosts),
      href: plHref,
      note: change(allCosts, earlier ? earlier.variableCosts + earlier.fixedCosts : null, false),
      compare: moneyCompare((c) => c.variableCosts + c.fixedCosts, false, "Costs by month, this year and last year"),
    },
    {
      label: "Net profit",
      value: fmt(costs.netProfit),
      href: plHref,
      note: ratios.netMarginBps === null ? null : `${formatBps(ratios.netMarginBps)} margin`,
      negative: costs.netProfit < 0n,
      compare: moneyCompare((c) => c.netProfit, true, "Net profit by month, this year and last year", true),
    },
  ];

  // Ratios per shop (or per company when combined), to point at the one that stands out.
  const columns = byCompany
    ? scope.entities.map((e) => ({ id: e.id as string | null, label: e.name }))
    : (scope.locations ?? []).map((l) => ({ id: l.id as string | null, label: l.name }));
  const perColumn = columns.map((c) => ({ label: c.label, ratios: shopRatios(costBreakdown(totals.filter((t) => t.column === c.id))) }));
  /**
   * "Highest: Lakeside 39.3%" (or lowest) when one shop differs from the rest by at least
   * `minSpread` basis points; "All shops 8.0%" or a range when they are close together.
   */
  const standout = (key: keyof ShopRatios, pick: "highest" | "lowest", minSpread: number) => {
    const values = perColumn.flatMap((c) => (c.ratios[key] === null ? [] : [{ label: c.label, bps: c.ratios[key]! }]));
    if (values.length < 2) return null;
    const sorted = [...values].sort((a, b) => a.bps - b.bps);
    const [low, high] = [sorted[0], sorted.at(-1)!];
    const all = byCompany ? "All companies" : "All shops";
    if (high.bps - low.bps < minSpread) {
      return formatBps(low.bps) === formatBps(high.bps)
        ? `${all} ${formatBps(low.bps)}`
        : `${all} ${formatBps(low.bps)}–${formatBps(high.bps)}`;
    }
    const best = pick === "highest" ? high : low;
    return `${pick === "highest" ? "Highest" : "Lowest"}: ${best.label} ${formatBps(best.bps)}`;
  };
  const pct = (bps: number | null) => (bps === null ? "–" : formatBps(bps));
  const ratioTiles: TileProps[] = [
    // Costs: a shop more than 1 point above the others is worth a look.
    {
      label: "Food cost",
      value: pct(ratios.foodCostBps),
      href: plHref,
      note: standout("foodCostBps", "highest", 100) ?? "Food & packaging ÷ net sales",
      compare: ratioCompare("foodCostBps", true, "Food cost % by month, this year and last year"),
    },
    {
      label: "Labor",
      value: pct(ratios.laborBps),
      href: plHref,
      note: standout("laborBps", "highest", 100) ?? "Wages, payroll taxes & benefits ÷ net sales",
      compare: ratioCompare("laborBps", true, "Labor % by month, this year and last year"),
    },
    {
      label: "Prime cost",
      value: pct(ratios.primeCostBps),
      href: plHref,
      note: standout("primeCostBps", "highest", 100) ?? "Food + labor ÷ net sales",
      compare: ratioCompare("primeCostBps", true, "Prime cost % by month, this year and last year"),
    },
    // Fees are a fixed % by contract, so even a small gap means something was missed.
    // Only when franchise fees are turned on (Settings → Connections).
    ...(!feesOn ? [] : [{
      label: "Franchise fees",
      value: pct(ratios.franchiseFeesBps),
      href: "/franchise-fees",
      note: standout("franchiseFeesBps", "lowest", 10) ?? "Royalty + brand fund ÷ net sales",
      compare: ratioCompare("franchiseFeesBps", null, "Franchise fees % by month, this year and last year"),
    }]),
  ];

  // Against budget: the same period, but stopping at the end of last month when it runs
  // into the current month, which isn't finished (as Ask Augustan does).
  const bp = completedPeriod(from, to, today);
  const [budgetLines, budgetActual] = await Promise.all([
    budgetAmountsFor({ entityIds: scope.entityIds, from: bp.from, to: bp.to }),
    bp.cut
      ? accountTotals({ scope, from: bp.from, to: bp.to, columns: byCompany ? "entity" : "location", incomeAndExpenseOnly: true })
      : Promise.resolve(totals),
  ]);
  const vsBudget = (lines: typeof budgetLines, actual: typeof totals) => {
    const report = budgetVsActual(budgetForPeriod(lines, bp.from, bp.to), actual);
    return { report, ...keyCosts(report) };
  };
  const overall = vsBudget(budgetLines, budgetActual);
  // Each shop against its own budget (one company only), to name the one that stands out.
  const shopBudgets = byCompany
    ? []
    : (scope.locations ?? [])
        .map((l) => ({ label: l.name, ...vsBudget(budgetLines.filter((b) => b.locationId === l.id), budgetActual.filter((t) => t.column === l.id)) }))
        .filter((x) => x.report.hasBudget);
  const budgetHref = `/reports/budget?entity=${scope.key}&from=${bp.from}&to=${bp.to}`;
  const signed = (n: bigint) => (n > 0n ? `+${fmt(n)}` : fmt(n));
  const budgetTile = (
    label: string,
    higherIsBetter: boolean,
    pick: (x: typeof overall) => Variance,
    byMoney = false,
  ): TileProps => {
    const v = pick(overall);
    // Profit by dollars: a slow month's small profit budget makes percentages meaningless.
    // A shop is named when it is at least 5% of the whole profit budget away from the best.
    const size = v.budget < 0n ? -v.budget : v.budget;
    const options: Parameters<typeof budgetStandout>[2] = byMoney ? { minSpreadCents: size / 20n > 100n ? size / 20n : 100n, fmt } : {};
    return {
      label,
      value: v.difference === 0n ? "On budget" : signed(v.difference),
      href: budgetHref,
      tone: v.favorable === true ? "good" : v.favorable === false ? "bad" : undefined,
      note:
        budgetStandout(shopBudgets.map((x) => ({ label: x.label, v: pick(x) })), higherIsBetter, options) ??
        `${v.differenceBps === null ? "" : `${signedBps(v.differenceBps)} · `}budget ${fmt(v.budget)}`,
    };
  };
  const budgetTiles: TileProps[] = [
    budgetTile("Net sales vs budget", true, (x) => x.report.netSales),
    budgetTile("Food & packaging vs budget", false, (x) => x.food),
    budgetTile("Labor vs budget", false, (x) => x.labor),
    budgetTile("Net profit vs budget", true, (x) => x.report.netProfit, true),
  ];
  const monthNow = new Date().toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

  const shopRows = columns
    .map((c) => {
      const profit = pl.netProfit.amounts.get(c.id) ?? 0n;
      const sales = pl.netSales.amounts.get(c.id) ?? 0n;
      const marginBps = ratioBps(profit, sales);
      const m = marginBps === null ? null : formatBps(marginBps);
      return {
        key: c.id ?? "none",
        label: c.label,
        value: Number(profit) / 100,
        display: fmt(profit),
        note: m === null ? undefined : `${m} margin`,
        href: byCompany ? `/reports?entity=${c.id}&from=${from}&to=${to}` : plHref,
      };
    })
    .sort((a, b) => b.value - a.value);
  const unassigned = byCompany ? 0n : (pl.netProfit.amounts.get(null) ?? 0n);

  // Only show months from the first one recorded with any activity.
  const shown = recent.filter((m) => recorded(m.month));
  const firstActive = shown.findIndex((m) => m.costs.netSales !== 0n || m.costs.variableCosts + m.costs.fixedCosts !== 0n);
  const chartMonths = firstActive < 0 ? [] : shown.slice(firstActive);

  return (
    <div className="mt-6 flex flex-col gap-6">
      <form action={ask} className="flex max-w-xl gap-2">
        <input
          name="q"
          aria-label="Ask Augustan a question"
          placeholder="Ask a question, e.g. labor at Lakeside in July"
          className={`${inputClass} flex-1`}
          autoComplete="off"
          maxLength={300}
        />
        <button type="submit" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90">
          Ask
        </button>
      </form>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <ReportFilters action="/" scope={scope} mode="range" from={from} to={to} quick={quick} />
        <p className="text-sm text-muted">
          {scope.label} · {periodLabel}
        </p>
      </div>
      <CompletenessBadge result={completeness} notice={{ done: one(params.done), error: one(params.error) }} canMarkClosed={hasRole(role, "ADMIN")} returnTo={`/?${new URLSearchParams({ entity: scope.key, from, to })}`} />

      <section aria-label="Key numbers" className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {moneyTiles.map((t) => (
          <Tile key={t.label} {...t} />
        ))}
      </section>

      <section aria-labelledby="ratios-heading" className="flex flex-col gap-2">
        <h2 id="ratios-heading" className="text-sm font-semibold">
          Costs as a share of sales
        </h2>
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {ratioTiles.map((t) => (
            <Tile key={t.label} {...t} />
          ))}
        </div>
      </section>

      {overall.report.hasBudget ? (
        <section aria-labelledby="budget-heading" className="flex flex-col gap-2">
          <h2 id="budget-heading" className="text-sm font-semibold">
            Against budget
            {bp.cut ? (
              <span className="font-normal text-muted">
                {" "}
                · up to {bp.to}, because {monthNow} isn&apos;t finished yet
              </span>
            ) : null}
          </h2>
          <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {budgetTiles.map((t) => (
              <Tile key={t.label} {...t} />
            ))}
          </div>
        </section>
      ) : (
        <p className="text-sm text-muted">
          No budget for this period, so there&apos;s nothing to compare with.{" "}
          <Link href={budgetHref} className="text-accent hover:underline">
            Budget vs actual
          </Link>
        </p>
      )}

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <section className={card}>
          <h2 className="text-sm font-semibold">Sales and costs by month</h2>
          <p className="mb-3 text-xs text-muted">Up to {longMonth(to)}. Click a month to open its profit &amp; loss.</p>
          {chartMonths.length === 0 ? (
            <p className="text-sm text-muted">No sales or costs recorded yet.</p>
          ) : (
            <GroupedBarChart
              title="Net sales and costs by month"
              seriesNames={["Net sales", "Costs"]}
              format={whole}
              data={chartMonths.map((m) => ({
                label: monthLabel(m.month),
                href: `/reports?entity=${scope.key}&from=${m.month}-01&to=${lastDay(m.month)}`,
                values: [Number(m.costs.netSales) / 100, Number(m.costs.variableCosts + m.costs.fixedCosts) / 100],
              }))}
            />
          )}
        </section>
        <section className={card} aria-labelledby="attention-heading">
          <h2 id="attention-heading" className="text-sm font-semibold">
            Needs attention
          </h2>
          <Suspense fallback={<p className="mt-2 text-sm text-muted">Looking for problems…</p>}>
            <NeedsAttention entity={scope.key} />
          </Suspense>
        </section>
      </div>

      <section className={`${card} max-w-3xl`}>
        <h2 className="text-sm font-semibold">Net profit by {byCompany ? "company" : "shop"}</h2>
        <p className="mb-3 text-xs text-muted">{periodLabel}, best first.</p>
        {shopRows.length === 0 ? <p className="text-sm text-muted">No shops set up.</p> : <BarList rows={shopRows} />}
        {unassigned !== 0n ? (
          <p className="mt-3 text-xs text-muted">
            Whole-company {unassigned < 0n ? "costs" : "profit"} not tied to a shop (e.g. insurance, software):{" "}
            {fmt(unassigned < 0n ? -unassigned : unassigned)}. Included in the total net profit.
          </p>
        ) : null}
      </section>
    </div>
  );
}

const card = "rounded-[10px] border border-line bg-panel p-4";

/**
 * The same problems Ask Augustan finds for "what needs attention?" (last 12 finished
 * months), each linking to its source. Its own Suspense, so the tiles don't wait for it.
 */
async function NeedsAttention({ entity }: { entity: string }) {
  const result = await runTool("needs_attention", { entity });
  if ("error" in result) return <p className="mt-2 text-sm text-muted">{result.error}</p>;
  const askHref = `/command?q=${encodeURIComponent("what needs attention")}`;
  return (
    <div className="mt-1 flex flex-col gap-2">
      <p className="text-xs text-muted">{result.title.replace(/^Needs attention, /, "")}</p>
      {result.figures.length === 0 ? (
        <p className="text-sm">Nothing stands out. Fees are recorded in full and no shop or month is far off the others.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {result.figures.slice(0, 5).map((f) => (
            <li key={f.label}>
              <Link
                href={f.href ?? askHref}
                className={`block rounded-md border-l-[3px] py-1.5 pr-2 pl-3 text-sm hover:bg-page ${
                  f.tone === "bad" ? "border-bad" : "border-warn"
                }`}
              >
                <span className="sr-only">{f.tone === "bad" ? "Money missing: " : "Running high: "}</span>
                <span className="block">{f.label}</span>
                <span className={`block text-xs tabular-nums ${f.tone === "bad" ? "text-bad" : "text-warn"}`}>{f.value}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link href={askHref} className="text-sm text-accent hover:underline">
        {result.figures.length > 5 ? `See all ${result.figures.length} in Ask Augustan` : "Ask Augustan about it"}
      </Link>
    </div>
  );
}

/** What a tile's "Compare with last year" drop-down shows. */
type TileCompare =
  | { label: string; value: string; href: string; change: React.ReactNode; chart?: React.ReactNode; missing?: undefined }
  | { missing: string; chart?: React.ReactNode };

type TileProps = {
  label: string;
  value: string;
  href: string;
  note?: React.ReactNode;
  negative?: boolean;
  /** Colours the number: green for good news, red for bad (said in words for screen readers too). */
  tone?: "good" | "bad";
  compare?: TileCompare;
};

/**
 * One number on the dashboard, clicking through to the detail behind it. With `compare`,
 * a "Compare with last year" drop-down underneath shows last year's number and chart.
 */
function Tile({ label, value, href, note, negative, tone, compare }: TileProps) {
  const color = negative || tone === "bad" ? "text-bad" : tone === "good" ? "text-good" : "";
  return (
    <div className="rounded-[10px] border border-line bg-panel">
      <Link href={href} className="block rounded-[10px] p-4 hover:bg-page/60">
        <p className="text-[13px] text-muted">{label}</p>
        <p className={`mt-1 text-2xl font-semibold tracking-tight tabular-nums ${color}`}>
          {value}
          {tone ? <span className="sr-only">{tone === "good" ? " (better than budget)" : " (worse than budget)"}</span> : null}
        </p>
        <p className="mt-0.5 text-[13px] text-muted">{note ?? "\u00a0"}</p>
      </Link>
      {compare ? (
        <details className="group border-t border-line">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2 text-xs font-medium text-accent [&::-webkit-details-marker]:hidden">
            Compare with last year
            <span aria-hidden className="transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <div className="flex flex-col gap-2 px-4 pb-4">
            {compare.missing !== undefined ? (
              <p className="text-xs text-muted">{compare.missing}</p>
            ) : (
              <div>
                <p className="text-xs text-muted">{compare.label}</p>
                <Link href={compare.href} className="text-lg font-semibold tabular-nums hover:text-accent">
                  {compare.value}
                </Link>
                {compare.change ? <p className="text-xs">{compare.change}</p> : null}
              </div>
            )}
            {compare.chart}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function lastDay(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
