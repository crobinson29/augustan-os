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
        <p className="font-medium text-ink">Coming soon</p>
        <p className="mt-1 text-muted">
          Payroll will record each pay run (wages, tips, taxes withheld and the employer&apos;s share) per shop, so
          labor cost on the dashboard comes straight from payroll. Before it can be built we need to know:
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-muted">
          <li>Which state&apos;s minimum wage applies (each shop has 10–15 hourly staff: about half at minimum wage, the rest at minimum + $2, and a manager at minimum + $8)</li>
          <li>How often they are paid (weekly, every two weeks, twice a month)</li>
          <li>Whether staff earn tips, and how tips are paid out</li>
          <li>Who runs payroll and files payroll taxes today (a payroll service, the accountant, or you)</li>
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
