import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { directDepositSettings, prenoteOverview } from "@/modules/payroll/direct-deposit-data";
import { AchForm, LiveSwitch, MakePrenoteFile, TrialBanner } from "../direct-deposit-forms";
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
  const [dd, prenotes] = await Promise.all([directDepositSettings(organization.id, entity.id), prenoteOverview(organization.id, entity.id)]);
  const owner = hasRole(role, "OWNER");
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
      <section id="direct-deposit" className="flex flex-col gap-4 rounded-[10px] border border-line bg-panel p-5">
        <h2 className="text-sm font-semibold text-ink">Direct deposit</h2>
        {dd.live ? null : <TrialBanner />}
        {settings.saved ? (
          <>
            <LiveSwitch entityId={entity.id} live={dd.live} canChange={owner} />
            <p className="text-sm text-muted">
              ACH details from your bank (ask for &quot;ACH origination&quot; or &quot;NACHA file&quot; set-up). Augustan makes the file; you upload it to
              your bank. {owner ? "" : "Only an owner can change these."}
            </p>
            <AchForm entityId={entity.id} initial={dd.ach} canChange={owner} />
            <div id="prenotes" className="flex flex-col gap-2 border-t border-line pt-4">
              <h3 className="text-sm font-semibold text-ink">Prenotes</h3>
              <p className="text-sm text-muted">
                A prenote is a $0 entry your bank passes to each employee&apos;s bank to check the account number, so a typo is caught before a
                real paycheck bounces. Send one for each new account at least 3 banking days before its first real deposit. Optional, but banks
                recommend it. Changing an account&apos;s number clears its prenote.
              </p>
              {one(params.prenote) ? (
                <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
                  Prenote file made. <a href={`/payroll/prenotes/file?id=${encodeURIComponent(one(params.prenote)!)}`} className="font-medium underline">Download it</a> and upload it to your bank.
                </p>
              ) : null}
              {prenotes.accounts.length === 0 ? (
                <p className="text-sm text-muted">No working employee has a bank account on file yet.</p>
              ) : (
                <ul className="text-sm">
                  {prenotes.accounts.map((a) => (
                    <li key={a.id}>
                      {a.name} · account {a.slot} ••{a.last4} ·{" "}
                      {a.status.kind === "none" ? (
                        <span className="text-warn">no prenote yet</span>
                      ) : a.status.kind === "waiting" ? (
                        <span className="text-muted">prenote sent, clear from {a.status.clearOn}</span>
                      ) : (
                        <span className="text-good">prenote clear</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {owner && dd.live ? (
                <MakePrenoteFile entityId={entity.id} count={prenotes.accounts.filter((a) => a.status.kind === "none").length} />
              ) : (
                <p className="text-xs text-muted">{owner ? "Prenote files are real bank files: turn direct deposit on first." : "Only an owner can make prenote files."}</p>
              )}
              {owner && prenotes.files.length ? (
                <ul className="text-xs text-muted">
                  {prenotes.files.map((f) => (
                    <li key={f.id}>
                      {f.createdDate} · {f.entryCount} account{f.entryCount === 1 ? "" : "s"} ·{" "}
                      <a href={`/payroll/prenotes/file?id=${f.id}`} className="underline">{f.filename}</a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted">Save the settings above first.</p>
        )}
      </section>
      <p className="text-xs text-muted">
        Minimum wages are for {rates.year} from the U.S. Department of Labor. Some cities and counties set higher ones,
        which aren&apos;t included.
      </p>
    </div>
  );
}
