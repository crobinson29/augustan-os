import { Suspense } from "react";
import { CompletenessBadge } from "@/components/completeness-badge";
import { hasRole } from "@/lib/roles";
import { loadCompleteness } from "@/modules/finance/completeness-data";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { accountTotals, cashEntries, loadScope, readPeriod } from "@/modules/finance/report-data";
import { cashFlow, isCashAccount, quickPeriods } from "@/modules/finance/reports";
import { Amount, ReportDownloads, ReportFilters, ReportTabs, ShopViewToggle, ledgerHref, shopColumns } from "../report-parts";

export default function CashFlowPage({ searchParams }: PageProps<"/reports/cash-flow">) {
  return (
    <>
      <PageHeader title="Reports" description="Click any amount to see the transactions behind it." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <CashFlowView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function CashFlowView({ searchParams }: { searchParams: PageProps<"/reports/cash-flow">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity));
  if (!scope) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;

  const quick = quickPeriods(new Date());
  const { from, to } = readPeriod(one(params.from), one(params.to), quick[1]);
  const dayBefore = new Date(parseEntryDate(from)!.getTime() - 86_400_000).toISOString().slice(0, 10);

  const [rows, opening, closing, completeness] = await Promise.all([
    cashEntries(scope, from, to).then(cashFlow),
    accountTotals({ scope, from: null, to: dayBefore, columns: "none" }),
    accountTotals({ scope, from: null, to, columns: "none" }),
    loadCompleteness(scope, from, to),
  ]);
  const cashBalances = (totals: typeof opening) => {
    const byCode = new Map<string, { name: string; amount: bigint }>();
    for (const t of totals) {
      if (!isCashAccount(t.code, t.type)) continue;
      const prev = byCode.get(t.code)?.amount ?? 0n;
      byCode.set(t.code, { name: t.name, amount: prev + t.debit - t.credit });
    }
    return byCode;
  };
  const openingByCode = cashBalances(opening);
  const closingByCode = cashBalances(closing);
  const sumOf = (m: Map<string, { amount: bigint }>) => [...m.values()].reduce((t, v) => t + v.amount, 0n);
  const openingCash = sumOf(openingByCode);
  const closingCash = sumOf(closingByCode);
  const change = rows.reduce((t, r) => t + r.amount, 0n);
  const cur = scope.currency;
  const query = new URLSearchParams({ entity: scope.key, from, to }).toString();
  const cashAccounts = await db.ledgerAccount.findMany({
    where: { entityId: { in: scope.entityIds }, type: "ASSET", code: { startsWith: "10" } },
    select: { code: true },
  });
  const anyCash = cashAccounts.some((a) => isCashAccount(a.code, "ASSET"));
  // By shop: only for one company with shops.
  const byShop = one(params.view) === "shop" && (scope.locations?.length ?? 0) > 0;
  const columns = byShop ? shopColumns(scope.locations ?? [], rows.flatMap((r) => [...r.amounts.keys()])) : [];
  const changeBy = new Map<string | null, bigint>();
  for (const r of rows) for (const [c, v] of r.amounts) changeBy.set(c, (changeBy.get(c) ?? 0n) + v);

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ReportTabs active="cf" query={query} />
      <ReportFilters action="/reports/cash-flow" scope={scope} mode="range" from={from} to={to} quick={quick} />
      <CompletenessBadge result={completeness} notice={{ done: one(params.done), error: one(params.error) }} canMarkClosed={hasRole(role, "ADMIN")} returnTo={`/reports/cash-flow?${query}`} />
      <ReportDownloads report="cf" query={query} />
      {scope.locations?.length ? <ShopViewToggle action="/reports/cash-flow" query={query} byShop={byShop} /> : null}
      {byShop && anyCash ? (
        <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <div className="px-4 pt-4">
            <h2 className="text-lg font-semibold">Where the cash came from and went, by shop</h2>
            <p className="text-sm text-zinc-500">
              {scope.label} · {from} to {to} · each amount counts for the shop it was recorded for
            </p>
          </div>
          <table className="mt-2 w-full text-sm tabular-nums">
            <thead>
              <tr className="text-xs text-zinc-500">
                <th className="px-4 py-2 text-left font-medium" />
                {columns.map((c) => (
                  <th key={c.id ?? "none"} className="py-2 pr-4 text-right font-medium">
                    {c.label}
                  </th>
                ))}
                <th className="py-2 pr-4 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="px-4 py-2 font-medium">Cash at the start ({from})</td>
                <td colSpan={columns.length} />
                <td className="py-2 pr-4 text-right font-medium">
                  <Amount value={openingCash} currency={cur} />
                </td>
              </tr>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-1.5 pl-8">{r.title}</td>
                  {columns.map((c) => (
                    <td key={c.id ?? "none"} className="py-1.5 pr-4 text-right">
                      <Amount value={r.amounts.get(c.id) ?? 0n} currency={cur} />
                    </td>
                  ))}
                  <td className="py-1.5 pr-4 text-right font-medium">
                    <Amount value={r.amount} currency={cur} />
                  </td>
                </tr>
              ))}
              <tr className="border-t-2 border-zinc-300 dark:border-zinc-700">
                <td className="px-4 py-2 font-semibold">Change in cash</td>
                {columns.map((c) => (
                  <td key={c.id ?? "none"} className="py-2 pr-4 text-right">
                    <Amount value={changeBy.get(c.id) ?? 0n} currency={cur} strong />
                  </td>
                ))}
                <td className="py-2 pr-4 text-right">
                  <Amount value={change} currency={cur} strong />
                </td>
              </tr>
              <tr className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="px-4 py-2 font-semibold">Cash at the end ({to})</td>
                <td colSpan={columns.length} />
                <td className="py-2 pr-4 text-right">
                  <Amount value={closingCash} currency={cur} strong />
                </td>
              </tr>
            </tbody>
          </table>
          <p className="px-4 py-3 text-xs text-zinc-500">
            Cash at the start and end is shown for the whole company: the registers and bank accounts aren&apos;t
            split by shop. “No shop” is what was recorded for the whole company (e.g. insurance, loan payments).
          </p>
        </section>
      ) : (
      <section className="max-w-2xl rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="px-4 pt-4">
          <h2 className="text-lg font-semibold">Where the cash came from and went</h2>
          <p className="text-sm text-zinc-500">
            {scope.label} · {from} to {to} · cash means registers, safe and bank accounts (1000–1099)
          </p>
        </div>
        {!anyCash ? (
          <p className="p-4 text-sm text-zinc-500">This chart has no cash accounts numbered 1000–1099.</p>
        ) : (
          <table className="mt-2 w-full text-sm tabular-nums">
            <tbody>
              <tr className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="px-4 py-2 font-medium">Cash at the start ({from})</td>
                <td className="py-2 pr-4 text-right font-medium">
                  <Amount value={openingCash} currency={cur} />
                </td>
              </tr>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-1.5 pl-8">{r.title}</td>
                  <td className="py-1.5 pr-4 text-right">
                    <Amount value={r.amount} currency={cur} />
                  </td>
                </tr>
              ))}
              <tr className="border-t border-zinc-200 dark:border-zinc-800">
                <td className="px-4 py-1.5 pl-8 text-zinc-600 dark:text-zinc-400">Change in cash</td>
                <td className="py-1.5 pr-4 text-right">
                  <Amount value={change} currency={cur} strong />
                </td>
              </tr>
              <tr className="border-t-2 border-zinc-300 dark:border-zinc-700">
                <td className="px-4 py-2 font-semibold">Cash at the end ({to})</td>
                <td className="py-2 pr-4 text-right">
                  <Amount value={closingCash} currency={cur} strong />
                </td>
              </tr>
              {[...closingByCode].map(([code, v]) => (
                <tr key={code} className="text-xs text-zinc-500">
                  <td className="px-4 py-1 pl-8">
                    {code} {v.name}
                  </td>
                  <td className="py-1 pr-4 text-right">
                    <Amount value={v.amount} currency={cur} href={ledgerHref({ scope: scope.key, code, from, to })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      )}
      {openingCash + change !== closingCash ? (
        <p className="text-sm text-red-700">The cash movements don&apos;t add up. This should never happen; please report it.</p>
      ) : null}
    </div>
  );
}
