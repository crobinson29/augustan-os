import { Suspense } from "react";
import { CompletenessBadge } from "@/components/completeness-badge";
import { hasRole } from "@/lib/roles";
import { loadCompleteness } from "@/modules/finance/completeness-data";
import { PageHeader } from "@/components/page-header";
import { requireMember } from "@/lib/session";
import { accountTotals, loadScope, readPeriod } from "@/modules/finance/report-data";
import {
  margin,
  profitAndLoss,
  quickPeriods,
  type ReportSection,
  type Subtotal,
} from "@/modules/finance/reports";
import { Amount, ReportDownloads, ReportFilters, ReportTabs, ledgerHref } from "./report-parts";

export default function ProfitAndLossPage({ searchParams }: PageProps<"/reports">) {
  return (
    <>
      <PageHeader
        title="Reports"
        description="Click any amount to see the transactions behind it."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <ProfitAndLossView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

type Column = { id: string | null; label: string; entity?: string };

async function ProfitAndLossView({ searchParams }: { searchParams: PageProps<"/reports">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity));
  if (!scope) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;

  const quick = quickPeriods(new Date());
  const lastMonth = quick[1];
  const { from, to } = readPeriod(one(params.from), one(params.to), lastMonth);
  const byCompany = scope.key === "all";
  const totals = await accountTotals({
    scope,
    from,
    to,
    columns: byCompany ? "entity" : "location",
    incomeAndExpenseOnly: true,
  });
  const pl = profitAndLoss(totals);
  const completeness = await loadCompleteness(scope, from, to);

  // Columns: each shop (or each company when combined), "No shop" if used, then Total.
  const columns: Column[] = byCompany
    ? scope.entities.map((e) => ({ id: e.id, label: e.name, entity: e.id }))
    : (scope.locations ?? []).map((l) => ({ id: l.id, label: l.name }));
  if (!byCompany && totals.some((t) => t.column === null)) columns.push({ id: null, label: "No shop" });
  const showColumns = columns.length > 1 || (columns.length === 1 && columns[0].id !== null);

  const href = (code: string, column?: Column) =>
    ledgerHref({
      scope: scope.key,
      code,
      from,
      to,
      ...(column
        ? byCompany
          ? { entity: column.entity }
          : { location: column.id }
        : {}),
    });
  const cur = scope.currency;
  const query = new URLSearchParams({ entity: scope.key, from, to }).toString();

  const sectionRows = (s: ReportSection) => {
    if (s.lines.length === 0) return null;
    return (
      <>
        <tr>
          <th colSpan={columns.length + 2} className="px-4 pt-4 pb-1 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            {s.title}
          </th>
        </tr>
        {s.lines.map((line) => (
          <tr key={line.code} className="border-t border-zinc-100 dark:border-zinc-900">
            <td className="px-4 py-1.5">
              <span className="mr-2 font-mono text-xs text-zinc-500">{line.code}</span>
              {line.name}
            </td>
            {showColumns
              ? columns.map((c) => (
                  <td key={c.id ?? "none"} className="py-1.5 pr-4 text-right">
                    <Amount value={line.amounts.get(c.id) ?? 0n} currency={cur} href={href(line.code, c)} />
                  </td>
                ))
              : null}
            <td className="py-1.5 pr-4 text-right">
              <Amount value={line.total} currency={cur} href={href(line.code)} />
            </td>
          </tr>
        ))}
        <tr className="border-t border-zinc-200 dark:border-zinc-800">
          <td className="px-4 py-1.5 text-zinc-600 dark:text-zinc-400">Total {s.title.toLowerCase()}</td>
          {showColumns
            ? columns.map((c) => (
                <td key={c.id ?? "none"} className="py-1.5 pr-4 text-right">
                  <Amount value={s.totals.get(c.id) ?? 0n} currency={cur} />
                </td>
              ))
            : null}
          <td className="py-1.5 pr-4 text-right">
            <Amount value={s.total} currency={cur} />
          </td>
        </tr>
      </>
    );
  };

  const subtotalRow = (s: Subtotal, big?: boolean) => (
    <tr className={`border-t-2 border-zinc-300 dark:border-zinc-700 ${big ? "bg-zinc-50 dark:bg-zinc-900" : ""}`}>
      <td className={`px-4 py-2 font-semibold ${big ? "text-base" : ""}`}>{s.title}</td>
      {showColumns
        ? columns.map((c) => (
            <td key={c.id ?? "none"} className="py-2 pr-4 text-right">
              <Amount value={s.amounts.get(c.id) ?? 0n} currency={cur} strong />
            </td>
          ))
        : null}
      <td className="py-2 pr-4 text-right">
        <Amount value={s.total} currency={cur} strong />
      </td>
    </tr>
  );

  const pct = (p: number | null) => (p === null ? "–" : `${p.toFixed(1)}%`);
  const empty = totals.length === 0;

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ReportTabs active="pl" query={query} />
      <ReportFilters action="/reports" scope={scope} mode="range" from={from} to={to} quick={quick} />
      <CompletenessBadge result={completeness} notice={{ done: one(params.done), error: one(params.error) }} canMarkClosed={hasRole(role, "ADMIN")} returnTo={`/reports?${query}`} />
      <ReportDownloads report="pl" query={query} />
      <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="px-4 pt-4">
          <h2 className="text-lg font-semibold">Profit &amp; loss</h2>
          <p className="text-sm text-zinc-500">
            {scope.label} · {from} to {to}
            {showColumns && !byCompany ? " · by shop" : ""}
          </p>
        </div>
        {empty ? (
          <p className="p-4 text-sm text-zinc-500">No income or expenses recorded in this period.</p>
        ) : (
          <table className="mt-2 w-full min-w-max text-sm tabular-nums">
            <thead className="text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-2 text-left font-medium">Account</th>
                {showColumns
                  ? columns.map((c) => (
                      <th key={c.id ?? "none"} className="py-2 pr-4 text-right font-medium">
                        {c.label}
                      </th>
                    ))
                  : null}
                <th className="py-2 pr-4 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {sectionRows(pl.revenue)}
              {sectionRows(pl.contraRevenue)}
              {subtotalRow(pl.netSales)}
              {sectionRows(pl.costOfSales)}
              {subtotalRow(pl.grossProfit)}
              {sectionRows(pl.operatingExpenses)}
              {subtotalRow(pl.operatingProfit)}
              {sectionRows(pl.otherIncome)}
              {sectionRows(pl.otherExpenses)}
              {subtotalRow(pl.netProfit, true)}
              <tr>
                <td className="px-4 py-2 text-xs text-zinc-500">Profit margin (net profit ÷ net sales)</td>
                {showColumns
                  ? columns.map((c) => (
                      <td key={c.id ?? "none"} className="py-2 pr-4 text-right text-xs text-zinc-600 dark:text-zinc-400">
                        {pct(margin(pl.netProfit.amounts.get(c.id) ?? 0n, pl.netSales.amounts.get(c.id) ?? 0n))}
                      </td>
                    ))
                  : null}
                <td className="py-2 pr-4 text-right text-xs text-zinc-600 dark:text-zinc-400">
                  {pct(margin(pl.netProfit.total, pl.netSales.total))}
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </section>
      {!byCompany && columns.some((c) => c.id === null) ? (
        <p className="text-xs text-zinc-500">
          “No shop” holds costs recorded for the whole company (e.g. insurance, software). They are
          included in the total but not shared out between shops.
        </p>
      ) : null}
    </div>
  );
}
