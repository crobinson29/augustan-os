import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { accountGroupLabels } from "@/modules/finance/accounts";
import { formatBps, ratioBps } from "@/modules/finance/calculators";
import { expenseReport, type ExpenseRow } from "@/modules/finance/expenses";
import { accountTotals, loadScope, readPeriod } from "@/modules/finance/report-data";
import { profitAndLoss, quickPeriods } from "@/modules/finance/reports";
import { Amount, ReportFilters, ledgerHref } from "../../reports/report-parts";
import { AccountTabs } from "../account-tabs";
import { setAccountArchived } from "../actions";

export default function ExpensesPage({ searchParams }: PageProps<"/accounts/expenses">) {
  return (
    <>
      <PageHeader
        title="Chart of accounts"
        description="Every expense account, with what was spent on each. Click any amount to see the transactions behind it."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <ExpensesView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

type Column = { id: string | null; label: string; entity?: string };

async function ExpensesView({ searchParams }: { searchParams: PageProps<"/accounts/expenses">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity));
  if (!scope) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;

  const quick = quickPeriods(new Date());
  const { from, to } = readPeriod(one(params.from), one(params.to), quick[1]);
  const byCompany = scope.key === "all";
  const showArchived = one(params.archived) === "1";
  const canEdit = hasRole(role, "ADMIN") && !byCompany;

  const [totals, accounts] = await Promise.all([
    accountTotals({ scope, from, to, columns: byCompany ? "entity" : "location", incomeAndExpenseOnly: true }),
    db.ledgerAccount.findMany({
      where: { entityId: { in: scope.entityIds }, type: "EXPENSE" },
      select: { id: true, code: true, name: true, group: true, archivedAt: true, isSystem: true },
      orderBy: { code: "asc" },
    }),
  ]);
  const report = expenseReport(
    accounts.map((a) => ({ id: a.id, code: a.code, name: a.name, group: a.group, archived: a.archivedAt !== null, isSystem: a.isSystem })),
    totals,
    { showArchived, oneCompany: !byCompany },
  );
  const netSales = profitAndLoss(totals).netSales;

  // Columns: each shop (or each company when combined), "No shop" if used, then Total.
  const columns: Column[] = byCompany
    ? scope.entities.map((e) => ({ id: e.id, label: e.name, entity: e.id }))
    : (scope.locations ?? []).map((l) => ({ id: l.id, label: l.name }));
  if (!byCompany && totals.some((t) => t.column === null && t.type === "EXPENSE")) columns.push({ id: null, label: "No shop" });
  const showColumns = columns.length > 1 || (columns.length === 1 && columns[0].id !== null);

  const href = (code: string, column?: Column) =>
    ledgerHref({
      scope: scope.key,
      code,
      from,
      to,
      ...(column ? (byCompany ? { entity: column.entity } : { location: column.id }) : {}),
    });
  const cur = scope.currency;
  const share = (amount: bigint) => {
    const bps = ratioBps(amount, netSales.total);
    return bps === null ? "–" : formatBps(bps);
  };
  const toggleArchived = `/accounts/expenses?${new URLSearchParams({ entity: scope.key, from, to, ...(showArchived ? {} : { archived: "1" }) })}`;
  // Account, the shop columns, Total, % of sales and the Edit links.
  const width = 1 + (showColumns ? columns.length : 0) + 2 + (canEdit ? 1 : 0);

  const row = (r: ExpenseRow) => (
    <tr key={r.code} className={`border-t border-line ${r.account?.archived ? "text-muted" : ""}`}>
      <td className="px-4 py-1.5">
        <span className="mr-2 font-mono text-xs text-muted">{r.code}</span>
        {r.name}
        {r.account?.archived ? <span className="ml-2 rounded bg-page px-1.5 py-0.5 text-xs text-muted">archived</span> : null}
      </td>
      {showColumns
        ? columns.map((c) => (
            <td key={c.id ?? "none"} className="py-1.5 pr-4 text-right">
              <Amount value={r.amounts.get(c.id) ?? 0n} currency={cur} href={href(r.code, c)} />
            </td>
          ))
        : null}
      <td className="py-1.5 pr-4 text-right">
        <Amount value={r.total} currency={cur} href={href(r.code)} />
      </td>
      <td className="py-1.5 pr-4 text-right text-xs text-muted">{r.total === 0n ? "–" : share(r.total)}</td>
      {canEdit ? (
        <td className="py-1.5 pr-4 text-right text-xs whitespace-nowrap">
          {r.account ? (
            <>
              <Link href={`/accounts/${r.account.id}`} className="text-accent hover:underline" aria-label={`Edit ${r.code} ${r.name}`}>
                Edit
              </Link>
              {!r.account.isSystem || r.account.archived ? (
                <form action={setAccountArchived} className="ml-3 inline">
                  <input type="hidden" name="accountId" value={r.account.id} />
                  <input type="hidden" name="archive" value={r.account.archived ? "false" : "true"} />
                  <button type="submit" className="text-accent hover:underline" aria-label={`${r.account.archived ? "Restore" : "Archive"} ${r.code} ${r.name}`}>
                    {r.account.archived ? "Restore" : "Archive"}
                  </button>
                </form>
              ) : null}
            </>
          ) : null}
        </td>
      ) : null}
    </tr>
  );

  const totalCells = (amounts: Map<string | null, bigint>, total: bigint) => (
    <>
      {showColumns
        ? columns.map((c) => (
            <td key={c.id ?? "none"} className="py-1.5 pr-4 text-right">
              <Amount value={amounts.get(c.id) ?? 0n} currency={cur} strong />
            </td>
          ))
        : null}
      <td className="py-1.5 pr-4 text-right">
        <Amount value={total} currency={cur} strong />
      </td>
      <td className="py-1.5 pr-4 text-right text-xs text-muted">{share(total)}</td>
      {canEdit ? <td /> : null}
    </>
  );

  return (
    <div className="mt-6 flex flex-col gap-4">
      <AccountTabs active="expenses" entity={scope.key} />
      <ReportFilters action="/accounts/expenses" scope={scope} mode="range" from={from} to={to} quick={quick} />
      <section className="overflow-x-auto rounded-[10px] border border-line bg-panel">
        <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-4">
          <div>
            <h2 className="text-lg font-semibold">Expenses</h2>
            <p className="text-sm text-muted">
              {scope.label} · {from} to {to}
              {showColumns && !byCompany ? " · by shop" : ""} · every expense account, with what was spent
            </p>
          </div>
          <p className="flex gap-4 text-sm">
            {canEdit ? (
              <Link href={`/accounts?entity=${scope.key}#add-account`} className="text-accent hover:underline">
                Add an expense account
              </Link>
            ) : null}
            <Link href={toggleArchived} className="text-accent hover:underline">
              {showArchived ? "Hide archived accounts" : "Show archived accounts"}
            </Link>
          </p>
        </div>
        {report.sections.length === 0 ? (
          <p className="p-4 text-sm text-muted">No expense accounts yet.</p>
        ) : (
          <table className="mt-2 w-full min-w-max text-sm tabular-nums">
            <thead className="text-xs text-muted">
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
                <th className="py-2 pr-4 text-right font-medium" title="Share of net sales">
                  % of sales
                </th>
                {canEdit ? (
                  <th className="py-2 pr-4 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {report.sections.map((s) => (
                <SectionRows key={s.group} title={accountGroupLabels[s.group]} width={width}>
                  {s.rows.map(row)}
                  <tr className="border-t border-line">
                    <td className="px-4 py-1.5 text-muted">Total {accountGroupLabels[s.group].toLowerCase()}</td>
                    {totalCells(s.totals, s.total)}
                  </tr>
                </SectionRows>
              ))}
              <tr className="border-t-2 border-line bg-page/60">
                <td className="px-4 py-2 text-base font-semibold">Total expenses</td>
                {totalCells(report.totals, report.total)}
              </tr>
            </tbody>
          </table>
        )}
      </section>
      <p className="text-xs text-muted">
        % of sales is each cost divided by net sales for the same period ({netSales.total === 0n ? "no sales recorded" : <Amount value={netSales.total} currency={cur} />}).
        {!byCompany && columns.some((c) => c.id === null)
          ? " “No shop” holds costs recorded for the whole company (e.g. insurance, software)."
          : ""}
      </p>
    </div>
  );
}

function SectionRows({ title, width, children }: { title: string; width: number; children: React.ReactNode }) {
  return (
    <>
      <tr>
        <th colSpan={width} className="px-4 pt-4 pb-1 text-left text-xs font-semibold tracking-wide text-muted uppercase">
          {title}
        </th>
      </tr>
      {children}
    </>
  );
}
