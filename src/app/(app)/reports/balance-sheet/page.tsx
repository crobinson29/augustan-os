import Link from "next/link";
import { Suspense } from "react";
import { CompletenessBadge } from "@/components/completeness-badge";
import { hasRole } from "@/lib/roles";
import { loadCompleteness } from "@/modules/finance/completeness-data";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/page-header";
import { requireMember } from "@/lib/session";
import { parseEntryDate, toDateInput } from "@/modules/finance/journal";
import { accountTotals, loadScope, readPeriod } from "@/modules/finance/report-data";
import { balanceSheet, quickPeriods, type ReportSection, type Subtotal } from "@/modules/finance/reports";
import { Amount, ReportDownloads, ReportFilters, ReportTabs, ShopViewToggle, ledgerHref, shopColumns } from "../report-parts";

export default function BalanceSheetPage({ searchParams }: PageProps<"/reports/balance-sheet">) {
  return (
    <>
      <PageHeader title="Reports" description="Click any amount to see the transactions behind it." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <BalanceSheetView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function BalanceSheetView({ searchParams }: { searchParams: PageProps<"/reports/balance-sheet">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity));
  if (!scope) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;

  const today = toDateInput(new Date());
  const lastMonth = quickPeriods(new Date())[1];
  const { to } = readPeriod(one(params.to), one(params.to), { from: today, to: today });
  const quick = [
    { key: "today", from: to, to: today, label: "Today" },
    { key: "end-last", from: lastMonth.to, to: lastMonth.to, label: `End of ${lastMonth.label}` },
  ];
  // By shop: only for one company with shops (combined companies share no shops).
  const byShop = one(params.view) === "shop" && (scope.locations?.length ?? 0) > 0;
  const [totals, openingCount, closes] = await Promise.all([
    accountTotals({ scope, from: null, to, columns: byShop ? "location" : "none" }),
    db.journalEntry.count({ where: { entityId: { in: scope.entityIds }, kind: "OPENING_BALANCE", reversedBy: null } }),
    // The latest year-end close on or before this date, per company.
    db.yearEndClose.groupBy({
      by: ["entityId"],
      where: { entityId: { in: scope.entityIds }, reopenedAt: null, closedThrough: { lt: parseEntryDate(to)! } },
      _max: { closedThrough: true },
    }),
  ]);
  // "Profit not yet closed" counts from the day after the last close (the earliest one
  // when several companies are combined), or from the beginning.
  const lastClose =
    closes.length === scope.entityIds.length && closes.length > 0
      ? closes.map((c) => c._max.closedThrough!).reduce((a, b) => (a < b ? a : b))
      : null;
  const profitFrom = lastClose ? toDateInput(new Date(lastClose.getTime() + 86_400_000)) : "2000-01-01";
  const bs = balanceSheet(totals, { byColumn: byShop });
  // Checked for the month the date falls in.
  const completeness = await loadCompleteness(scope, `${to.slice(0, 7)}-01`, to);
  const cur = scope.currency;
  const query = new URLSearchParams({ entity: scope.key, from: one(params.from) || lastMonth.from, to }).toString();
  const viewQuery = new URLSearchParams({ entity: scope.key, to }).toString();
  const toggle = scope.locations?.length ? <ShopViewToggle action="/reports/balance-sheet" query={viewQuery} byShop={byShop} /> : null;

  const sectionRows = (s: ReportSection) =>
    s.lines.length === 0 ? null : (
      <>
        <tr>
          <th colSpan={2} className="px-4 pt-3 pb-1 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            {s.title}
          </th>
        </tr>
        {s.lines.map((l) => (
          <tr key={l.code} className="border-t border-zinc-100 dark:border-zinc-900">
            <td className="px-4 py-1.5">
              <span className="mr-2 font-mono text-xs text-zinc-500">{l.code}</span>
              {l.name}
            </td>
            <td className="py-1.5 pr-4 text-right">
              <Amount value={l.total} currency={cur} href={ledgerHref({ scope: scope.key, code: l.code, to })} />
            </td>
          </tr>
        ))}
      </>
    );
  const totalRow = (s: Subtotal) => (
    <tr className="border-t-2 border-zinc-300 dark:border-zinc-700">
      <td className="px-4 py-2 font-semibold">{s.title}</td>
      <td className="py-2 pr-4 text-right">
        <Amount value={s.total} currency={cur} strong />
      </td>
    </tr>
  );

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ReportTabs active="bs" query={query} />
      <ReportFilters action="/reports/balance-sheet" scope={scope} mode="date" to={to} quick={quick} />
      <CompletenessBadge result={completeness} notice={{ done: one(params.done), error: one(params.error) }} canMarkClosed={hasRole(role, "ADMIN")} returnTo={`/reports/balance-sheet?${viewQuery}`} />
      <ReportDownloads report="bs" query={viewQuery} />
      {toggle}
      {byShop ? (
        <ByShopSheet
          bs={bs}
          columns={shopColumns(scope.locations ?? [], totals.map((t) => t.column))}
          currency={cur}
          scopeKey={scope.key}
          to={to}
          label={scope.label}
          profitFrom={profitFrom}
        />
      ) : (
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <div className="px-4 pt-4">
            <h2 className="text-lg font-semibold">What the business owns</h2>
            <p className="text-sm text-zinc-500">
              {scope.label} · on {to}
            </p>
          </div>
          <table className="mt-2 w-full text-sm tabular-nums">
            <tbody>
              {sectionRows(bs.currentAssets)}
              {sectionRows(bs.fixedAssets)}
              {sectionRows(bs.otherAssets)}
              {totalRow(bs.totalAssets)}
            </tbody>
          </table>
        </section>
        <section className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <div className="px-4 pt-4">
            <h2 className="text-lg font-semibold">What it owes, and the owners&apos; share</h2>
            <p className="text-sm text-zinc-500">Liabilities and equity</p>
          </div>
          <table className="mt-2 w-full text-sm tabular-nums">
            <tbody>
              {sectionRows(bs.currentLiabilities)}
              {sectionRows(bs.longTermLiabilities)}
              {totalRow(bs.totalLiabilities)}
              {sectionRows(bs.equity)}
              <tr className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="px-4 py-1.5">
                  Profit not yet closed
                  <span className="block text-xs text-zinc-500">
                    {lastClose
                      ? `Profit since the year-end close on ${toDateInput(lastClose)}.`
                      : "All profit to date; moved to retained earnings by a year-end close."}
                  </span>
                </td>
                <td className="py-1.5 pr-4 text-right">
                  <Amount value={bs.unclosedProfit} currency={cur} href={`/reports?entity=${scope.key}&from=${profitFrom}&to=${to}`} />
                </td>
              </tr>
              {totalRow(bs.totalEquity)}
              {totalRow(bs.totalLiabilitiesAndEquity)}
            </tbody>
          </table>
        </section>
      </div>
      )}
      <p className={`text-sm ${bs.difference === 0n ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
        {bs.difference === 0n
          ? "✓ Balanced: what the business owns equals what it owes plus the owners' share."
          : "These don't balance. This should never happen; please report it."}
      </p>
      {openingCount < scope.entityIds.length ? (
        <p className="text-xs text-zinc-500">
          {scope.entityIds.length > 1 ? "Some companies have" : "This company has"} no opening balances yet, so
          balances only count what was recorded in Augustan. Add them in{" "}
          <Link href={`/accounts/opening-balances?entity=${scope.entityIds[0]}`} className="underline">
            Chart of accounts → Opening balances
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}

/** The balance sheet with one column per shop, "No shop" and the total. */
function ByShopSheet({
  bs,
  columns,
  currency,
  scopeKey,
  to,
  label,
  profitFrom,
}: {
  bs: ReturnType<typeof balanceSheet>;
  columns: { id: string | null; label: string }[];
  currency: string;
  scopeKey: string;
  to: string;
  label: string;
  profitFrom: string;
}) {
  const span = columns.length + 2;
  const cells = (amounts: Map<string | null, bigint>, href?: (c: string | null) => string, strong?: boolean) =>
    columns.map((c) => (
      <td key={c.id ?? "none"} className="py-1.5 pr-4 text-right">
        <Amount value={amounts.get(c.id) ?? 0n} currency={currency} href={href?.(c.id)} strong={strong} />
      </td>
    ));
  const heading = (title: string) => (
    <tr>
      <th colSpan={span} className="px-4 pt-3 pb-1 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        {title}
      </th>
    </tr>
  );
  const sectionRows = (s: ReportSection) =>
    s.lines.length === 0 ? null : (
      <>
        {heading(s.title)}
        {s.lines.map((l) => (
          <tr key={l.code} className="border-t border-zinc-100 dark:border-zinc-900">
            <td className="px-4 py-1.5 whitespace-nowrap">
              <span className="mr-2 font-mono text-xs text-zinc-500">{l.code}</span>
              {l.name}
            </td>
            {cells(l.amounts, (c) => ledgerHref({ scope: scopeKey, code: l.code, to, location: c }))}
            <td className="py-1.5 pr-4 text-right font-medium">
              <Amount value={l.total} currency={currency} href={ledgerHref({ scope: scopeKey, code: l.code, to })} />
            </td>
          </tr>
        ))}
      </>
    );
  const totalRow = (s: Subtotal) => (
    <tr className="border-t-2 border-zinc-300 dark:border-zinc-700">
      <td className="px-4 py-2 font-semibold">{s.title}</td>
      {cells(s.amounts, undefined, true)}
      <td className="py-2 pr-4 text-right">
        <Amount value={s.total} currency={currency} strong />
      </td>
    </tr>
  );
  return (
    <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
      <div className="px-4 pt-4">
        <h2 className="text-lg font-semibold">Balance sheet by shop</h2>
        <p className="text-sm text-zinc-500">
          {label} · on {to}
        </p>
      </div>
      <table className="mt-2 w-full text-sm tabular-nums">
        <thead>
          <tr className="text-xs text-zinc-500">
            <th className="px-4 py-2 text-left font-medium">Account</th>
            {columns.map((c) => (
              <th key={c.id ?? "none"} className="py-2 pr-4 text-right font-medium">
                {c.label}
              </th>
            ))}
            <th className="py-2 pr-4 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {sectionRows(bs.currentAssets)}
          {sectionRows(bs.fixedAssets)}
          {sectionRows(bs.otherAssets)}
          {totalRow(bs.totalAssets)}
          {sectionRows(bs.currentLiabilities)}
          {sectionRows(bs.longTermLiabilities)}
          {totalRow(bs.totalLiabilities)}
          {sectionRows(bs.equity)}
          <tr className="border-t border-zinc-100 dark:border-zinc-900">
            <td className="px-4 py-1.5">Profit not yet closed</td>
            {columns.map((c) => (
              <td key={c.id ?? "none"} className="py-1.5 pr-4 text-right">
                <Amount
                  value={bs.unclosedProfitBy.get(c.id) ?? 0n}
                  currency={currency}
                  href={`/reports?entity=${scopeKey}&from=${profitFrom}&to=${to}`}
                />
              </td>
            ))}
            <td className="py-1.5 pr-4 text-right font-medium">
              <Amount value={bs.unclosedProfit} currency={currency} />
            </td>
          </tr>
          {bs.sharedBy.size > 0 ? (
          <tr className="border-t border-zinc-100 dark:border-zinc-900">
            <td className="px-4 py-1.5">
              Shared with the rest of the business
              <span className="block max-w-xs text-xs text-zinc-500">
                What balances each column: e.g. a shop&apos;s sales banked in a company account. Adds up to zero.
              </span>
            </td>
            {cells(bs.sharedBy)}
            <td className="py-1.5 pr-4 text-right font-medium">
              <Amount value={0n} currency={currency} />
            </td>
          </tr>
          ) : null}
          {totalRow(bs.totalEquity)}
          {totalRow(bs.totalLiabilitiesAndEquity)}
        </tbody>
      </table>
      <p className="px-4 py-3 text-xs text-zinc-500">
        Each amount counts for the shop it was recorded for. “No shop” is what was recorded for the whole company
        (loans, owners&apos; money, transfers, card payments), so it can be negative: e.g. sales banked at each shop
        and bills paid from the company account. Tag lines with a shop on the transaction to move them.
      </p>
    </section>
  );
}
