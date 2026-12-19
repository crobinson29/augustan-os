import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { signedAmount, toDateInput } from "@/modules/finance/journal";
import { balanceSheetTypes } from "@/modules/finance/opening-balances";
import { OpeningForm } from "./opening-form";

export default function OpeningBalancesPage({ searchParams }: PageProps<"/accounts/opening-balances">) {
  return (
    <>
      <PageHeader
        title="Opening balances"
        description="Where the books stood when Augustan took over: cash, equipment, loans, cards and the owners' money."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <OpeningView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function OpeningView({ searchParams }: { searchParams: PageProps<"/accounts/opening-balances">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "ADMIN")) {
    return (
      <p className="mt-6 text-sm text-zinc-600">
        Only admins and owners can set opening balances.{" "}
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

  const [accounts, opening, firstEntry] = await Promise.all([
    db.ledgerAccount.findMany({
      where: { entityId: entity.id, type: { in: balanceSheetTypes }, archivedAt: null },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, type: true },
    }),
    db.journalEntry.findFirst({
      where: { entityId: entity.id, kind: "OPENING_BALANCE", reversedBy: null },
      include: { lines: { include: { account: { select: { type: true } } } } },
    }),
    db.journalEntry.findFirst({
      where: { entityId: entity.id, kind: { notIn: ["OPENING_BALANCE", "REVERSAL", "YEAR_END_CLOSE"] } },
      orderBy: { date: "asc" },
      select: { date: true },
    }),
  ]);

  const initial: Record<string, string> = {};
  for (const line of opening?.lines ?? []) {
    const amount = signedAmount(line.account.type, line);
    initial[line.accountId] = toDecimalString(money(amount, entity.currency));
  }
  // Default date: the day before the first transaction, or the end of last year.
  const suggested = opening
    ? toDateInput(opening.date)
    : firstEntry
      ? toDateInput(new Date(firstEntry.date.getTime() - 86_400_000))
      : `${new Date().getUTCFullYear() - 1}-12-31`;
  const tooLate = opening && firstEntry && firstEntry.date <= opening.date;

  return (
    <div className="mt-6 flex flex-col gap-4">
      {entities.length > 1 ? (
        <nav aria-label="Companies" className="flex flex-wrap gap-2 text-sm">
          {entities.map((e) => (
            <Link
              key={e.id}
              href={`/accounts/opening-balances?entity=${e.id}`}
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
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {opening
          ? `${entity.legalName ?? entity.name} has opening balances as of ${toDateInput(opening.date)}. Saving again replaces them (the old ones are reversed, so the history is kept).`
          : `${entity.legalName ?? entity.name} has no opening balances yet.`}{" "}
        Income and expenses don&apos;t need opening balances: they start from zero.
      </p>
      {tooLate ? (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Some transactions are dated on or before the opening date, so they are counted in both the old books and
          Augustan. Usually the opening date should be the day before the first transaction in Augustan.
        </p>
      ) : null}
      <OpeningForm
        entityId={entity.id}
        currency={entity.currency}
        accounts={accounts}
        initial={initial}
        initialAsOf={suggested}
      />
    </div>
  );
}
