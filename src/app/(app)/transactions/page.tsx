import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { pendingCount } from "@/modules/finance/approvals-data";
import { whyNotEditable } from "@/modules/finance/corrections";
import { formatEntryNumber, toDateInput, totals } from "@/modules/finance/journal";
import { EntryForm } from "./entry-form";

const PAGE_SIZE = 50;

export default function TransactionsPage({ searchParams }: PageProps<"/transactions">) {
  return (
    <>
      <PageHeader
        title="Transactions"
        description="Money in, money out and transfers, recorded with balanced double-entry."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <TransactionsView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function TransactionsView({
  searchParams,
}: {
  searchParams: PageProps<"/transactions">["searchParams"];
}) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = one(params.q).trim().slice(0, 100);
  const locationFilter = one(params.location);
  // Edits are kept as corrections; the replaced versions are hidden unless asked for.
  const showHistory = one(params.history) === "1";

  const waiting = await pendingCount(organization.id);
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    include: {
      locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }] },
    },
  });
  if (entities.length === 0) {
    return <p className="mt-6 text-sm text-zinc-600">This organization has no companies yet.</p>;
  }
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  const location = entity.locations.find((l) => l.id === locationFilter);

  const accounts = await db.ledgerAccount.findMany({
    where: { entityId: entity.id, archivedAt: null },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, type: true },
  });

  const where: Prisma.JournalEntryWhereInput = {
    entityId: entity.id,
    ...(q ? { memo: { contains: q, mode: "insensitive" } } : {}),
    ...(location ? { lines: { some: { locationId: location.id } } } : {}),
    ...(showHistory
      ? {}
      : { correctedBy: { is: null }, NOT: { reverses: { correctedBy: { isNot: null } } } }),
  };
  const [entries, count] = await Promise.all([
    db.journalEntry.findMany({
      where,
      orderBy: [{ date: "desc" }, { number: "desc" }],
      take: PAGE_SIZE,
      include: {
        lines: {
          orderBy: { position: "asc" },
          include: {
            account: { select: { code: true, name: true } },
            location: { select: { name: true, code: true } },
          },
        },
        reversedBy: { select: { id: true } },
        correctedBy: { select: { id: true } },
        reverses: { select: { correctedBy: { select: { id: true } } } },
      },
    }),
    db.journalEntry.count({ where }),
  ]);

  const fmt = (amount: bigint) => formatMoney(money(amount, entity.currency));
  const canRecord = hasRole(role, "MEMBER");

  return (
    <div className="mt-6 flex flex-col gap-6">
      {entities.length > 1 ? (
        <nav aria-label="Companies" className="flex flex-wrap gap-2 text-sm">
          {entities.map((e) => (
            <Link
              key={e.id}
              href={`/transactions?entity=${e.id}`}
              aria-current={e.id === entity.id ? "page" : undefined}
              className={
                e.id === entity.id
                  ? "rounded-md bg-zinc-900 px-3 py-1 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "rounded-md border border-zinc-300 px-3 py-1 dark:border-zinc-700"
              }
            >
              {e.legalName ?? e.name}
            </Link>
          ))}
        </nav>
      ) : null}

      {waiting > 0 ? (
        <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          {waiting === 1 ? "1 entry is" : `${waiting} entries are`} waiting for approval.{" "}
          <Link href="/transactions/approvals" className="font-medium underline">
            See them
          </Link>
        </p>
      ) : null}

      {canRecord ? (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Record a transaction</h2>
            <span className="flex gap-4">
              <Link href="/transactions/approvals" className="text-sm underline">
                Waiting for approval
              </Link>
              <Link href={`/transactions/import?entity=${entity.id}`} className="text-sm underline">
                Import a Bank or POS file
              </Link>
            </span>
          </div>
          <EntryForm
            entityId={entity.id}
            currency={entity.currency}
            today={toDateInput(new Date())}
            accounts={accounts}
            locations={entity.locations.map((l) => ({ id: l.id, name: l.name, code: l.code }))}
          />
        </section>
      ) : null}

      <section className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <form
          role="search"
          className="flex flex-wrap items-end gap-3 border-b border-zinc-200 p-4 dark:border-zinc-800"
        >
          <input type="hidden" name="entity" value={entity.id} />
          <label className="text-sm">
            <span className="font-medium">Search descriptions</span>
            <input name="q" defaultValue={q} className={`${inputClass} w-56`} />
          </label>
          <label className="text-sm">
            <span className="font-medium">Location</span>
            <select name="location" defaultValue={location?.id ?? ""} className={`${inputClass} w-44`}>
              <option value="">All locations</option>
              {entity.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            Filter
          </button>
          {q || location ? (
            <Link href={`/transactions?entity=${entity.id}`} className="py-2 text-sm underline">
              Clear
            </Link>
          ) : null}
          <Link
            href={`/transactions?${new URLSearchParams({ entity: entity.id, ...(q ? { q } : {}), ...(location ? { location: location.id } : {}), ...(showHistory ? {} : { history: "1" }) })}`}
            className="py-2 text-sm text-accent hover:underline"
            title="Edits are recorded as corrections: the old version is cancelled and the new one saved"
          >
            {showHistory ? "Hide edit history" : "Show edit history"}
          </Link>
          <p className="ml-auto py-2 text-xs text-zinc-500">
            {count === 0
              ? "No transactions"
              : `Showing ${Math.min(count, PAGE_SIZE)} of ${count}, newest first`}
          </p>
        </form>

        {entries.length === 0 ? (
          <p className="p-4 text-sm text-zinc-500">
            {q || location ? "No transactions match." : "No transactions yet. Record the first one above."}
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium">Description</th>
                <th className="hidden py-2 pr-4 font-medium md:table-cell">Accounts</th>
                <th className="hidden py-2 pr-4 font-medium lg:table-cell">Location</th>
                <th className="py-2 pr-4 text-right font-medium">Amount</th>
                {canRecord ? (
                  <th className="py-2 pr-4">
                    <span className="sr-only">Edit</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const debits = e.lines.filter((l) => l.debit > 0n);
                const credits = e.lines.filter((l) => l.credit > 0n);
                const shops = [...new Set(e.lines.map((l) => l.location?.name).filter(Boolean))];
                return (
                  <tr key={e.id} className="border-t border-zinc-100 align-top dark:border-zinc-900">
                    <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                      {toDateInput(e.date)}
                      <span className="block text-xs text-zinc-500">{formatEntryNumber(e.number)}</span>
                    </td>
                    <td className="py-2 pr-4">
                      <Link href={`/transactions/${e.id}`} className="underline-offset-2 hover:underline">
                        {e.memo}
                      </Link>
                      {e.correctsId ? <Badge>edited</Badge> : null}
                      {e.kind === "REVERSAL" ? <Badge>{e.reverses?.correctedBy ? "cancelled by an edit" : "reversal"}</Badge> : null}
                      {e.correctedBy ? <Badge>old version</Badge> : e.reversedBy ? <Badge>reversed</Badge> : null}
                    </td>
                    <td className="hidden py-2 pr-4 text-xs text-zinc-600 md:table-cell dark:text-zinc-400">
                      {debits.map((l) => l.account.name).join(", ")}
                      <span className="text-zinc-400"> ← </span>
                      {credits.map((l) => l.account.name).join(", ")}
                    </td>
                    <td className="hidden py-2 pr-4 text-xs text-zinc-600 lg:table-cell dark:text-zinc-400">
                      {shops.join(", ") || "—"}
                    </td>
                    <td className="py-2 pr-4 text-right whitespace-nowrap tabular-nums">
                      {fmt(totals(e.lines).debit)}
                    </td>
                    {canRecord ? (
                      <td className="py-2 pr-4 text-right text-xs">
                        {whyNotEditable({ kind: e.kind, reversed: e.reversedBy !== null, corrected: e.correctedBy !== null }) === null ? (
                          <Link href={`/transactions/${e.id}/edit`} className="text-accent hover:underline" aria-label={`Edit ${formatEntryNumber(e.number)}`}>
                            Edit
                          </Link>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-2 rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-500 dark:bg-zinc-800">
      {children}
    </span>
  );
}
