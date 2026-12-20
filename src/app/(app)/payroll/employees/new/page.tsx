import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { requireMember } from "@/lib/session";
import { filingStatuses, stateOptions } from "@/modules/payroll/employees";
import { minimumWageFor } from "@/modules/payroll/paycheck";
import { todayText, wageRulesFor } from "@/modules/payroll/payroll-data";
import { EmployeeForm } from "../../payroll-forms";
import { amountText, canSeePayroll, one, payrollCompany, PayrollNotAllowed } from "../../shared";

export default function NewEmployeePage({ searchParams }: PageProps<"/payroll/employees/new">) {
  return (
    <>
      <PageHeader title="Add employee" description="Their job, pay and W-4 withholding choices." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <NewEmployeeView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewEmployeeView({ searchParams }: { searchParams: PageProps<"/payroll/employees/new">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return <PayrollNotAllowed />;
  const params = await searchParams;
  const { entities, entity } = await payrollCompany(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  if (entity.locations.length === 0) {
    return <p className="mt-6 text-sm text-muted">Add a shop in Settings first: every employee works at one.</p>;
  }
  const rules = await wageRulesFor(entity.id);
  return (
    <div className="mt-6 flex max-w-3xl flex-col gap-4">
      <Link href={`/payroll${entities.length > 1 ? `?entity=${entity.id}` : ""}`} className="text-sm text-accent hover:underline">
        ‹ Payroll
      </Link>
      <section className="rounded-[10px] border border-line bg-panel p-5">
        <EmployeeForm
          entityId={entity.id}
          shops={entity.locations.map((l) => ({ value: l.id, label: l.name }))}
          states={stateOptions(rules.rates).map((s) => ({ value: s.code, label: s.name }))}
          filingStatuses={filingStatuses}
          initial={{
            locationId: entity.locations[0].id,
            hourlyRate: amountText(minimumWageFor(rules.state, rules.rates)),
            hiredOn: todayText(),
            homeState: rules.state,
            filingStatus: "SINGLE",
            w4Form: "CURRENT",
          }}
        />
      </section>
    </div>
  );
}
