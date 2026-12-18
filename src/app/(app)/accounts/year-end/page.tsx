import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatEntryNumber, toDateInput } from "@/modules/finance/journal";
import { nextYearToClose } from "@/modules/finance/year-end";
import { yearlyProfit } from "@/modules/finance/year-end-data";
import { CloseYearForm, ReopenForm } from "./year-end-forms";

export default function YearEndPage({ searchParams }: PageProps<"/accounts/year-end">) {
  return (
    <>
      <PageHeader
        title="Year-end close"
        description="At the end of each year, move the year's profit into retained earnings and lock the year."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <YearEndView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function YearEndView({ searchParams }: { searchParams: PageProps<"/accounts/year-end">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "ADMIN")) {
    return (
      <p className="mt-6 text-sm text-zinc-600">
        Only admins and owners can close a year.{" "}
        <Link href="/accounts" className="underline">
          Back to chart of accounts
        </Link>
      </p>
    );
  }
  const params = await searchParams;
  const requested = Array.isArray(params.entity) ? params.entity[0] : params.entity;
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === requested) ?? entities[0];

  const [years, closes, first] = await Promise.all([
    yearlyProfit(entity.id),
    db.yearEndClose.findMany({ where: { entityId: entity.id }, orderBy: { createdAt: "desc" } }),
    db.journalEntry.findFirst({ where: { entityId: entity.id }, orderBy: { date: "asc" }, select: { date: true } }),
  ]);
  const entryNumbers = new Map(
    (
      await db.journalEntry.findMany({
        where: { id: { in: closes.flatMap((c) => (c.entryId ? [c.entryId] : [])) } },
        select: { id: true, number: true },
      })
    ).map((e) => [e.id, e.number]),
  );
  const users = new Map(
    (
      await db.user.findMany({
        where: { id: { in: closes.flatMap((c) => [c.closedById, c.reopenedById].filter((x): x is string => !!x)) } },
        select: { id: true, name: true },
      })
    ).map((u) => [u.id, u.name]),
  );
  const fmt = (n: bigint) => formatMoney(money(n, entity.currency));
  const closedThrough = entity.booksClosedThrough;
  const next = nextYearToClose({ closedThrough, firstEntryDate: first?.date ?? null, today: new Date() });
  // Everything up to the year being closed that isn't closed yet (earlier open years fold in).
  const toMove = next === null ? 0n : years.filter((y) => y.year <= next && (!closedThrough || y.year > closedThrough.getUTCFullYear())).reduce((t, y) => t + y.profit, 0n);
  const latestOpen = closes.find((c) => !c.reopenedAt);
  const isOwner = hasRole(role, "OWNER");
  const currentYear = new Date().getUTCFullYear();

  return (
    <div className="mt-6 flex flex-col gap-6">
      {entities.length > 1 ? (
        <nav aria-label="Companies" className="flex flex-wrap gap-2 text-sm">
          {entities.map((e) => (
            <Link
              key={e.id}
              href={`/accounts/year-end?entity=${e.id}`}
              aria-current={e.id === entity.id ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${e.id === entity.id ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
            >
              {e.name}
            </Link>
          ))}
        </nav>
      ) : null}

      <p className="text-sm">
        {entity.legalName ?? entity.name}:{" "}
        {closedThrough ? (
          <>
            books closed through <strong>{toDateInput(closedThrough)}</strong>. Entries must be dated after that day.
          </>
        ) : (
          <>no year has been closed yet. Years are calendar years (January to December).</>
        )}
      </p>

      <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full text-sm">
          <caption className="px-4 pt-3 text-left font-semibold">Years</caption>
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Year</th>
              <th className="py-2 pr-4 text-right font-medium">Net sales</th>
              <th className="py-2 pr-4 text-right font-medium">Net profit</th>
              <th className="py-2 pr-4 text-left font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {years.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-3 text-zinc-500">
                  No sales or costs recorded yet.
                </td>
              </tr>
            ) : null}
            {years.map((y) => {
              const closed = closedThrough !== null && y.year <= closedThrough.getUTCFullYear();
              return (
                <tr key={y.year} className="border-t border-zinc-100 tabular-nums dark:border-zinc-900">
                  <td className="px-4 py-1.5">
                    <Link href={`/reports?entity=${entity.id}&from=${y.year}-01-01&to=${y.year}-12-31`} className="underline-offset-2 hover:underline">
                      {y.year}
                    </Link>
                  </td>
                  <td className="py-1.5 pr-4 text-right">{fmt(y.netSales)}</td>
                  <td className="py-1.5 pr-4 text-right">{fmt(y.profit)}</td>
                  <td className="py-1.5 pr-4">
                    {closed ? "Closed" : y.year >= currentYear ? "In progress" : y.year === next ? "Ready to close" : "Open"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {next !== null ? (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="mb-2 font-semibold">Close {next}</h2>
          <CloseYearForm
            entityId={entity.id}
            year={next}
            profitText={toMove >= 0n ? `net profit of ${fmt(toMove)}` : `net loss of ${fmt(-toMove)}`}
          />
        </section>
      ) : (
        <p className="text-sm text-zinc-500">
          {currentYear} can be closed once it has ended (from January 1, {currentYear + 1}).
        </p>
      )}

      {latestOpen ? (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="mb-2 font-semibold">Reopen {latestOpen.closedThrough.getUTCFullYear()}</h2>
          {isOwner ? (
            <ReopenForm entityId={entity.id} year={latestOpen.closedThrough.getUTCFullYear()} />
          ) : (
            <p className="text-sm text-zinc-500">Only owners can reopen a closed year.</p>
          )}
        </section>
      ) : null}

      {closes.length > 0 ? (
        <section>
          <h2 className="mb-2 font-semibold">History</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {closes.map((c) => (
              <li key={c.id}>
                {c.closedThrough.getUTCFullYear()} closed {c.createdAt.toLocaleDateString("en-US")}
                {c.closedById ? ` by ${users.get(c.closedById) ?? "someone"}` : ""}: {fmt(c.profit)} moved
                {c.entryId ? (
                  <>
                    {" "}
                    (
                    <Link href={`/transactions/${c.entryId}`} className="underline">
                      {formatEntryNumber(entryNumbers.get(c.entryId) ?? 0)}
                    </Link>
                    )
                  </>
                ) : null}
                {c.reopenedAt
                  ? `. Reopened ${c.reopenedAt.toLocaleDateString("en-US")}${c.reopenedById ? ` by ${users.get(c.reopenedById) ?? "someone"}` : ""}.`
                  : "."}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
