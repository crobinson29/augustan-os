import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { vendorAchPreview } from "@/modules/operations/vendor-ach-data";
import { createVendorFileAction } from "./actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default function Page({ searchParams }: PageProps<"/bills/ach">) {
  return (
    <>
      <PageHeader title="ACH file for bill payments" description="Pay vendors straight into their bank accounts: a file you upload to your bank." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <AchView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function AchView({ searchParams }: { searchParams: PageProps<"/bills/ach">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  if (!hasRole(role, "ADMIN")) return <p className="mt-6 text-sm text-zinc-600">Only admins and owners can make ACH files.</p>;
  const payments = one(params.payments);
  const paymentIds = payments.split(",").filter(Boolean).slice(0, 500);
  const preview = await vendorAchPreview(organization.id, one(params.entity), paymentIds);
  if (!preview) return <p className="mt-6 text-sm text-zinc-600">Choose bills on <Link href="/bills/pay" className="underline">Pay bills</Link> first.</p>;
  const { entity, plan, live, achReady, effectiveDate, files } = preview;
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const isOwner = hasRole(role, "OWNER");
  const error = one(params.error);
  const done = one(params.done);
  const madeFile = one(params.file);
  const testHref = `/bills/ach/file?${new URLSearchParams({ entity: entity.id, payments })}`;

  return (
    <div className="mt-6 flex max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link href={`/bills/pay?entity=${entity.id}`} className="underline">‹ Pay bills</Link>
        <span className="text-zinc-500">{entity.name}</span>
      </div>
      {!live ? (
        <p role="note" className="rounded-lg border border-warn bg-warn-soft px-3 py-2 text-sm font-medium text-warn">
          Trial mode, no money will move. Only TEST files (account numbers all zeros) can be made until an owner turns ACH files on under{" "}
          <Link href={`/payroll/settings?entity=${entity.id}#direct-deposit`} className="underline">Payroll → Settings → Direct deposit</Link>.
        </p>
      ) : null}
      {error ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {done ? (
        <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
          {done}{" "}
          {madeFile && isOwner ? <a href={`/bills/ach/file?file=${madeFile}`} className="font-medium underline">Download the file</a> : null}
        </p>
      ) : null}

      <section className="rounded-[10px] border border-line bg-panel p-4">
        <h2 className="font-semibold">What goes in the file</h2>
        <p className="mt-1 text-sm text-muted">
          One payment per vendor, money leaving your account about {effectiveDate} (2 banking days after the file is made). The payments are already in the books
          from Pay bills: the file only tells the bank to send them. Each vendor&apos;s bank shows them which invoices were paid.
        </p>
        <table className="mt-3 w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-2 text-left font-medium">Vendor</th>
              <th className="py-2 text-left font-medium">Invoices</th>
              <th className="py-2 text-left font-medium">Account</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {plan.entries.length === 0 ? (
              <tr><td colSpan={4} className="py-3 text-zinc-500">No payments can go in a file{paymentIds.length ? ": see below why" : ": pay bills first, then come here from the message on Pay bills"}.</td></tr>
            ) : (
              plan.entries.map((e) => (
                <tr key={e.contactId} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="py-2"><Link href={`/customers/${e.contactId}`} className="underline-offset-2 hover:underline">{e.vendorName}</Link></td>
                  <td className="py-2 text-xs">{e.addenda || "–"}</td>
                  <td className="py-2">••••{e.last4}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(e.cents)}</td>
                </tr>
              ))
            )}
          </tbody>
          {plan.entries.length > 0 ? (
            <tfoot>
              <tr className="border-t border-zinc-200 font-medium dark:border-zinc-800">
                <td className="py-2" colSpan={3}>Total</td>
                <td className="py-2 text-right tabular-nums">{fmt(plan.total)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
        {plan.leftOut.length > 0 ? (
          <div className="mt-3">
            <h3 className="text-sm font-medium">Left out</h3>
            <ul className="mt-1 list-disc pl-5 text-sm text-muted">
              {plan.leftOut.map((l, i) => (
                <li key={i}>{l.vendorName}, {fmt(l.cents)}: {l.reason}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {preview.missing > 0 ? <p className="mt-2 text-sm text-bad">{preview.missing} payment{preview.missing === 1 ? " wasn't" : "s weren't"} found for this company.</p> : null}

        {plan.entries.length > 0 ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <a href={testHref} className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900">
              Download TEST file
            </a>
            {live && isOwner && achReady ? (
              <form action={createVendorFileAction}>
                <input type="hidden" name="entity" value={entity.id} />
                <input type="hidden" name="payments" value={payments} />
                <button className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-white">Make the real file ({fmt(plan.total)})</button>
              </form>
            ) : (
              <span className="text-sm text-muted">
                {!isOwner ? "Only an owner can make the real file." : !achReady ? "Enter your bank's ACH details under Payroll → Settings → Direct deposit first." : "Real files are off (trial mode)."}
              </span>
            )}
          </div>
        ) : null}
      </section>

      {files.length > 0 ? (
        <section className="rounded-[10px] border border-line bg-panel p-4">
          <h2 className="font-semibold">Real files made</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {files.map((f) => (
              <li key={f.id}>
                {f.createdAt.toLocaleDateString("en-US")} · {f.entryCount} vendor{f.entryCount === 1 ? "" : "s"} · <span className="tabular-nums">{fmt(f.totalCents)}</span> · sent about{" "}
                {f.effectiveDate.toISOString().slice(0, 10)}
                {isOwner ? (
                  <>
                    {" "}· <a href={`/bills/ach/file?file=${f.id}`} className="underline">Download again</a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-zinc-600">
            Did the bank send a payment back?{" "}
            <Link href={`/bank/returns?entity=${entity.id}`} className="underline">
              Record it on Bank → Returned payments
            </Link>
            : its bills become owed again.
          </p>
        </section>
      ) : null}
    </div>
  );
}
