import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { describeChanges, whyNotEditable } from "@/modules/finance/corrections";
import { RECONCILED_MESSAGE } from "@/modules/finance/reconcile";
import { formatEntryNumber, toDateInput, totals } from "@/modules/finance/journal";
import { formatInvoiceNumber, kindWords } from "@/modules/operations/invoices";
import { reverseEntryAction } from "../actions";

/** Entries changed from their own page (opening balances, year-end close, invoices), not reversed here. */
const lockedKinds: string[] = ["REVERSAL", "OPENING_BALANCE", "YEAR_END_CLOSE", "INVOICE", "BILL", "PAYMENT", "PAYROLL", "INVENTORY", "LOAN_PAYMENT", "SALES_TAX_PAYMENT", "DEPRECIATION", "ASSET_DISPOSAL", "ASSET_TRANSFER", "STOCK_TRANSFER", "ACH_RETURN"];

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
  PAYROLL: "Payroll",
  INVENTORY: "Inventory count",
  LOAN_PAYMENT: "Loan payment",
  SALES_TAX_PAYMENT: "Sales tax payment",
  DEPRECIATION: "Depreciation",
  ASSET_DISPOSAL: "Asset sold or scrapped",
  ASSET_TRANSFER: "Asset moved between shops",
  STOCK_TRANSFER: "Stock moved between shops",
  ACH_RETURN: "Returned bank payment",
} as const;

const sourceLabels = {
  MANUAL: "Typed in",
  SEED: "Demo data",
  BANK_IMPORT: "Bank import",
  POS_IMPORT: "POS import",
  ONLINE_PAYMENT: "Online payment (pay link)",
  QUICKBOOKS_IMPORT: "QuickBooks import",
} as const;

export default function EntryPage({ params, searchParams }: PageProps<"/transactions/[id]">) {
  return (
    <>
      <PageHeader title="Transaction" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <EntryDetail params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function EntryDetail({
  params,
  searchParams,
}: {
  params: PageProps<"/transactions/[id]">["params"];
  searchParams: PageProps<"/transactions/[id]">["searchParams"];
}) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const justEdited = query.edited === "1";
  const justApproved = query.approved === "1";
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
      reverses: { select: { id: true, number: true, correctedBy: { select: { id: true, number: true } } } },
      reversedBy: { select: { id: true, number: true } },
      // An edit: the version this one replaced, and the version that replaced this one.
      corrects: { select: { id: true, number: true, date: true, memo: true, lines: { orderBy: { position: "asc" } } } },
      correctedBy: { select: { id: true, number: true, createdAt: true, createdBy: { select: { name: true } } } },
      invoice: { select: { id: true, kind: true, number: true } },
      voidOf: { select: { id: true, kind: true, number: true } },
      payment: { select: { invoice: { select: { id: true, kind: true, number: true } } } },
      paymentUndo: { select: { invoice: { select: { id: true, kind: true, number: true } } } },
      payRun: { select: { id: true, periodStart: true, periodEnd: true } },
      payRunVoid: { select: { id: true, periodStart: true, periodEnd: true } },
      importedLine: { select: { id: true, date: true, description: true, fileName: true, account: { select: { code: true, name: true } } } },
    },
  });
  if (!entry) notFound();

  const fmt = (amount: bigint) => formatMoney(money(amount, entry.currency));
  const t = totals(entry.lines);
  // The invoice or bill this entry belongs to, if any.
  const document = entry.invoice ?? entry.voidOf ?? entry.payment?.invoice ?? entry.paymentUndo?.invoice ?? null;
  // Matched to a finished bank statement: locked until that reconciliation is undone.
  const reconciled =
    (await db.reconciliationLine.count({ where: { journalLine: { entryId: entry.id }, reconciliation: { status: "FINISHED" } } })) > 0;
  const canReverse =
    !reconciled && hasRole(role, "MEMBER") && entry.kind !== "REVERSAL" && !lockedKinds.includes(entry.kind) && !entry.reversedBy;
  const canEdit =
    !reconciled && hasRole(role, "MEMBER") && whyNotEditable({ kind: entry.kind, reversed: entry.reversedBy !== null, corrected: entry.correctedBy !== null }) === null;
  // What this version changed, compared with the one it replaced.
  let changes: string[] = [];
  if (entry.corrects) {
    const [accounts, shops] = await Promise.all([
      db.ledgerAccount.findMany({ where: { entityId: entry.entity.id }, select: { id: true, code: true, name: true } }),
      db.location.findMany({ where: { entityId: entry.entity.id }, select: { id: true, name: true } }),
    ]);
    const accountName = (aid: string) => {
      const a = accounts.find((x) => x.id === aid);
      return a ? `${a.code} ${a.name}` : "an account";
    };
    const shopName = (sid: string | null) => (sid ? (shops.find((x) => x.id === sid)?.name ?? "a shop") : "Whole company");
    changes = describeChanges(
      { date: toDateInput(entry.corrects.date), memo: entry.corrects.memo, lines: entry.corrects.lines },
      { date: toDateInput(entry.date), memo: entry.memo, lines: entry.lines },
      { accountName, shopName, fmt },
    );
  }

  return (
    <div className="mt-6 flex max-w-4xl flex-col gap-4">
      {justEdited ? (
        <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
          Saved. The original was cancelled on its own date and this version recorded in its place.
        </p>
      ) : null}
      {justApproved ? (
        <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
          Approved and recorded in the books.
        </p>
      ) : null}
      {entry.correctedBy ? (
        <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          This is an old version: it was edited on {entry.correctedBy.createdAt.toLocaleDateString("en-US")} by{" "}
          {entry.correctedBy.createdBy?.name ?? "Augustan"}.{" "}
          <Link href={`/transactions/${entry.correctedBy.id}`} className="underline">
            See the current version ({formatEntryNumber(entry.correctedBy.number)})
          </Link>
        </p>
      ) : null}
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
                {entry.reverses.correctedBy ? (
                  <span className="text-zinc-500">
                    {" "}
                    (part of an edit: the new version is{" "}
                    <Link href={`/transactions/${entry.reverses.correctedBy.id}`} className="underline">
                      {formatEntryNumber(entry.reverses.correctedBy.number)}
                    </Link>
                    )
                  </span>
                ) : null}
              </dd>
            </>
          ) : null}
          {entry.corrects ? (
            <>
              <dt className="text-zinc-500">Edited from</dt>
              <dd>
                <Link href={`/transactions/${entry.corrects.id}`} className="underline">
                  {formatEntryNumber(entry.corrects.number)}
                </Link>
                {changes.length > 0 ? (
                  <ul className="mt-1 list-disc pl-5 text-zinc-600 dark:text-zinc-400">
                    {changes.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                ) : null}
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
          {entry.payRun ?? entry.payRunVoid ? (
            <>
              <dt className="text-zinc-500">From</dt>
              <dd>
                <Link href={`/payroll/runs/${(entry.payRun ?? entry.payRunVoid)!.id}`} className="underline">
                  Pay run {toDateInput((entry.payRun ?? entry.payRunVoid)!.periodStart)} to {toDateInput((entry.payRun ?? entry.payRunVoid)!.periodEnd)}
                </Link>{" "}
                <span className="text-zinc-500">{entry.payRun ? "(void the pay run to undo it)" : "(voided)"}</span>
              </dd>
            </>
          ) : null}
          {entry.importedLine ? (
            <>
              <dt className="text-zinc-500">From</dt>
              <dd>
                <Link href={`/bookkeeping/review?${new URLSearchParams({ entity: entry.entity.id, status: "POSTED" })}`} className="underline">
                  Review queue
                </Link>
                : {entry.importedLine.account.code} statement line {toDateInput(entry.importedLine.date)} “{entry.importedLine.description}”
                {entry.importedLine.fileName ? <span className="text-zinc-500"> ({entry.importedLine.fileName})</span> : null}
                <span className="text-zinc-500"> · Undo it from the review queue</span>
              </dd>
            </>
          ) : null}
          {entry.reversedBy && !entry.correctedBy ? (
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

      {reconciled ? <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{RECONCILED_MESSAGE}</p> : null}
      <div className="flex items-center gap-4 text-sm">
        <Link href={`/transactions?entity=${entry.entity.id}`} className="underline">
          Back to transactions
        </Link>
        {canEdit ? (
          <Link href={`/transactions/${entry.id}/edit`} className="rounded-lg bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent/90">
            Edit
          </Link>
        ) : null}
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
