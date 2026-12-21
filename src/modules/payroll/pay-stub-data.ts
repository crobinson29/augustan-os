import "server-only";
/**
 * Loads pay stubs for a pay run (or one paycheck in it) from the database. Year-to-date
 * amounts add up the person's approved paychecks this calendar year up to this pay date.
 */
import { db } from "@/lib/db";
import { isEmptyLine } from "./pay-runs";
import { addAmounts, type PayStubData, type StubAmounts } from "./pay-stub";
import { dayText, dayValue, loadPayrollSettings } from "./payroll-data";
import { ratesOrLatest, type StateCode } from "./tax-rates";

const amountsOf = (l: StubAmounts): StubAmounts => ({
  regularHours: l.regularHours,
  overtimeHours: l.overtimeHours,
  regularPay: l.regularPay,
  overtimePay: l.overtimePay,
  cardTips: l.cardTips,
  cashTips: l.cashTips,
  grossPay: l.grossPay,
  federalIncomeTax: l.federalIncomeTax,
  socialSecurity: l.socialSecurity,
  medicare: l.medicare,
  stateIncomeTax: l.stateIncomeTax,
  netPay: l.netPay,
});

/**
 * The stubs for a run of the given organization: every paycheck with hours or tips, or just
 * `lineId`. Null when the run (or line) isn't theirs.
 */
export async function loadPayStubs(organizationId: string, runId: string, lineId?: string): Promise<PayStubData[] | null> {
  const run = await db.payRun.findFirst({
    where: { id: runId, entity: { organizationId } },
    include: {
      entity: { select: { name: true, legalName: true } },
      lines: {
        where: lineId ? { id: lineId } : undefined,
        include: { employee: true, location: { select: { name: true, code: true } } },
        orderBy: [{ location: { code: "asc" } }, { employee: { lastName: "asc" } }, { employee: { firstName: "asc" } }],
      },
    },
  });
  if (!run || (lineId && run.lines.length === 0)) return null;
  const lines = lineId ? run.lines : run.lines.filter((l) => !isEmptyLine(l));
  const payDate = dayText(run.payDate);
  const settings = await loadPayrollSettings(run.entityId);
  const { rates } = ratesOrLatest(payDate);
  const stateName = rates.states[run.workState as StateCode]?.name ?? run.workState;

  // Earlier approved paychecks this year, per person.
  const earlier = await db.payRunLine.findMany({
    where: {
      employeeId: { in: lines.map((l) => l.employeeId) },
      payRunId: { not: run.id },
      payRun: { entityId: run.entityId, status: "APPROVED", payDate: { gte: dayValue(`${payDate.slice(0, 4)}-01-01`), lte: run.payDate } },
    },
  });
  const before = new Map<string, StubAmounts>();
  for (const e of earlier) before.set(e.employeeId, addAmounts(before.get(e.employeeId) ?? addAmounts(), amountsOf(e)));

  return lines.map((l) => {
    const current = amountsOf(l);
    const e = l.employee;
    const cityLine = [e.city, [e.homeState, e.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    return {
      status: run.status,
      company: run.entity.legalName ?? run.entity.name,
      employerAddress: settings.employerAddress,
      federalEin: settings.federalEin,
      shop: l.location.name,
      employee: {
        name: `${e.firstName} ${e.lastName}`,
        jobTitle: e.jobTitle,
        addressLines: [e.addressLine1, e.addressLine2, cityLine].filter(Boolean),
        ssnLast4: e.ssnLast4,
      },
      periodStart: dayText(run.periodStart),
      periodEnd: dayText(run.periodEnd),
      payDate,
      hourlyRate: l.hourlyRate,
      stateName,
      stateTaxIsEstimate: l.stateTaxIsEstimate,
      current,
      // A voided run's checks never counted, so they don't add to the year either.
      ytd: run.status === "VOID" ? before.get(l.employeeId) ?? addAmounts() : addAmounts(before.get(l.employeeId) ?? addAmounts(), current),
      cardTipsFromCash: l.cardTipsFromCash,
      employer: {
        socialSecurity: l.employerSocialSecurity,
        medicare: l.employerMedicare,
        futa: l.employerFuta,
        stateUnemployment: l.employerStateUnemployment,
      },
    };
  });
}
