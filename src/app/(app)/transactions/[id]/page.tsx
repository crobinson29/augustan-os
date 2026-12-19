import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatEntryNumber, toDateInput, totals } from "@/modules/finance/journal";
import { formatInvoiceNumber, kindWords } from "@/modules/operations/invoices";
import { reverseEntryAction } from "../actions";

/** Entries changed from their own page (opening balances, year-end close, invoices), not reversed here. */
const lockedKinds: string[] = ["REVERSAL", "OPENING_BALANCE", "YEAR_END_CLOSE", "INVOICE", "BILL", "PAYMENT"];

const kindLabels = {
  MONEY_IN: "Money in",
  MONEY_OUT: "Money out",
  TRANSFER: "Transfer",
  JOURNAL: "Journal entry",
  REVERSAL: "Reversal",
  OPENING_BALANCE: "Opening balances",
  YEAR_END_CLOSE: "Year-end close",
  INVOICE: "Invoice",
  BILL: "Bill",
  PAYMENT: "Payment",
} as const;

const sourceLabels = {
  MANUAL: "Typed in",
  SEED: "Demo data",
  BANK_IMPORT: "Bank import",
  POS_IMPORT: "POS import",
} as const;

export default function EntryPage({ params }: PageProps<"/transactions/[id]">) {
  return (
    <>
      <PageHeader title="Transaction" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <EntryDetail params={params} />
      </Suspense>
    </>
  );
}

async function EntryDetail({ params }: { params: PageProps<"/transactions/[id]">["params"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  // Only entries in the signed-in user's own organization.
  const entry = await db.journalEntry.findFirst({
    where: { id, entity: { organizationId: organization.id } },
    include: {
      entity: { select: { id: true, name: true, legalName: true } },
      lines: {
        orderBy: { position: "asc" },
        include: {
          account: { select: { id: true, code: true, name: true } },
          location: { select: { name: true, code: true } },
        },
      },
      createdBy: { select: { name: true } },
      reverses: { select: { id: true, number: true } },
      reversedBy: { select: { id: true, number: true } },
      invoice: { select: { id: true, kind: true, number: true } },
      voidOf: { select: { id: true, kind: true, number: true } },
      payment: { select: { invoice: { select: { id: true, kind: true, number: true } } } },
      paymentUndo: { select: { invoice: { select: { id: true, kind: true, number: true } } } },
    },
  });
  if (!entry) notFound();

  const fmt = (amount: bigint) => formatMoney(money(amount, entry.currency));
  const t = totals(entry.lines);
  // The invoice or bill this entry belongs to, if any.
  const document = entry.invoice ?? entry.voidOf ?? entry.payment?.invoice ?? entry.paymentUndo?.invoice ?? null;
  const canReverse = hasRole(role, "MEMBER") && entry.kind !== "REVERSAL" && !lockedKinds.includes(entry.kind) && !entry.reversedBy;

  return (
    <div className="mt-6 flex max-w-4xl flex-col gap-4">
      <div className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <p className="text-lg font-semibold">{entry.memo}</p>
        <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1 text-sm">
          <dt className="text-zinc-500">Number</dt>
          <dd>{formatEntryNumber(entry.number)}</dd>
          <dt className="text-zinc-500">Date</dt>
          <dd>{toDateInput(entry.date)}</dd>
          <dt className="text-zinc-500">Kind</dt>
          <dd>{kindLabels[entry.kind]}</dd>
          <dt className="text-zinc-500">Company</dt>
          <dd>{entry.entity.legalName ?? entry.entity.name}</dd>
          <dt className="text-zinc-500">Recorded</dt>
          <dd>
            {entry.createdAt.toLocaleString("en-US")} by {entry.createdBy?.name ?? "Augustan"} ·{" "}
            {sourceLabels[entry.source]}
          </dd>
          {entry.reverses ? (
            <>
              <dt className="text-zinc-500">Cancels</dt>
              <dd>
                <Link href={`/transactions/${entry.reverses.id}`} className="underline">
                  {formatEntryNumber(entry.reverses.number)}
                </Link>
              </dd>
            </>
          ) : null}
          {document ? (
            <>
              <dt className="text-zinc-500">From</dt>
              <dd>
                <Link href={`${kindWords[document.kind].path}/${document.id}`} className="underline">
                  {kindWords[document.kind].title} {formatInvoiceNumber(document.kind, document.number)}
                </Link>{" "}
                <span className="text-zinc-500">(change it there)</span>
              </dd>
            </>
          ) : null}
          {entry.reversedBy ? (
            <>
              <dt className="text-zinc-500">Reversed by</dt>
              <dd>
                <Link href={`/transactions/${entry.reversedBy.id}`} className="underline">
                  {formatEntryNumber(entry.reversedBy.number)}
                </Link>
              </dd>
            </>
          ) : null}
        </dl>
      </div>

      <div className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full text-sm">
          <caption className="px-4 pt-3 text-left text-sm font-semibold">Journal lines</caption>
          <thead className="text-left text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 font-medium">Account</th>
              <th className="py-2 pr-4 font-medium">Location</th>
              <th className="py-2 pr-4 text-right font-medium">Debit</th>
              <th className="py-2 pr-4 text-right font-medium">Credit</th>
            </tr>
          </thead>
          <tbody>
            {entry.lines.map((l) => (
              <tr key={l.id} className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="px-4 py-2">
                  <span className="font-mono tabular-nums">{l.account.code}</span> {l.account.name}
                </td>
                <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">{l.location?.name ?? "—"}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{l.debit > 0n ? fmt(l.debit) : ""}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{l.credit > 0n ? fmt(l.credit) : ""}</td>
              </tr>
            ))}
            <tr className="border-t border-zinc-300 font-medium dark:border-zinc-700">
              <td className="px-4 py-2" colSpan={2}>
                Total {t.debit === t.credit ? <span className="text-xs font-normal text-green-700 dark:text-green-400">· balanced</span> : null}
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">{fmt(t.debit)}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{fmt(t.credit)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-4 text-sm">
        <Link href={`/transactions?entity=${entry.entity.id}`} className="underline">
          Back to transactions
        </Link>
        {canReverse ? (
          <form action={reverseEntryAction}>
            <input type="hidden" name="entryId" value={entry.id} />
            <button
              type="submit"
              className="rounded-md border border-zinc-300 px-3 py-1.5 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Reverse this transaction
            </button>
          </form>
        ) : null}
        {canReverse ? (
          <p className="text-xs text-zinc-500">
            Records the exact opposite, dated today. The original stays in the history.
          </p>
        ) : null}
      </div>
    </div>
  );
}
