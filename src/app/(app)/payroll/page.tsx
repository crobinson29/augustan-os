import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { requireMember } from "@/lib/session";

export default function PayrollPage() {
  return (
    <>
      <PageHeader title="Payroll" description="Wages, tips and payroll taxes for each shop." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <PayrollView />
      </Suspense>
    </>
  );
}

/** Not built yet: says what is coming and what Augustan needs to know first. */
async function PayrollView() {
  await requireMember();
  return (
    <div className="mt-6 flex flex-col gap-4">
      <section className="rounded-[10px] border border-dashed border-line bg-panel p-6 text-sm">
        <p className="font-medium text-ink">Being built</p>
        <p className="mt-1 text-muted">
          Payroll will <strong>calculate</strong> each pay run: wages, overtime, tips, withholding and the
          employer&apos;s taxes, with pay stubs, the journal entry, and an export for the tax deposits and filings.
          It does not pay anyone or file anything: that stays with your payroll service or accountant.
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-muted">
          <li>Paid every two weeks, hourly</li>
          <li>Card tips come through the POS and are paid with payroll; cash tips are kept after each shift and reported</li>
          <li>The demo uses Mississippi&apos;s minimum wage (the federal $7.25 an hour)</li>
          <li>Tax rates live in one file, checked and updated each December</li>
        </ul>
      </section>
      <p className="text-sm text-muted">
        Until then, wages are in{" "}
        <Link href="/reports/expenses" className="text-accent hover:underline">
          Reports → Expenses
        </Link>{" "}
        and the labor tiles on the{" "}
        <Link href="/" className="text-accent hover:underline">
          Dashboard
        </Link>
        .
      </p>
    </div>
  );
}
