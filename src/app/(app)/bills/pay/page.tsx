import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { inputClass } from "@/components/form";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { AGING_BUCKETS, agingBucket, agingSummary } from "@/modules/operations/bills";
import { openBills, payFromAccounts } from "@/modules/operations/bill-pay-data";
import { formatInvoiceNumber } from "@/modules/operations/invoices";
import { payBillsAction } from "./actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default function Page({ searchParams }: PageProps<"/bills/pay">) {
  return (
    <>
      <PageHeader title="Pay bills" description="What you owe vendors by how late it is, and paying several bills at once." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <PayBills searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function PayBills({ searchParams }: { searchParams: PageProps<"/bills/pay">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, currency: true },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  const [bills, accounts] = await Promise.all([openBills(entity.id), payFromAccounts(entity.id)]);
  const today = new Date();
  const aging = agingSummary(bills, today);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const canPay = hasRole(role, "MEMBER");
  const error = one(params.error);
  const done = one(params.done);
  const bank = accounts.find((a) => a.code === "1010") ?? accounts[0];

  return (
    <div className="mt-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link href="/bills" className="underline">‹ Bills</Link>
        {entities.length > 1
          ? entities.filter((e) => e.id !== entity.id).map((e) => (
              <Link key={e.id} href={`/bills/pay?entity=${e.id}`} className="underline">Switch to {e.name}</Link>
            ))
          : null}
        <a href={`/bills/pay/export?entity=${entity.id}`} className="ml-auto underline">Download payment list (CSV)</a>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {done ? (
        <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
          {done}
          {one(params.checks) ? (
            <>
              {" "}
              <a href={`/bills/checks?${new URLSearchParams({ payments: one(params.checks)! })}`} className="font-medium underline">
                Print the checks (PDF)
              </a>
            </>
          ) : one(params.paid) && hasRole(role, "ADMIN") ? (
            <>
              {" "}
              <Link href={`/bills/ach?${new URLSearchParams({ entity: entity.id, payments: one(params.paid) })}`} className="font-medium underline">
                Pay them by ACH file instead of checks
              </Link>
            </>
          ) : null}
        </p>
      ) : null}

      <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <h2 className="px-4 pt-3 font-semibold">How late: what you owe each vendor</h2>
        <table className="mt-2 w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Vendor</th>
              {AGING_BUCKETS.map((b) => (
                <th key={b.key} className="py-2 pr-4 text-right font-medium">{b.label}</th>
              ))}
              <th className="py-2 pr-4 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {aging.vendors.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-3 text-zinc-500">Nothing owed. Every recorded bill is paid.</td></tr>
            ) : (
              aging.vendors.map((v) => (
                <tr key={v.vendor} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-2">{v.vendor}</td>
                  {AGING_BUCKETS.map((b) => (
                    <td key={b.key} className={`py-2 pr-4 text-right tabular-nums ${b.key !== "current" && v.totals[b.key] > 0n ? "text-bad" : ""}`}>
                      {v.totals[b.key] === 0n ? "–" : fmt(v.totals[b.key])}
                    </td>
                  ))}
                  <td className="py-2 pr-4 text-right font-medium tabular-nums">{fmt(v.total)}</td>
                </tr>
              ))
            )}
          </tbody>
          {aging.vendors.length > 0 ? (
            <tfoot>
              <tr className="border-t border-zinc-200 font-medium dark:border-zinc-800">
                <td className="px-4 py-2">All vendors</td>
                {AGING_BUCKETS.map((b) => (
                  <td key={b.key} className="py-2 pr-4 text-right tabular-nums">{aging.totals[b.key] === 0n ? "–" : fmt(aging.totals[b.key])}</td>
                ))}
                <td className="py-2 pr-4 text-right tabular-nums">{fmt(aging.total)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </section>

      {bills.length > 0 ? (
        <form action={payBillsAction} className="flex flex-col gap-3">
          <input type="hidden" name="entity" value={entity.id} />
          <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
            <table className="w-full text-sm">
              <thead className="text-xs text-zinc-500">
                <tr>
                  <th className="w-10 px-4 py-2"><span className="sr-only">Pay</span></th>
                  <th className="py-2 pr-4 text-left font-medium">Bill</th>
                  <th className="py-2 pr-4 text-left font-medium">Vendor</th>
                  <th className="py-2 pr-4 text-left font-medium">Due</th>
                  <th className="py-2 pr-4 text-left font-medium">How late</th>
                  <th className="py-2 pr-4 text-right font-medium">Still owed</th>
                </tr>
              </thead>
              <tbody>
                {bills.map((b) => {
                  const bucket = agingBucket(b.dueDate, today);
                  return (
                    <tr key={b.id} className="border-t border-zinc-100 dark:border-zinc-900">
                      <td className="px-4 py-2">
                        {canPay ? <input type="checkbox" name="bill" value={b.id} aria-label={`Pay ${formatInvoiceNumber("BILL", b.number)}`} /> : null}
                      </td>
                      <td className="py-2 pr-4">
                        <Link href={`/bills/${b.id}`} className="underline">{formatInvoiceNumber("BILL", b.number)}</Link>
                        {b.reference ? <span className="ml-2 text-xs text-zinc-500">{b.reference}</span> : null}
                      </td>
                      <td className="py-2 pr-4">{b.vendor}</td>
                      <td className="py-2 pr-4 tabular-nums">{toDateInput(b.dueDate)}</td>
                      <td className={`py-2 pr-4 ${bucket === "current" ? "text-zinc-500" : "text-bad"}`}>
                        {AGING_BUCKETS.find((x) => x.key === bucket)!.label}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">{fmt(b.balance)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          {canPay ? (
            accounts.length === 0 ? (
              <p className="text-sm text-zinc-600">This company has no bank or cash account to pay from.</p>
            ) : (
              <div className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-950">
                <label>
                  <span className="font-medium">Pay from</span>
                  <select name="account" defaultValue={bank?.id} className={inputClass}>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="font-medium">Payment date</span>
                  <input type="date" name="date" required defaultValue={toDateInput(today)} className={inputClass} />
                </label>
                <label>
                  <span className="font-medium">First check number</span>
                  <input name="firstCheck" inputMode="numeric" placeholder="Not paying by check" className={`${inputClass} w-44`} />
                </label>
                <button className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:opacity-90">Pay selected in full</button>
                <p className="w-full text-xs text-zinc-500">
                  Each ticked bill is paid in full: one payment entry per bill, all recorded together or not at all. To pay part of a bill, open it.
                  Paying by check: type the first check number; each vendor gets one check (their bills together), numbered in vendor order, ready to print.
                </p>
              </div>
            )
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
