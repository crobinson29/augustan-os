import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { bankSummary } from "@/modules/payroll/direct-deposit-data";
import { BankAccountsForm } from "../../direct-deposit-forms";
import { describePayChange, employmentStatus, filingStatuses, stateOptions, terminationReasons } from "@/modules/payroll/employees";
import { minimumWageFor } from "@/modules/payroll/paycheck";
import { isEmptyLine } from "@/modules/payroll/pay-runs";
import { dayText, loadEmployee, todayText, wageRulesFor } from "@/modules/payroll/payroll-data";
import { EmployeeForm, PayButtons } from "../../payroll-forms";
import { formatPhone } from "@/lib/sms-format";
import { smsConfigured } from "@/lib/sms";
import { saveTextsAction } from "../../texts-actions";
import { amountText, canSeePayroll, longDate, PayrollNotAllowed, perHour, statusBadge, statusLabel, usd } from "../../shared";

export default function EmployeePage({ params, searchParams }: PageProps<"/payroll/employees/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
      <EmployeeView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function EmployeeView({ params, searchParams }: { params: PageProps<"/payroll/employees/[id]">["params"]; searchParams: PageProps<"/payroll/employees/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return <PayrollNotAllowed />;
  const { id } = await params;
  const found = await loadEmployee(organization.id, id);
  if (!found) notFound();
  const { employee: e, now } = found;
  const today = todayText();
  const status = employmentStatus(now.terminatedOn, today);
  const rules = await wageRulesFor(e.entityId);
  const minimum = minimumWageFor(rules.state, rules.rates);
  const shops = await db.location.findMany({
    where: { entityId: e.entityId, OR: [{ archivedAt: null }, { id: e.locationId }] },
    orderBy: [{ code: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  });
  const multiCompany = (await db.entity.count({ where: { organizationId: organization.id, archivedAt: null } })) > 1;
  // Their paychecks, newest first (lines with hours or tips; voided runs shown as such).
  const paychecks = (
    await db.payRunLine.findMany({
      where: { employeeId: e.id },
      include: { payRun: { select: { id: true, payDate: true, periodStart: true, periodEnd: true, status: true } } },
      orderBy: { payRun: { payDate: "desc" } },
      take: 60,
    })
  ).filter((l) => !isEmptyLine(l));
  const owner = hasRole(role, "OWNER");
  const banks = await bankSummary(organization.id, e.id);
  const bank1 = banks.find((b) => b.slot === 1) ?? null;
  const bank2 = banks.find((b) => b.slot === 2) ?? null;

  return (
    <>
      <PageHeader title={`${e.firstName} ${e.lastName}`} description={[e.jobTitle, e.location.name].filter(Boolean).join(" · ")} />
      <div className="mt-6 flex flex-col gap-4">
        <Link href={`/payroll${multiCompany ? `?entity=${e.entityId}` : ""}`} className="text-sm text-accent hover:underline">
          ‹ Payroll
        </Link>
        <div className="grid gap-6 xl:grid-cols-[24rem_1fr]">
          <div className="flex flex-col gap-6">
            <section className="rounded-[10px] border border-line bg-panel p-5">
              <p className="text-[13px] text-muted">Hourly pay</p>
              <p className={`mt-1 text-3xl font-semibold tabular-nums ${status !== "terminated" && e.hourlyRate < minimum ? "text-bad" : "text-ink"}`}>
                {perHour(e.hourlyRate)}
              </p>
              <p className="mt-1 text-sm text-muted">
                {status === "active"
                  ? `Working since ${longDate(now.hiredOn)}`
                  : status === "leaving"
                    ? `Last day ${longDate(now.terminatedOn!)}`
                    : `Left ${longDate(now.terminatedOn!)}${e.terminationReason ? ` (${e.terminationReason})` : ""}`}
              </p>
              {status !== "terminated" && e.hourlyRate < minimum ? (
                <p className="mt-2 text-sm text-bad">
                  Below {rules.rates.states[rules.state].name}&apos;s minimum wage of {perHour(minimum)}.
                </p>
              ) : null}
              <PayButtons
                id={e.id}
                today={today}
                terminated={now.terminatedOn !== null}
                rateText={perHour(e.hourlyRate)}
                reasons={terminationReasons}
              />
            </section>

            <section className="rounded-[10px] border border-line bg-panel p-5">
              <h2 className="mb-3 text-sm font-semibold text-ink">Direct deposit</h2>
              {owner ? (
                <BankAccountsForm
                  employeeId={e.id}
                  first={bank1 ? { accountType: bank1.accountType, last4: bank1.last4 } : null}
                  second={
                    bank2
                      ? {
                          accountType: bank2.accountType,
                          last4: bank2.last4,
                          splitKind: bank2.split?.kind ?? "FIXED",
                          splitValue: bank2.split ? (bank2.split.kind === "FIXED" ? amountText(bank2.split.cents) : String(bank2.split.bp / 100)) : "",
                        }
                      : null
                  }
                />
              ) : (
                <p className="text-sm text-muted">
                  {bank1 ? `${bank1.accountType === "SAVINGS" ? "Savings" : "Checking"} ••••${bank1.last4}${bank2 ? ` and ••••${bank2.last4}` : ""}` : "No bank account: paper check."}{" "}
                  Only an owner can see or change bank details.
                </p>
              )}
            </section>

            <section className="rounded-[10px] border border-line bg-panel">
              <h2 className="border-b border-line px-5 py-3 text-sm font-semibold text-ink">Paychecks</h2>
              {paychecks.length === 0 ? (
                <p className="px-5 py-3 text-sm text-muted">No paychecks yet.</p>
              ) : (
                <ol className="divide-y divide-line">
                  {paychecks.map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                      <div>
                        <Link href={`/payroll/runs/${p.payRun.id}`} className="text-ink hover:text-accent hover:underline">
                          Paid {longDate(dayText(p.payRun.payDate))}
                        </Link>
                        <p className="mt-0.5 text-xs text-muted">
                          {usd(p.grossPay)} gross · {usd(p.netPay)} take-home{" "}
                          {p.payRun.status !== "APPROVED" ? <span className={statusBadge[p.payRun.status]}>{statusLabel[p.payRun.status]}</span> : null}
                        </p>
                      </div>
                      <a
                        href={`/payroll/runs/${p.payRun.id}/stubs?line=${p.id}`}
                        target="_blank"
                        rel="noopener"
                        className="shrink-0 text-accent hover:underline"
                      >
                        Stub (PDF)
                      </a>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className="rounded-[10px] border border-line bg-panel">
              <h2 className="border-b border-line px-5 py-3 text-sm font-semibold text-ink">Pay history</h2>
              <ol className="divide-y divide-line">
                {e.payChanges.map((c) => (
                  <li key={c.id} className="px-5 py-3 text-sm">
                    <p className="text-ink">{describePayChange(c)}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {longDate(dayText(c.effectiveOn))}
                      {c.note ? ` · ${c.note}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <section className="rounded-[10px] border border-line bg-panel p-5">
            <h2 className="mb-4 text-sm font-semibold text-ink">Details</h2>
            <EmployeeForm
              id={e.id}
              ssnLast4={e.ssnLast4}
              entityId={e.entityId}
              shops={shops.map((s) => ({ value: s.id, label: s.name }))}
              states={stateOptions(rules.rates).map((s) => ({ value: s.code, label: s.name }))}
              filingStatuses={filingStatuses}
              initial={{
                firstName: e.firstName,
                lastName: e.lastName,
                locationId: e.locationId,
                jobTitle: e.jobTitle,
                hiredOn: now.hiredOn,
                email: e.email,
                addressLine1: e.addressLine1,
                addressLine2: e.addressLine2,
                city: e.city,
                homeState: e.homeState,
                postalCode: e.postalCode,
                filingStatus: e.filingStatus,
                w4Form: e.w4Form,
                w4Allowances: e.w4Allowances ? String(e.w4Allowances) : "",
                w4Step2: e.w4Step2,
                w4Step3Credits: amountText(e.w4Step3Credits),
                w4Step4aOther: amountText(e.w4Step4aOther),
                w4Step4bDeduction: amountText(e.w4Step4bDeduction),
                w4Step4cExtra: amountText(e.w4Step4cExtra),
                ilLine1: e.ilLine1 ? String(e.ilLine1) : "",
                ilLine2: e.ilLine2 ? String(e.ilLine2) : "",
                stateAllowances: e.stateAllowances ? String(e.stateAllowances) : "",
                stateDependents: e.stateDependents ? String(e.stateDependents) : "",
                stateExtra: amountText(e.stateExtra),
              }}
            />
          </section>

          <section id="texts" className="rounded-[10px] border border-line bg-panel p-5">
            <h2 className="mb-1 text-sm font-semibold text-ink">Schedule texts</h2>
            <TextsMessage searchParams={searchParams} />
            {e.textsOptOutAt ? (
              <p className="text-sm text-muted">
                They replied STOP on {longDate(e.textsOptOutAt.toISOString().slice(0, 10))}: nobody can text them until they turn texts on again in the staff app,
                or a manager records that they agreed again.
              </p>
            ) : null}
            {e.textsOptInAt && !e.textsOptOutAt ? (
              <p className="text-sm text-muted">
                On since {longDate(e.textsOptInAt.toISOString().slice(0, 10))} ({e.textsOptInBy === "staff" ? "they turned it on in the staff app" : "a manager recorded that they agreed"}).
              </p>
            ) : null}
            {smsConfigured() ? null : <p className="text-sm text-muted">Texting isn&apos;t set up for this business yet, so nothing is sent; the number and choice are kept.</p>}
            <form action={saveTextsAction} className="mt-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="id" value={e.id} />
              <label className="text-sm">
                <span className="mb-1 block text-xs text-muted">Mobile number</span>
                <input name="phone" type="tel" defaultValue={e.phone ? formatPhone(e.phone) : ""} className="rounded-md border border-line bg-panel px-3 py-2 text-sm" />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="on" defaultChecked={Boolean(e.textsOptInAt && !e.textsOptOutAt)} />
                They agreed to get their schedule by text
              </label>
              <button className="rounded-md border border-line px-3 py-2 text-sm">Save</button>
            </form>
            <p className="mt-2 text-xs text-muted">Only tick the box when they said yes. They can also turn texts on themselves in the staff app, and reply STOP at any time.</p>
          </section>
        </div>
      </div>
    </>
  );
}

async function TextsMessage({ searchParams }: { searchParams: PageProps<"/payroll/employees/[id]">["searchParams"] }) {
  const p = await searchParams;
  const error = typeof p.error === "string" ? p.error.slice(0, 200) : "";
  const done = typeof p.done === "string" ? p.done.slice(0, 200) : "";
  if (error) return <p role="alert" className="mb-2 text-sm text-bad">{error}</p>;
  if (done) return <p className="mb-2 text-sm text-good">{done}</p>;
  return null;
}
