// The yearly 1099 list (Module 8): what each vendor was paid by cash, check or bank transfer,
// and who needs a 1099-NEC. Card payments are left out (card companies report those).
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { vendorPayments } from "@/modules/operations/vendor-data";
import { maskedTaxId } from "@/lib/tax-ids";
import { necThreshold, vendor1099s } from "@/modules/operations/vendors";

const card = "rounded-[10px] border border-line bg-panel p-5";

export default function Vendor1099Page({ searchParams }: PageProps<"/customers/1099">) {
  return (
    <>
      <PageHeader title="1099 list" description="Vendors you paid for services, by year, and who needs a Form 1099-NEC." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <List searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/customers/1099">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const thisYear = new Date().getUTCFullYear();
  const asked = Number(Array.isArray(params.year) ? params.year[0] : params.year);
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= thisYear ? asked : thisYear - (new Date().getUTCMonth() < 3 ? 1 : 0);
  const rows = vendor1099s(await vendorPayments(organization.id, year), year);
  const threshold = necThreshold(year);
  const fmt = (n: bigint) => formatMoney(money(n, organization.baseCurrency));
  const needed = rows.filter((r) => r.needs1099);
  const missingW9 = needed.filter((r) => !r.w9OnFile);
  const missingTaxId = needed.filter((r) => !r.taxIdLast4);
  const years = [thisYear - 2, thisYear - 1, thisYear];

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {years.map((y) => (
          <Link key={y} href={`/customers/1099?year=${y}`} className={`rounded-full border px-3 py-1 text-sm ${y === year ? "border-accent bg-accent text-white" : "border-line hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}>
            {y}
          </Link>
        ))}
        <a href={`/customers/1099/export?year=${year}`} className="ml-auto rounded-md border border-line px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">Download CSV</a>
        {hasRole(role, "ADMIN") ? (
          <Link href={`/customers/1099/efile?year=${year}`} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90">File in IRIS</Link>
        ) : null}
      </div>

      <section className={card}>
        <p className="text-sm">
          <strong>{needed.length}</strong> vendor{needed.length === 1 ? "" : "s"} need a 1099-NEC for {year} (marked 1099 and paid {fmt(threshold.amount)} or more by cash, check or bank transfer).
          {missingW9.length > 0 ? <span className="text-warn"> {missingW9.length} without a W-9 on file: ask for one before January.</span> : null}
          {missingTaxId.length > 0 ? <span className="text-warn"> {missingTaxId.length} without a tax ID: an admin can add it from the W-9 on the vendor&apos;s Details.</span> : null}
        </p>
        <p className="mt-1 text-xs text-muted">
          Forms are due to vendors and the IRS by January 31. Payments by credit card are left out: the card company reports them.
          {threshold.checked ? "" : ` The ${year} threshold isn't confirmed yet; ${fmt(threshold.amount)} is the latest known figure.`} Tick &quot;Pay for services (1099)&quot; and &quot;W-9 on file&quot; on each vendor&apos;s Details.
        </p>
      </section>

      <section className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="py-1.5 font-medium">Vendor</th>
              <th className="py-1.5 font-medium">1099</th>
              <th className="py-1.5 font-medium">W-9</th>
              <th className="py-1.5 font-medium">Tax ID</th>
              <th className="py-1.5 text-right font-medium">Paid</th>
              <th className="py-1.5 text-right font-medium">By card</th>
              <th className="py-1.5 text-right font-medium">Reportable</th>
              <th className="py-1.5 font-medium" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.contactId} className="border-b border-line/60">
                <td className="py-1.5"><Link href={`/customers/${r.contactId}`} className="text-accent hover:underline">{r.name}</Link></td>
                <td className="py-1.5 text-xs">{r.is1099 ? "Yes" : <span className="text-muted">No</span>}</td>
                <td className="py-1.5 text-xs">{r.w9OnFile ? "On file" : r.is1099 ? <span className="text-warn">Missing</span> : <span className="text-muted">–</span>}</td>
                <td className="py-1.5 text-xs tabular-nums">
                  {r.taxIdKind && r.taxIdLast4 ? maskedTaxId(r.taxIdKind, r.taxIdLast4) : r.needs1099 ? <span className="text-warn">Missing</span> : <span className="text-muted">–</span>}
                </td>
                <td className="py-1.5 text-right tabular-nums">{fmt(r.paid)}</td>
                <td className="py-1.5 text-right tabular-nums text-muted">{fmt(r.byCard)}</td>
                <td className="py-1.5 text-right tabular-nums">{fmt(r.reportable)}</td>
                <td className="py-1.5 pl-3 text-xs">{r.needs1099 ? <span className="rounded bg-accent/10 px-1.5 py-0.5 text-accent">Needs 1099</span> : null}</td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr><td colSpan={8} className="py-6 text-center text-muted">No bill payments recorded in {year}.</td></tr>
            ) : null}
          </tbody>
        </table>
      </section>
    </div>
  );
}
