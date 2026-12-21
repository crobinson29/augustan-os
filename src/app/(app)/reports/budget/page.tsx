import Link from "next/link";
import { Suspense } from "react";
import { CompletenessBadge } from "@/components/completeness-badge";
import { loadCompleteness } from "@/modules/finance/completeness-data";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { budgetAmountsFor } from "@/modules/finance/budget-data";
import {
  biggestMisses,
  budgetForPeriod,
  budgetVsActual,
  describeMiss,
  monthsInPeriod,
  type BudgetSection,
  type Variance,
} from "@/modules/finance/budgets";
import { formatBps } from "@/modules/finance/calculators";
import { accountTotals, loadScope, readPeriod } from "@/modules/finance/report-data";
import { quickPeriods } from "@/modules/finance/reports";
import { Amount, ReportDownloads, ReportFilters, ReportTabs, ledgerHref } from "../report-parts";

export default function BudgetVsActualPage({ searchParams }: PageProps<"/reports/budget">) {
  return (
    <>
      <PageHeader title="Reports" description="Click any actual amount to see the transactions behind it." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <BudgetView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function BudgetView({ searchParams }: { searchParams: PageProps<"/reports/budget">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity));
  if (!scope) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;

  const quick = quickPeriods(new Date());
  const { from, to } = readPeriod(one(params.from), one(params.to), quick[1]);

  // Shop filter (one company only): "" all, "none" not tied to a shop, or a shop id.
  const shops = scope.locations ?? [];
  const asked = one(params.shop);
  const shopValue = asked === "none" || shops.some((s) => s.id === asked) ? asked : "";
  const shop: string | null | undefined = shopValue === "" ? undefined : shopValue === "none" ? null : shopValue;
  const shopLabel = shopValue === "" ? "All shops" : shopValue === "none" ? "Whole company (no shop)" : shops.find((s) => s.id === shopValue)!.name;

  const [amounts, actual, completeness] = await Promise.all([
    budgetAmountsFor({ entityIds: scope.entityIds, from, to, shop }),
    accountTotals({ scope, from, to, columns: "none", incomeAndExpenseOnly: true, locationId: shop }),
    loadCompleteness(scope, from, to),
  ]);
  const report = budgetVsActual(budgetForPeriod(amounts, from, to), actual);
  const misses = biggestMisses(report);
  const partMonths = monthsInPeriod(from, to).some((m) => m.days !== m.of);

  const cur = scope.currency;
  const fmt = (v: bigint) => formatMoney(money(v, cur));
  const signed = (v: bigint) => (v > 0n ? `+${fmt(v)}` : fmt(v));
  const query = new URLSearchParams({ entity: scope.key, from, to }).toString();
  const href = (code: string) => ledgerHref({ scope: scope.key, code, from, to, ...(shop !== undefined ? { location: shop } : {}) });
  const single = scope.key !== "all";
  const canEdit = single && hasRole(role, "ADMIN");
  const editHref = `/reports/budget/edit?${new URLSearchParams({
    entity: scope.key,
    year: from.slice(0, 4),
    ...(shop !== undefined ? { shop: shop ?? "company" } : {}),
  })}`;

  const tone = (v: Variance) =>
    v.favorable === true
      ? "text-green-700 dark:text-green-400"
      : v.favorable === false
        ? "text-red-700 dark:text-red-400"
        : "text-zinc-500";
  const verdict = (v: Variance) => (v.favorable === true ? "better than budget" : v.favorable === false ? "worse than budget" : "on budget");
  const cells = (v: Variance, code?: string, strong = false) => (
    <>
      <td className="py-1.5 pr-4 text-right">
        <Amount value={v.budget} currency={cur} strong={strong} />
      </td>
      <td className="py-1.5 pr-4 text-right">
        <Amount value={v.actual} currency={cur} href={code ? href(code) : undefined} strong={strong} />
      </td>
      <td className={`py-1.5 pr-4 text-right ${tone(v)} ${strong ? "font-semibold" : ""}`}>
        {v.difference === 0n ? "–" : signed(v.difference)}
        <span className="sr-only"> ({verdict(v)})</span>
      </td>
      <td className={`py-1.5 pr-4 text-right ${tone(v)}`}>
        {v.differenceBps === null ? (v.budget === 0n && v.actual !== 0n ? "no budget" : "–") : `${v.differenceBps > 0 ? "+" : ""}${formatBps(v.differenceBps)}`}
      </td>
    </>
  );
  const sectionRows = (s: BudgetSection) =>
    s.rows.length === 0 ? null : (
      <>
        <tr>
          <th colSpan={5} className="px-4 pt-4 pb-1 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            {s.title}
          </th>
        </tr>
        {s.rows.map((r) => (
          <tr key={r.code} className="border-t border-zinc-100 dark:border-zinc-900">
            <td className="px-4 py-1.5">
              <span className="mr-2 font-mono text-xs text-zinc-500">{r.code}</span>
              {r.name}
            </td>
            {cells(r, r.code)}
          </tr>
        ))}
        <tr className="border-t border-zinc-200 dark:border-zinc-800">
          <td className="px-4 py-1.5 text-zinc-600 dark:text-zinc-400">Total {s.title.toLowerCase()}</td>
          {cells(s.total)}
        </tr>
      </>
    );
  const subtotalRow = (title: string, v: Variance, big = false) => (
    <tr className={`border-t-2 border-zinc-300 dark:border-zinc-700 ${big ? "bg-zinc-50 dark:bg-zinc-900" : ""}`}>
      <td className={`px-4 py-2 font-semibold ${big ? "text-base" : ""}`}>{title}</td>
      {cells(v, undefined, true)}
    </tr>
  );
  const tile = (title: string, v: Variance) => (
    <div className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <p className="text-xs text-zinc-500">{title}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{fmt(v.actual)}</p>
      <p className="text-xs text-zinc-500 tabular-nums">Budget {fmt(v.budget)}</p>
      <p className={`mt-1 text-sm tabular-nums ${tone(v)}`}>
        {v.difference === 0n ? "On budget" : `${signed(v.difference)}${v.differenceBps !== null ? ` (${v.differenceBps > 0 ? "+" : ""}${formatBps(v.differenceBps)})` : ""}`}
        <span className="sr-only"> {verdict(v)}</span>
      </p>
    </div>
  );

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ReportTabs active="budget" query={query} />
      <ReportFilters
        action="/reports/budget"
        scope={scope}
        mode="range"
        from={from}
        to={to}
        quick={quick}
        shop={single ? { value: shopValue, options: shops } : undefined}
      />
      <CompletenessBadge result={completeness} notice={{ done: one(params.done), error: one(params.error) }} canMarkClosed={hasRole(role, "ADMIN")} returnTo={`/reports/budget?${query}`} />
      <ReportDownloads report="budget" query={`${query}${shopValue ? `&shop=${shopValue}` : ""}`} />

      {!report.hasBudget ? (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          No budget for {shopLabel.toLowerCase() === "all shops" ? "this period" : `${shopLabel} in this period`}, so every
          actual shows as “no budget”.{" "}
          {canEdit ? (
            <Link href={editHref} className="underline">
              Set up the {from.slice(0, 4)} budget
            </Link>
          ) : single ? (
            "An admin or owner can set one up."
          ) : (
            "Budgets are set per company: choose one company above."
          )}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {tile("Net sales", report.netSales)}
          {tile("Gross profit", report.grossProfit)}
          {tile("Net profit", report.netProfit)}
        </div>
      )}

      {report.hasBudget && misses.length > 0 ? (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-sm font-semibold">Biggest misses</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {misses.map((m) => (
              <li key={m.code} className="flex flex-wrap gap-x-2">
                <Link href={href(m.code)} className="underline-offset-2 hover:underline">
                  <span className="mr-1 font-mono text-xs text-zinc-500">{m.code}</span>
                  {m.name}
                </Link>
                <span className="text-red-700 tabular-nums dark:text-red-400">
                  {describeMiss(m, fmt)}
                  {m.differenceBps !== null ? ` (${m.differenceBps > 0 ? "+" : ""}${formatBps(m.differenceBps)})` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-4">
          <div>
            <h2 className="text-lg font-semibold">Budget vs actual</h2>
            <p className="text-sm text-zinc-500">
              {scope.label} · {single ? `${shopLabel} · ` : ""}
              {from} to {to}
            </p>
          </div>
          {canEdit ? (
            <Link href={editHref} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
              Edit budget
            </Link>
          ) : null}
        </div>
        <table className="mt-2 w-full min-w-max text-sm tabular-nums">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Account</th>
              <th className="py-2 pr-4 text-right font-medium">Budget</th>
              <th className="py-2 pr-4 text-right font-medium">Actual</th>
              <th className="py-2 pr-4 text-right font-medium">Difference</th>
              <th className="py-2 pr-4 text-right font-medium">vs budget</th>
            </tr>
          </thead>
          <tbody>
            {sectionRows(report.revenue)}
            {sectionRows(report.contraRevenue)}
            {subtotalRow("Net sales", report.netSales)}
            {sectionRows(report.costOfSales)}
            {subtotalRow("Gross profit", report.grossProfit)}
            {sectionRows(report.operatingExpenses)}
            {subtotalRow("Operating profit", report.operatingProfit)}
            {sectionRows(report.otherIncome)}
            {sectionRows(report.otherExpenses)}
            {subtotalRow("Net profit", report.netProfit, true)}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-zinc-500">
        Green is better than budget (more sales, lower costs); red is worse.
        {partMonths ? " The period covers part of a month, so that month's budget is counted by days (e.g. 10 of 31 days = 10/31 of it)." : ""}
        {shopValue === "" && single ? " “All shops” includes the whole-company budget and costs not tied to a shop." : ""}
      </p>
    </div>
  );
}
