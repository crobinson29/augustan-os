import Link from "next/link";
import { Suspense } from "react";
import { BarList, GroupedBarChart } from "@/components/charts";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { accountTotals, cashOnDate, loadScope, monthlyTotals } from "@/modules/finance/report-data";
import { margin, profitAndLoss, quickPeriods } from "@/modules/finance/reports";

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

async function DashboardView({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { organization } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity) || "all");
  if (!scope) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;

  const today = toDateInput(new Date());
  const [thisMonth, lastMonth] = quickPeriods(new Date());
  const period = one(params.period) === "this" ? thisMonth : lastMonth;
  const byCompany = scope.key === "all";

  const [cash, months, totals] = await Promise.all([
    cashOnDate(scope, today),
    monthlyTotals(scope, today, 6),
    accountTotals({ scope, from: period.from, to: period.to, columns: byCompany ? "entity" : "location", incomeAndExpenseOnly: true }),
  ]);
  const pl = profitAndLoss(totals);
  // The month before the chosen period, for the comparison under each number.
  const previous = months.find((m) => m.month === previousMonthOf(period.from));
  const costs = pl.costOfSales.total + pl.operatingExpenses.total + pl.otherExpenses.total;
  // Only show months from the first one with any activity.
  const firstActive = months.findIndex((m) => m.netSales !== 0n || m.expenses !== 0n);
  const shown = firstActive < 0 ? [] : months.slice(firstActive);

  const cur = scope.currency;
  const fmt = (n: bigint) => formatMoney(money(n, cur));
  const whole = (n: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(n);
  const monthLabel = (m: string) =>
    new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
  const plHref = (extra = "") => `/reports?entity=${scope.key}&from=${period.from}&to=${period.to}${extra}`;
  const change = (now: bigint, before: bigint | undefined, goodWhenUp: boolean) => {
    if (before === undefined || before === 0n) return null;
    const pct = Number(((now - before) * 1000n) / (before < 0n ? -before : before)) / 10;
    const up = pct >= 0;
    const good = up === goodWhenUp;
    return (
      <span className={good ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>
        {up ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}% vs {monthLabel(previous!.month)}
      </span>
    );
  };
  const comparable = period === lastMonth;

  const tiles = [
    { label: "Cash today", value: fmt(cash), href: `/reports/cash-flow?entity=${scope.key}`, note: "Registers, safe and bank" },
    {
      label: "Net sales",
      value: fmt(pl.netSales.total),
      href: plHref(),
      note: comparable ? change(pl.netSales.total, previous?.netSales, true) : null,
    },
    {
      label: "Costs",
      value: fmt(costs),
      href: plHref(),
      note: comparable ? change(costs, previous?.expenses, false) : null,
    },
    {
      label: "Net profit",
      value: fmt(pl.netProfit.total),
      href: plHref(),
      note: (() => {
        const m = margin(pl.netProfit.total, pl.netSales.total);
        return m === null ? null : `${m.toFixed(1)}% margin`;
      })(),
      negative: pl.netProfit.total < 0n,
    },
  ];

  const columns = byCompany
    ? scope.entities.map((e) => ({ id: e.id as string | null, label: e.name }))
    : (scope.locations ?? []).map((l) => ({ id: l.id as string | null, label: l.name }));
  const shopRows = columns
    .map((c) => {
      const profit = pl.netProfit.amounts.get(c.id) ?? 0n;
      const m = margin(profit, pl.netSales.amounts.get(c.id) ?? 0n);
      return {
        key: c.id ?? "none",
        label: c.label,
        value: Number(profit) / 100,
        display: fmt(profit),
        note: m === null ? undefined : `${m.toFixed(1)}% margin`,
        href: byCompany ? `/reports?entity=${c.id}&from=${period.from}&to=${period.to}` : plHref(),
      };
    })
    .sort((a, b) => b.value - a.value);
  const unassigned = byCompany ? 0n : (pl.netProfit.amounts.get(null) ?? 0n);

  const toggle = (key: "last" | "this", label: string) => {
    const active = (key === "this") === (period === thisMonth);
    return (
      <Link
        href={`/?entity=${scope.key}&period=${key}`}
        aria-current={active ? "page" : undefined}
        className={
          active
            ? "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
            : "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        }
      >
        {label}
      </Link>
    );
  };

  return (
    <div className="mt-6 flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        {toggle("last", lastMonth.label)}
        {toggle("this", thisMonth.label)}
        {scope.entities.length > 1 ? (
          <span className="ml-2 flex gap-2 text-sm">
            <Link href={`/?entity=all&period=${period === thisMonth ? "this" : "last"}`} className="underline">
              All companies
            </Link>
            {scope.entities.map((e) => (
              <Link key={e.id} href={`/?entity=${e.id}`} className="underline">
                {e.name}
              </Link>
            ))}
          </span>
        ) : null}
        <span className="ml-auto text-sm text-zinc-500">{scope.label}</span>
      </div>

      <section aria-label="Key numbers" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => (
          <Link
            key={t.label}
            href={t.href}
            className="rounded-lg border border-zinc-200 bg-white p-4 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-600"
          >
            <p className="text-sm text-zinc-500">{t.label}</p>
            <p className={`mt-1 text-2xl font-semibold tabular-nums ${t.negative ? "text-red-700 dark:text-red-400" : ""}`}>
              {t.value}
            </p>
            <p className="mt-1 text-xs text-zinc-500">{t.note ?? "\u00a0"}</p>
          </Link>
        ))}
      </section>

      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-sm font-semibold">Sales and costs by month</h2>
          <p className="mb-3 text-xs text-zinc-500">Click a month to open its profit &amp; loss.</p>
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
          <p className="mb-3 text-xs text-zinc-500">{period.label}, best first.</p>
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

function previousMonthOf(date: string): string {
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

function lastDay(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
