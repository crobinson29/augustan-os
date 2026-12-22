import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { loadCreditLine } from "@/modules/finance/credit-line-data";
import { available, interestEstimate } from "@/modules/finance/credit-lines";
import { loanAccountChoices } from "@/modules/finance/loan-data";
import { formatRateMilli } from "@/modules/finance/loans";
import { card, Notices, one } from "../../../inventory/shared";
import { archiveCreditLineAction, creditActivityAction, undoCreditActivityAction, updateCreditLineAction } from "../actions";
import { CreditLineFields } from "../line-fields";

const kindWords = { DRAW: "Draw", REPAYMENT: "Repayment", INTEREST: "Interest" } as const;
const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";

export default function Page({ params, searchParams }: PageProps<"/loans/credit/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <LinePage params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function LinePage({ params, searchParams }: { params: PageProps<"/loans/credit/[id]">["params"]; searchParams: PageProps<"/loans/credit/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const data = await loadCreditLine(organization.id, id, today);
  if (!data) notFound();
  const { line, owed, books } = data;
  const fmt = (c: bigint) => formatMoney(money(c, line.entity.currency));
  const dec = (c: bigint) => toDecimalString(money(c, line.entity.currency));
  const canRecord = hasRole(role, "MEMBER") && !line.archivedAt;
  const isAdmin = hasRole(role, "ADMIN");
  const banks = canRecord
    ? await db.ledgerAccount.findMany({ where: { entityId: line.entityId, archivedAt: null, type: "ASSET", code: { gte: "1000", lte: "1099" } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } })
    : [];
  const estimate = interestEstimate(owed, line.rateMilli);
  const choices = isAdmin ? await loanAccountChoices(line.entityId) : null;

  return (
    <>
      <PageHeader title={line.name} description={`${line.entity.name}${line.lender ? ` · ${line.lender}` : ""} · line of credit${line.rateMilli !== null ? ` · ${formatRateMilli(line.rateMilli)} a year` : ""}`} />
      <div className="mt-6 flex flex-col gap-4">
        <Link href={`/loans?entity=${line.entityId}`} className="text-sm text-accent hover:underline">‹ Loans</Link>
        <Notices error={one(query.error)} done={one(query.done)} />

        <section className={`${card} grid gap-4 p-4 sm:grid-cols-4`}>
          <div><span className="block text-xs text-zinc-500">Owed</span><span className="text-xl font-semibold tabular-nums">{fmt(owed)}</span></div>
          <div><span className="block text-xs text-zinc-500">Credit limit</span><span className="text-xl font-semibold tabular-nums">{fmt(line.creditLimit)}</span></div>
          <div><span className="block text-xs text-zinc-500">Available to draw</span><span className="text-xl font-semibold tabular-nums">{fmt(available(line.creditLimit, owed))}</span></div>
          <div>
            <span className="block text-xs text-zinc-500">Interest a month, about</span>
            <span className="text-xl font-semibold tabular-nums">{estimate === null ? "—" : fmt(estimate)}</span>
          </div>
          <p className="text-sm sm:col-span-4">
            The books show {fmt(books)} on{" "}
            <Link href={`/accounts/${line.account.id}`} className="text-accent hover:underline">{line.account.code} {line.account.name}</Link>
            {books === owed ? <span className="text-good"> — that matches.</span> : <span className="text-warn"> — that differs from what&apos;s recorded here (other loans on the account, or entries made elsewhere).</span>}
          </p>
        </section>

        {canRecord && (
          <section className={`${card} p-4`}>
            <h2 className="font-semibold">Record a draw, repayment or interest</h2>
            <form action={creditActivityAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
              <input type="hidden" name="line" value={line.id} />
              <label className="flex flex-col gap-1">
                What
                <select name="kind" className={inputClass}>
                  <option value="DRAW">Draw (borrowed)</option>
                  <option value="REPAYMENT">Repayment</option>
                  <option value="INTEREST">Interest charged</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">Date<input type="date" name="date" defaultValue={today} max={today} required className={inputClass} /></label>
              <label className="flex flex-col gap-1">Amount<input name="amount" inputMode="decimal" required placeholder="2500.00" className={`${inputClass} w-32`} /></label>
              <label className="flex flex-col gap-1">
                Bank account
                <select name="bank" defaultValue={line.bankAccountId} className={inputClass}>
                  {banks.map((b) => <option key={b.id} value={b.id}>{b.code} {b.name}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2"><input type="checkbox" name="toBalance" value="yes" /> Interest added to the balance (not paid from the bank)</label>
              <button className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:opacity-90">Record</button>
              <span className="w-full text-xs text-zinc-500">
                A draw moves money into the bank and adds to what&apos;s owed; a repayment does the opposite. Interest from the lender&apos;s statement goes to {line.interestAccount.code} {line.interestAccount.name}.
                If the bank import already brought it in, don&apos;t record it again here.
              </span>
            </form>
          </section>
        )}

        <section className={`${card} overflow-x-auto`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
            <h2 className="font-semibold">Activity</h2>
            <div className="flex gap-2">
              {isAdmin && !line.archivedAt && line.activity.length > 0 && (
                <form action={undoCreditActivityAction}>
                  <input type="hidden" name="line" value={line.id} />
                  <button className={secondary}>Undo the newest</button>
                </form>
              )}
              {isAdmin && (
                <form action={archiveCreditLineAction}>
                  <input type="hidden" name="line" value={line.id} />
                  <input type="hidden" name="archive" value={line.archivedAt ? "no" : "yes"} />
                  <button className={secondary}>{line.archivedAt ? "Restore" : "Archive"}</button>
                </form>
              )}
            </div>
          </div>
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-4 py-2 font-medium">What</th>
                <th className="px-4 py-2 text-right font-medium">Amount</th>
                <th className="px-4 py-2 font-medium">Entry</th>
              </tr>
            </thead>
            <tbody>
              {line.activity.map((a) => (
                <tr key={a.id} className="border-t border-zinc-200 dark:border-zinc-800">
                  <td className="px-4 py-2 tabular-nums">{a.date.toISOString().slice(0, 10)}</td>
                  <td className="px-4 py-2">{kindWords[a.kind]}{a.kind === "INTEREST" ? (a.toBalance ? ", added to the balance" : ", paid from the bank") : ""}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{fmt(a.amount)}</td>
                  <td className="px-4 py-2"><Link href={`/transactions/${a.entry.id}`} className="text-accent hover:underline">JE-{String(a.entry.number).padStart(4, "0")}</Link></td>
                </tr>
              ))}
              <tr className="border-t border-zinc-200 text-zinc-500 dark:border-zinc-800">
                <td className="px-4 py-2 tabular-nums">{line.startDate.toISOString().slice(0, 10)}</td>
                <td className="px-4 py-2">Owed when tracking started</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(line.startBalance)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </section>

        {choices && (
          <details className={`${card} p-4`}>
            <summary className="cursor-pointer font-semibold">Change the details</summary>
            <form action={updateCreditLineAction} className="mt-3 flex flex-col gap-3">
              <input type="hidden" name="line" value={line.id} />
              <CreditLineFields
                choices={choices}
                today={today}
                locked={line.activity.length > 0}
                values={{
                  name: line.name,
                  lender: line.lender,
                  note: line.note,
                  limit: dec(line.creditLimit),
                  rate: line.rateMilli === null ? "" : formatRateMilli(line.rateMilli).replace("%", ""),
                  startBalance: dec(line.startBalance),
                  startDate: line.startDate.toISOString().slice(0, 10),
                  accountId: line.accountId,
                  interestAccountId: line.interestAccountId,
                  bankAccountId: line.bankAccountId,
                }}
              />
              <div><button className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">Save</button></div>
            </form>
          </details>
        )}
      </div>
    </>
  );
}
