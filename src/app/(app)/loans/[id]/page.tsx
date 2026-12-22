import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { loadLoan } from "@/modules/finance/loan-data";
import { formatRateMilli, interestInYear, rateOn, rowStatus, scheduleTotals } from "@/modules/finance/loans";
import { card, Notices, one } from "../../inventory/shared";
import { addRateChangeAction, archiveLoanAction, extraPaymentAction, matchPaymentAction, recordPaymentAction, removeRateChangeAction, undoExtraPaymentAction, undoPaymentAction } from "../actions";

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const je = (n: number) => `JE-${String(n).padStart(4, "0")}`;
const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const statusText = { paid: "In the books", late: "Past due, not recorded", due: "Due this week", upcoming: "" } as const;

export default function Page({ params, searchParams }: PageProps<"/loans/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <LoanPage params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function LoanPage({ params, searchParams }: { params: PageProps<"/loans/[id]">["params"]; searchParams: PageProps<"/loans/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const data = await loadLoan(organization.id, id, today);
  if (!data) notFound();
  const { loan, rows, paid, next, matches, owed, othersOwed, othersCount, books } = data;
  const fmt = (c: bigint) => formatMoney(money(c, loan.entity.currency));
  const canRecord = hasRole(role, "MEMBER") && !loan.archivedAt;
  const isAdmin = hasRole(role, "ADMIN");
  const banks = canRecord
    ? await db.ledgerAccount.findMany({ where: { entityId: loan.entityId, archivedAt: null, type: "ASSET", code: { gte: "1000", lte: "1099" } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } })
    : [];
  const byNumber = new Map(loan.payments.map((p) => [p.number, p]));
  const totals = scheduleTotals(rows);
  const year = Number(today.slice(0, 4));
  const expected = owed + othersOwed;
  const differs = books !== expected;
  const late = rows.filter((r) => rowStatus(r, paid, today) === "late");
  const changes = loan.rateChanges.map((c) => ({ id: c.id, fromDate: c.fromDate.toISOString().slice(0, 10), rateMilli: c.rateMilli, note: c.note }));
  const rateNow = rateOn(today, loan.rateMilli, changes);
  const rateText = rateNow === loan.rateMilli ? formatRateMilli(loan.rateMilli) : `${formatRateMilli(rateNow)} now (started at ${formatRateMilli(loan.rateMilli)})`;
  const lastPaidDate = [...rows].reverse().find((r) => paid.has(r.number))?.date ?? null;

  return (
    <>
      <PageHeader
        title={loan.name}
        description={`${loan.entity.name}${loan.lender ? ` · ${loan.lender}` : ""} · ${rateText} a year · ${loan.kind === "LEVEL" ? "the same payment every month" : "the same principal every month, plus interest"}`}
      />
      <div className="mt-6 flex flex-col gap-4">
        <p className="text-sm">
          <Link href={`/loans?entity=${loan.entityId}`} className="text-accent hover:underline">
            ‹ Loans
          </Link>
          {isAdmin && (
            <>
              {" · "}
              <Link href={`/loans/${loan.id}/edit`} className="text-accent hover:underline">
                Change
              </Link>
            </>
          )}
          {loan.archivedAt ? <span className="ml-2 text-zinc-500">Archived</span> : null}
        </p>
        <Notices error={one(query.error)} done={one(query.done)} />

        <section className="grid gap-3 sm:grid-cols-4">
          {[
            ["Borrowed", fmt(loan.principal)],
            ["Owed (per the schedule)", fmt(owed)],
            [`Interest in ${year}`, fmt(interestInYear(rows, year))],
            ["Interest over the loan", fmt(totals.interest)],
          ].map(([k, val]) => (
            <div key={k} className={`${card} p-4`}>
              <p className="text-xs text-zinc-500">{k}</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{val}</p>
            </div>
          ))}
        </section>

        <section className={`${card} p-4 text-sm`}>
          <p>
            The books say{" "}
            <Link href={`/accounts/${loan.loanAccount.id}`} className="font-medium text-accent hover:underline">
              {loan.loanAccount.code} {loan.loanAccount.name}
            </Link>{" "}
            is <span className="font-semibold tabular-nums">{fmt(books)}</span> today
            {othersCount > 0 ? ` (${othersCount} other loan${othersCount === 1 ? "" : "s"} on this account: ${fmt(othersOwed)} per their schedules)` : ""}.
          </p>
          {differs ? (
            <p className="mt-1 text-warn">
              That&apos;s {fmt(books > expected ? books - expected : expected - books)} {books > expected ? "more" : "less"} than the schedule
              {othersCount > 0 ? "s" : ""}. Usually a payment that isn&apos;t matched yet, a payment booked differently, or the amount owed when
              the loan came onto the books (Opening balances) not matching the terms.
            </p>
          ) : (
            <p className="mt-1 text-good">That matches the schedule{othersCount > 0 ? "s" : ""}.</p>
          )}
          {late.length > 1 && <p className="mt-1 text-bad">{late.length} payments are past due and not recorded here. Record or match them in order.</p>}
        </section>

        {next && canRecord && (
          <section className={`${card} p-4`}>
            <h2 className="font-semibold">
              Next: payment #{next.number} of {fmt(next.payment)} due {shortDate(next.date)}
            </h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              {fmt(next.principal)} principal and {fmt(next.interest)} interest; {fmt(next.balance)} owed after it.
            </p>
            {matches.length > 0 && (
              <div className="mt-3">
                <h3 className="text-sm font-medium">Already in the books?</h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400">These transactions move money onto the loan account within 10 days of the due date.</p>
                <ul className="mt-2 space-y-2 text-sm">
                  {matches.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center gap-2">
                      <Link href={`/transactions/${m.id}`} className="text-accent hover:underline">
                        {je(m.entryNumber)}
                      </Link>
                      <span>
                        {shortDate(m.date)} · {m.memo} · {fmt(m.loanDebit)} to the loan
                        {m.interestDebit !== 0n ? `, ${fmt(m.interestDebit)} interest` : ""}
                      </span>
                      <span className="text-zinc-500">
                        {m.fit === "split" ? "(matches the schedule)" : m.fit === "whole" ? "(the whole payment is on the loan account)" : "(different amounts)"}
                      </span>
                      <form action={matchPaymentAction} className="flex items-center gap-2">
                        <input type="hidden" name="loan" value={loan.id} />
                        <input type="hidden" name="number" value={next.number} />
                        <input type="hidden" name="entry" value={m.id} />
                        {m.fit !== "split" && next.interest > 0n && (
                          <label className="flex items-center gap-1">
                            <input type="checkbox" name="moveInterest" value="yes" defaultChecked={m.fit === "whole"} />
                            Move {fmt(next.interest)} interest out of the loan account
                          </label>
                        )}
                        <button className={secondary}>This is payment #{next.number}</button>
                      </form>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <form action={recordPaymentAction} className="mt-4 flex flex-wrap items-end gap-3 text-sm">
              <input type="hidden" name="loan" value={loan.id} />
              <input type="hidden" name="number" value={next.number} />
              <label className="flex flex-col gap-1">
                Paid on
                <input type="date" name="date" defaultValue={next.date} required className={inputClass} />
              </label>
              <label className="flex flex-col gap-1">
                From
                <select name="paidFrom" defaultValue={loan.paidFromAccountId} className={inputClass}>
                  {banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <button className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:opacity-90">Record payment #{next.number}</button>
              <span className="w-full text-xs text-zinc-500">
                Records {fmt(next.principal)} off {loan.loanAccount.code}, {fmt(next.interest)} to {loan.interestAccount.code} {loan.interestAccount.name}, and{" "}
                {fmt(next.payment)} out of the bank. If the bank import already brought this payment in, match it above instead, or it counts twice.
              </span>
            </form>
          </section>
        )}
        {!next && <p className={`${card} p-4 text-sm text-good`}>Every payment is in the books: this loan is paid off.</p>}

        {(loan.extraPayments.length > 0 || (next && canRecord)) && (
          <section className={`${card} p-4`}>
            <h2 className="font-semibold">Extra principal payments</h2>
            {loan.extraPayments.length > 0 ? (
              <ul className="mt-2 text-sm">
                {loan.extraPayments.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 py-1.5 first:border-0 dark:border-zinc-900">
                    <span>
                      {shortDate(e.date.toISOString().slice(0, 10))}: {fmt(e.amount)} ·{" "}
                      <Link href={`/transactions/${e.entry.id}`} className="text-accent hover:underline">JE-{String(e.entry.number).padStart(4, "0")}</Link>
                    </span>
                    {isAdmin && !loan.archivedAt ? (
                      <form action={undoExtraPaymentAction}>
                        <input type="hidden" name="loan" value={loan.id} />
                        <input type="hidden" name="extra" value={e.id} />
                        <button className="text-xs underline">Undo</button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {next && canRecord ? (
              <form action={extraPaymentAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
                <input type="hidden" name="loan" value={loan.id} />
                <label className="flex flex-col gap-1">
                  Paid on
                  <input type="date" name="date" defaultValue={today} max={today} required className={inputClass} />
                </label>
                <label className="flex flex-col gap-1">
                  Extra amount
                  <input name="amount" inputMode="decimal" required placeholder="2500.00" className={`${inputClass} w-32`} />
                </label>
                <label className="flex flex-col gap-1">
                  From
                  <select name="paidFrom" defaultValue={loan.paidFromAccountId} className={inputClass}>
                    {banks.map((b) => (
                      <option key={b.id} value={b.id}>{b.code} {b.name}</option>
                    ))}
                  </select>
                </label>
                <button className={secondary}>Record extra payment</button>
                <span className="w-full text-xs text-zinc-500">
                  All of it comes off what&apos;s owed. The monthly payment (or monthly principal) stays the same and the loan ends sooner, with less interest; the schedule below is worked out again.
                </span>
              </form>
            ) : null}
          </section>
        )}

        {(changes.length > 0 || (next && canRecord)) && (
          <section className={`${card} p-4`}>
            <h2 className="font-semibold">Rate changes</h2>
            <p className="mt-1 text-xs text-zinc-500">For a variable-rate loan: the new rate applies to payments due on or after its date. Payments already in the books never change.</p>
            {changes.length > 0 ? (
              <ul className="mt-2 text-sm">
                {changes.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 py-1.5 first:border-0 dark:border-zinc-900">
                    <span>
                      From {shortDate(c.fromDate)}: {formatRateMilli(c.rateMilli)}
                      {c.note ? <span className="text-zinc-500"> · {c.note}</span> : null}
                    </span>
                    {isAdmin && !loan.archivedAt && !(lastPaidDate && c.fromDate <= lastPaidDate) ? (
                      <form action={removeRateChangeAction}>
                        <input type="hidden" name="loan" value={loan.id} />
                        <input type="hidden" name="change" value={c.id} />
                        <button className="text-xs underline">Remove</button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {next && canRecord ? (
              <form action={addRateChangeAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
                <input type="hidden" name="loan" value={loan.id} />
                <label className="flex flex-col gap-1">
                  New rate from
                  <input type="date" name="fromDate" required min={lastPaidDate ?? undefined} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1">
                  Yearly rate (%)
                  <input name="rate" inputMode="decimal" required placeholder="8.25" className={`${inputClass} w-24`} />
                </label>
                <label className="flex flex-col gap-1">
                  Note (optional)
                  <input name="note" maxLength={200} placeholder="Prime + 1%" className={inputClass} />
                </label>
                <button className={secondary}>Add rate change</button>
                <span className="w-full text-xs text-zinc-500">
                  {loan.kind === "LEVEL" && loan.payment === null
                    ? "The monthly payment is worked out again so the loan still ends on time."
                    : loan.kind === "LEVEL"
                      ? "The monthly payment stays the same, so the loan ends sooner or later."
                      : "The monthly principal stays the same; only the interest changes."}
                </span>
              </form>
            ) : null}
          </section>
        )}

        <section className={`${card} overflow-x-auto`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
            <h2 className="font-semibold">Payment schedule</h2>
            <div className="flex gap-2">
              {isAdmin && loan.payments.length > 0 && !loan.archivedAt && (
                <form action={undoPaymentAction}>
                  <input type="hidden" name="loan" value={loan.id} />
                  <button className={secondary}>Undo payment #{loan.payments.at(-1)!.number}</button>
                </form>
              )}
              {isAdmin && (
                <form action={archiveLoanAction}>
                  <input type="hidden" name="loan" value={loan.id} />
                  <input type="hidden" name="archive" value={loan.archivedAt ? "no" : "yes"} />
                  <button className={secondary}>{loan.archivedAt ? "Restore" : "Archive"}</button>
                </form>
              )}
            </div>
          </div>
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">#</th>
                <th className="px-4 py-2 font-medium">Due</th>
                <th className="px-4 py-2 text-right font-medium">Payment</th>
                <th className="px-4 py-2 text-right font-medium">Interest</th>
                <th className="px-4 py-2 text-right font-medium">Principal</th>
                <th className="px-4 py-2 text-right font-medium">Owed after</th>
                <th className="px-4 py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const status = rowStatus(r, paid, today);
                const p = byNumber.get(r.number);
                return (
                  <tr key={r.number} className="border-t border-zinc-200 dark:border-zinc-800">
                    <td className="px-4 py-1.5 tabular-nums">{r.number}</td>
                    <td className="px-4 py-1.5">{shortDate(r.date)}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums">{fmt(r.payment)}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums">{fmt(r.interest)}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums">{fmt(r.principal)}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums">{fmt(r.balance)}</td>
                    <td className={`px-4 py-1.5 ${status === "late" ? "text-bad" : status === "paid" ? "text-good" : ""}`}>
                      {p ? (
                        <>
                          <Link href={`/transactions/${p.entry.id}`} className="text-accent hover:underline">
                            {je(p.entry.number)}
                          </Link>
                          {p.interestMoveEntry ? (
                            <>
                              {" + "}
                              <Link href={`/transactions/${p.interestMoveEntry.id}`} className="text-accent hover:underline">
                                {je(p.interestMoveEntry.number)}
                              </Link>
                            </>
                          ) : null}
                        </>
                      ) : (
                        statusText[status]
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-zinc-300 font-medium dark:border-zinc-700">
                <td className="px-4 py-2" colSpan={2}>
                  Total
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(totals.payment)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(totals.interest)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(totals.principal)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
          {loan.note ? <p className="px-4 pb-4 text-sm text-zinc-600 dark:text-zinc-400">{loan.note}</p> : <div className="pb-2" />}
        </section>
      </div>
    </>
  );
}
