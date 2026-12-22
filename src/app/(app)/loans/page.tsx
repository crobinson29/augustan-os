import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { GroupTabs } from "@/components/group-tabs";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { loanList } from "@/modules/finance/loan-data";
import { creditLineList } from "@/modules/finance/credit-line-data";
import { available } from "@/modules/finance/credit-lines";
import { formatRateMilli } from "@/modules/finance/loans";
import { card, one } from "../inventory/shared";

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function Page({ searchParams }: PageProps<"/loans">) {
  return (
    <>
      <PageHeader title="Loans" description="What the business owes on each loan, its payment schedule, and recording each payment in the books." />
      <GroupTabs group="banking" active="loans" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Loans searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Loans({ searchParams }: { searchParams: PageProps<"/loans">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, currency: true } });
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const today = new Date().toISOString().slice(0, 10);
  const [loans, lines] = await Promise.all([loanList(organization.id, entity.id, today), creditLineList(organization.id, entity.id)]);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const active = loans.filter((l) => !l.loan.archivedAt);
  const total = active.reduce((s, l) => s + l.owed, 0n);

  return (
    <div className="mt-6 flex flex-col gap-4">
      {entities.length > 1 && (
        <nav aria-label="Company" className="flex flex-wrap gap-2 text-sm">
          {entities.map((e) => (
            <Link
              key={e.id}
              href={`/loans?entity=${e.id}`}
              aria-current={e.id === entity.id ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${e.id === entity.id ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
            >
              {e.name}
            </Link>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          {active.length === 0 ? "No loans yet." : (
            <>
              Owed on {active.length} loan{active.length === 1 ? "" : "s"}: <span className="font-semibold">{fmt(total)}</span> (per the payment schedules)
            </>
          )}
        </p>
        {hasRole(role, "ADMIN") && (
          <Link href={`/loans/new?entity=${entity.id}`} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">
            Add a loan
          </Link>
        )}
      </div>
      {loans.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Loan</th>
                <th className="px-4 py-2 font-medium">Rate</th>
                <th className="px-4 py-2 text-right font-medium">Owed</th>
                <th className="px-4 py-2 font-medium">Next payment</th>
                <th className="px-4 py-2 font-medium">Payments in the books</th>
              </tr>
            </thead>
            <tbody>
              {loans.map(({ loan, rows, paid, owed, next, late }) => (
                <tr key={loan.id} className="border-t border-zinc-200 dark:border-zinc-800">
                  <td className="px-4 py-2">
                    <Link href={`/loans/${loan.id}`} className="font-medium text-accent hover:underline">
                      {loan.name}
                    </Link>
                    {loan.lender ? <span className="ml-2 text-zinc-500">{loan.lender}</span> : null}
                    {loan.archivedAt ? <span className="ml-2 text-zinc-500">(archived)</span> : null}
                  </td>
                  <td className="px-4 py-2">{formatRateMilli(loan.rateMilli)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(owed)}</td>
                  <td className="px-4 py-2">{next ? `${fmt(next.payment)} on ${shortDate(next.date)}` : "Paid off"}</td>
                  <td className="px-4 py-2">
                    {paid.size} of {rows.length}
                    {late > 0 && !loan.archivedAt ? <span className="ml-2 text-bad">{late} past due not recorded</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">Lines of credit</h2>
        {hasRole(role, "ADMIN") && (
          <Link href={`/loans/credit/new?entity=${entity.id}`} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
            Add a line of credit
          </Link>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="text-sm text-zinc-500">None yet. A line of credit lets the business borrow and repay any time up to a limit.</p>
      ) : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Line</th>
                <th className="px-4 py-2 text-right font-medium">Owed</th>
                <th className="px-4 py-2 text-right font-medium">Limit</th>
                <th className="px-4 py-2 text-right font-medium">Available</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(({ line, owed }) => (
                <tr key={line.id} className="border-t border-zinc-200 dark:border-zinc-800">
                  <td className="px-4 py-2">
                    <Link href={`/loans/credit/${line.id}`} className="font-medium text-accent hover:underline">{line.name}</Link>
                    {line.lender ? <span className="ml-2 text-zinc-500">{line.lender}</span> : null}
                    {line.archivedAt ? <span className="ml-2 text-zinc-500">(archived)</span> : null}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(owed)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(line.creditLimit)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(available(line.creditLimit, owed))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
