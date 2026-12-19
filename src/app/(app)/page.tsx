import Link from "next/link";
import { Suspense } from "react";
import { BarList, GroupedBarChart } from "@/components/charts";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { requireMember } from "@/lib/session";
import {
  comparisonPeriod,
  costBreakdown,
  formatBps,
  isWholeMonth,
  percentChange,
  ratioBps,
  shopRatios,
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
import { accountTotals, booksStartDate, cashOnDate, loadScope, monthlyTotals, readPeriod } from "@/modules/finance/report-data";
import { profitAndLoss, quickPeriods } from "@/modules/finance/reports";
import { ask } from "./command/actions";
import { ReportFilters } from "./reports/report-parts";

export default function DashboardPage({ searchParams }: PageProps<"/">) {
  return (
    <>
      <PageHeader title="Dashboard" description="Cash, sales, costs and profit at a glance. Click any number for the detail." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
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
  const { organization } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity) || "all");
  if (!scope) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;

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

  const [cash, months, totals, beforeTotals] = await Promise.all([
    cashOnDate(scope, today),
    monthlyTotals(scope, to, 12),
    accountTotals({ scope, from, to, columns: byCompany ? "entity" : "location", incomeAndExpenseOnly: true }),
    before ? accountTotals({ scope, from: before.from, to: before.to, columns: "none", incomeAndExpenseOnly: true }) : null,
  ]);
  const pl = profitAndLoss(totals);
  const costs = costBreakdown(totals);
  const earlier = beforeTotals ? costBreakdown(beforeTotals) : null;
  const ratios = shopRatios(costs);
  const allCosts = costs.variableCosts + costs.fixedCosts;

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
  const change = (now: bigint, then: bigint | null, goodWhenUp: boolean) => {
    if (then === null) return nothingEarlier;
    const bps = percentChange(now, then);
    if (bps === null) return null;
    const up = bps >= 0;
    return (
      <span className={up === goodWhenUp ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>
        {up ? "▲" : "▼"} {formatBps(Math.abs(bps))} vs {compareLabel}
      </span>
    );
  };

  const moneyTiles: TileProps[] = [
    { label: "Cash today", value: fmt(cash), href: `/reports/cash-flow?entity=${scope.key}`, note: "Registers, safe and bank" },
    { label: "Net sales", value: fmt(costs.netSales), href: plHref, note: change(costs.netSales, earlier?.netSales ?? null, true) },
    {
      label: "Costs",
      value: fmt(allCosts),
      href: plHref,
      note: change(allCosts, earlier ? earlier.variableCosts + earlier.fixedCosts : null, false),
    },
    {
      label: "Net profit",
      value: fmt(costs.netProfit),
      href: plHref,
      note: ratios.netMarginBps === null ? null : `${formatBps(ratios.netMarginBps)} margin`,
      negative: costs.netProfit < 0n,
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
    { label: "Food cost", value: pct(ratios.foodCostBps), href: plHref, note: standout("foodCostBps", "highest", 100) ?? "Food & packaging ÷ net sales" },
    { label: "Labor", value: pct(ratios.laborBps), href: plHref, note: standout("laborBps", "highest", 100) ?? "Wages, payroll taxes & benefits ÷ net sales" },
    { label: "Prime cost", value: pct(ratios.primeCostBps), href: plHref, note: standout("primeCostBps", "highest", 100) ?? "Food + labor ÷ net sales" },
    // Fees are a fixed % by contract, so even a small gap means something was missed.
    { label: "Franchise fees", value: pct(ratios.franchiseFeesBps), href: "/franchise-fees", note: standout("franchiseFeesBps", "lowest", 10) ?? "Royalty + brand fund ÷ net sales" },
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

  // Only show months from the first one with any activity.
  const firstActive = months.findIndex((m) => m.netSales !== 0n || m.expenses !== 0n);
  const shown = firstActive < 0 ? [] : months.slice(firstActive);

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
        <button
          type="submit"
          className="rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          Ask
        </button>
      </form>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <ReportFilters action="/" scope={scope} mode="range" from={from} to={to} quick={quick} />
        <p className="text-sm text-zinc-500">
          {scope.label} · {periodLabel}
        </p>
      </div>

      <section aria-label="Key numbers" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {moneyTiles.map((t) => (
          <Tile key={t.label} {...t} />
        ))}
      </section>

      <section aria-labelledby="ratios-heading" className="flex flex-col gap-2">
        <h2 id="ratios-heading" className="text-sm font-semibold">
          Costs as a share of sales
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
              <span className="font-normal text-zinc-500">
                {" "}
                · up to {bp.to}, because {monthNow} isn&apos;t finished yet
              </span>
            ) : null}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {budgetTiles.map((t) => (
              <Tile key={t.label} {...t} />
            ))}
          </div>
        </section>
      ) : (
        <p className="text-sm text-zinc-500">
          No budget for this period, so there&apos;s nothing to compare with.{" "}
          <Link href={budgetHref} className="underline">
            Budget vs actual
          </Link>
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-sm font-semibold">Sales and costs by month</h2>
          <p className="mb-3 text-xs text-zinc-500">Up to {longMonth(to)}. Click a month to open its profit &amp; loss.</p>
          {shown.length === 0 ? (
            <p className="text-sm text-zinc-500">No sales or costs recorded yet.</p>
          ) : (
            <GroupedBarChart
              title="Net sales and costs by month"
              seriesNames={["Net sales", "Costs"]}
              format={whole}
              data={shown.map((m) => ({
                label: monthLabel(m.month),
                href: `/reports?entity=${scope.key}&from=${m.month}-01&to=${lastDay(m.month)}`,
                values: [Number(m.netSales) / 100, Number(m.expenses) / 100],
              }))}
            />
          )}
        </section>
        <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-sm font-semibold">Net profit by {byCompany ? "company" : "shop"}</h2>
          <p className="mb-3 text-xs text-zinc-500">{periodLabel}, best first.</p>
          {shopRows.length === 0 ? (
            <p className="text-sm text-zinc-500">No shops set up.</p>
          ) : (
            <BarList rows={shopRows} />
          )}
          {unassigned !== 0n ? (
            <p className="mt-3 text-xs text-zinc-500">
              Whole-company {unassigned < 0n ? "costs" : "profit"} not tied to a shop (e.g. insurance, software):{" "}
              {fmt(unassigned < 0n ? -unassigned : unassigned)}. Included in the total net profit.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}

type TileProps = {
  label: string;
  value: string;
  href: string;
  note?: React.ReactNode;
  negative?: boolean;
  /** Colours the number: green for good news, red for bad (said in words for screen readers too). */
  tone?: "good" | "bad";
};

/** One number on the dashboard, clicking through to the detail behind it. */
function Tile({ label, value, href, note, negative, tone }: TileProps) {
  const color =
    negative || tone === "bad" ? "text-red-700 dark:text-red-400" : tone === "good" ? "text-green-700 dark:text-green-400" : "";
  return (
    <Link
      href={href}
      className="rounded-lg border border-zinc-200 bg-white p-4 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-600"
    >
      <p className="text-sm text-zinc-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>
        {value}
        {tone ? <span className="sr-only">{tone === "good" ? " (better than budget)" : " (worse than budget)"}</span> : null}
      </p>
      <p className="mt-1 text-xs text-zinc-500">{note ?? "\u00a0"}</p>
    </Link>
  );
}

function lastDay(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
