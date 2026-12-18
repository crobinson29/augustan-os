import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { requireMember } from "@/lib/session";
import { formatEntryNumber, parseEntryDate, signedAmount, toDateInput } from "@/modules/finance/journal";
import { loadScope } from "@/modules/finance/report-data";
import { notClosingEntry } from "@/modules/finance/year-end";

const MAX_LINES = 500;

export default function LedgerPage({ searchParams }: PageProps<"/reports/ledger">) {
  return (
    <>
      <PageHeader title="Account detail" description="Every transaction behind a report amount." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <LedgerView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function LedgerView({ searchParams }: { searchParams: PageProps<"/reports/ledger">["searchParams"] }) {
  const { organization } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity));
  const code = one(params.code);
  if (!scope || !/^\d{4,6}$/.test(code)) {
    return <p className="mt-6 text-sm text-zinc-600">Choose an amount in a report to see its details.</p>;
  }
  const fromText = parseEntryDate(one(params.from)) ? one(params.from) : null;
  const toText = parseEntryDate(one(params.to)) ? one(params.to) : toDateInput(new Date());
  const locationParam = one(params.location);

  const accounts = await db.ledgerAccount.findMany({
    where: { entityId: { in: scope.entityIds }, code },
    select: { id: true, name: true, type: true },
  });
  if (accounts.length === 0) return <p className="mt-6 text-sm text-zinc-600">No account {code} here.</p>;
  const { type, name } = accounts[0];
  const location =
    locationParam && locationParam !== "none"
      ? await db.location.findFirst({
          where: { id: locationParam, entityId: { in: scope.entityIds } },
          select: { id: true, name: true },
        })
      : null;
  const locationWhere: Prisma.JournalLineWhereInput =
    locationParam === "none" ? { locationId: null } : location ? { locationId: location.id } : {};

  const base: Prisma.JournalLineWhereInput = { accountId: { in: accounts.map((a) => a.id) }, ...locationWhere };
  const end = new Date(parseEntryDate(toText)!.getTime() + 86_400_000);
  const start = fromText ? parseEntryDate(fromText)! : null;
  // Balance-sheet accounts carry a balance from before the period; show it as the opening.
  const carriesBalance = type === "ASSET" || type === "LIABILITY" || type === "EQUITY";
  // Income and expenses match the profit & loss, which leaves year-end closes out.
  const entryFilter = carriesBalance ? {} : notClosingEntry;

  const [lines, before] = await Promise.all([
    db.journalLine.findMany({
      where: { ...base, entry: { date: { ...(start ? { gte: start } : {}), lt: end }, ...entryFilter } },
      orderBy: [{ entry: { date: "asc" } }, { entry: { number: "asc" } }, { position: "asc" }],
      take: MAX_LINES + 1,
      include: {
        entry: { select: { id: true, number: true, date: true, memo: true, entity: { select: { name: true } } } },
        location: { select: { name: true } },
      },
    }),
    carriesBalance && start
      ? db.journalLine.aggregate({ where: { ...base, entry: { date: { lt: start } } }, _sum: { debit: true, credit: true } })
      : null,
  ]);
  const opening = before ? signedAmount(type, { debit: before._sum.debit ?? 0n, credit: before._sum.credit ?? 0n }) : 0n;
  const shown = lines.slice(0, MAX_LINES);
  const fmt = (n: bigint) => formatMoney(money(n, scope.currency));
  // Work out the running balance and totals before drawing the table.
  const rows = shown.reduce<((typeof shown)[number] & { balance: bigint })[]>((list, l) => {
    const previous = list.length > 0 ? list[list.length - 1].balance : opening;
    list.push({ ...l, balance: previous + signedAmount(type, l) });
    return list;
  }, []);
  const running = rows.length > 0 ? rows[rows.length - 1].balance : opening;
  const debits = shown.reduce((t, l) => t + l.debit, 0n);
  const credits = shown.reduce((t, l) => t + l.credit, 0n);
  const grows = type === "ASSET" || type === "EXPENSE" ? "a debit" : "a credit";

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">
          <span className="mr-2 font-mono text-base text-zinc-500">{code}</span>
          {name}
        </h2>
        <p className="text-sm text-zinc-500">
          {scope.label}
          {location ? ` · ${location.name}` : locationParam === "none" ? " · no shop" : ""} ·{" "}
          {fromText ? `${fromText} to ${toText}` : `everything up to ${toText}`} · goes up with {grows}
        </p>
      </div>
      <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full text-sm tabular-nums">
          <thead className="text-left text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 font-medium">Date</th>
              <th className="py-2 pr-4 font-medium">Description</th>
              <th className="hidden py-2 pr-4 font-medium md:table-cell">Shop</th>
              <th className="py-2 pr-4 text-right font-medium">Debit</th>
              <th className="py-2 pr-4 text-right font-medium">Credit</th>
              <th className="py-2 pr-4 text-right font-medium">Balance</th>
            </tr>
          </thead>
          <tbody>
            {carriesBalance && start ? (
              <tr className="border-t border-zinc-100 text-zinc-500 dark:border-zinc-900">
                <td className="px-4 py-1.5" colSpan={5}>
                  Balance before {fromText}
                </td>
                <td className="py-1.5 pr-4 text-right">{fmt(opening)}</td>
              </tr>
            ) : null}
            {rows.map((l) => {
              return (
                <tr key={l.id} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-1.5 whitespace-nowrap">
                    {toDateInput(l.entry.date)}
                    <span className="block text-xs text-zinc-500">{formatEntryNumber(l.entry.number)}</span>
                  </td>
                  <td className="py-1.5 pr-4 font-sans">
                    <Link href={`/transactions/${l.entry.id}`} className="underline-offset-2 hover:underline">
                      {l.entry.memo}
                    </Link>
                    {scope.entityIds.length > 1 ? (
                      <span className="block text-xs text-zinc-500">{l.entry.entity.name}</span>
                    ) : null}
                  </td>
                  <td className="hidden py-1.5 pr-4 font-sans text-xs text-zinc-600 md:table-cell dark:text-zinc-400">
                    {l.location?.name ?? "—"}
                  </td>
                  <td className="py-1.5 pr-4 text-right">{l.debit > 0n ? fmt(l.debit) : ""}</td>
                  <td className="py-1.5 pr-4 text-right">{l.credit > 0n ? fmt(l.credit) : ""}</td>
                  <td className="py-1.5 pr-4 text-right">{fmt(l.balance)}</td>
                </tr>
              );
            })}
            <tr className="border-t-2 border-zinc-300 font-semibold dark:border-zinc-700">
              <td className="px-4 py-2" colSpan={3}>
                {shown.length} {shown.length === 1 ? "line" : "lines"}
              </td>
              <td className="py-2 pr-4 text-right">{fmt(debits)}</td>
              <td className="py-2 pr-4 text-right">{fmt(credits)}</td>
              <td className="py-2 pr-4 text-right">{fmt(running)}</td>
            </tr>
          </tbody>
        </table>
      </section>
      {lines.length > MAX_LINES ? (
        <p className="text-xs text-amber-700">Showing the first {MAX_LINES} lines. Choose a shorter period to see the rest.</p>
      ) : null}
    </div>
  );
}
