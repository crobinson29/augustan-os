import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { requireMember } from "@/lib/session";
import { stateOptions } from "@/modules/payroll/employees";
import { minimumWageFor } from "@/modules/payroll/paycheck";
import { loadPayrollSettings, todayText } from "@/modules/payroll/payroll-data";
import { ratesOrLatest } from "@/modules/payroll/tax-rates";
import { SettingsForm } from "../payroll-forms";
import { amountText, canSeePayroll, one, payrollCompany, PayrollNotAllowed, perHour } from "../shared";

export default function PayrollSettingsPage({ searchParams }: PageProps<"/payroll/settings">) {
  return (
    <>
      <PageHeader title="Payroll settings" description="The state, pay schedule, how card tips are paid, and the employer's tax IDs." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <SettingsView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function SettingsView({ searchParams }: { searchParams: PageProps<"/payroll/settings">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return <PayrollNotAllowed />;
  const params = await searchParams;
  const { entities, entity } = await payrollCompany(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  const settings = await loadPayrollSettings(entity.id);
  const { rates } = ratesOrLatest(todayText());
  // Each state with its minimum wage, so the choice shows what it changes.
  const states = [
    // Nothing chosen until the company saves its own settings: no state is assumed.
    ...(settings.saved ? [] : [{ value: "", label: "Choose the state…" }]),
    ...stateOptions(rates).map((s) => ({ value: s.code, label: `${s.name} (${perHour(minimumWageFor(s.code, rates))})` })),
  ];
  const bps = settings.stateUnemploymentRateBps;
  return (
    <div className="mt-6 flex max-w-3xl flex-col gap-4">
      <Link href={`/payroll${entities.length > 1 ? `?entity=${entity.id}` : ""}`} className="text-sm text-accent hover:underline">
        ‹ Payroll
      </Link>
      <section className="rounded-[10px] border border-line bg-panel p-5">
        {entities.length > 1 ? <p className="mb-4 text-sm font-medium text-ink">{entity.name}</p> : null}
        <SettingsForm
          entityId={entity.id}
          states={states}
          initial={{
            workState: settings.saved ? settings.workState : "",
            payFrequency: settings.payFrequency,
            cardTipPayout: settings.cardTipPayout,
            depositSchedule: settings.depositSchedule,
            stateUnemploymentRate: bps === null ? "" : `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, "0")}`,
            stateUnemploymentWageBase: amountText(settings.stateUnemploymentWageBase),
            federalEin: settings.federalEin ?? "",
            stateWithholdingId: settings.stateWithholdingId ?? "",
            stateUnemploymentId: settings.stateUnemploymentId ?? "",
            employerAddress: settings.employerAddress ?? "",
          }}
        />
      </section>
      <p className="text-xs text-muted">
        Minimum wages are for {rates.year} from the U.S. Department of Labor. Some cities and counties set higher ones,
        which aren&apos;t included.
      </p>
    </div>
  );
}
