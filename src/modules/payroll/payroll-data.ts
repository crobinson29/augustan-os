/**
 * Loading payroll records from the database for the pages and actions. The checks
 * themselves are pure functions in employees.ts.
 */
import { db } from "@/lib/db";
import { defaultPayrollSettings, isStateCode, type EmployeeNow, type PayrollSettingsValues, type WageRules } from "./employees";
import { ratesOrLatest } from "./tax-rates";

/** "YYYY-MM-DD" for a date column (stored at midnight UTC). */
export const dayText = (d: Date) => d.toISOString().slice(0, 10);
/** A "YYYY-MM-DD" day as a date column value. */
export const dayValue = (s: string) => new Date(`${s}T00:00:00Z`);
/** Today in the same UTC days the books use. */
export const todayText = () => dayText(new Date());

/** A company's payroll settings, or the defaults when none were saved. */
export async function loadPayrollSettings(entityId: string): Promise<PayrollSettingsValues & { saved: boolean }> {
  const row = await db.payrollSettings.findUnique({ where: { entityId } });
  const today = todayText();
  if (!row) return { ...defaultPayrollSettings(), saved: false };
  const { rates } = ratesOrLatest(today);
  return {
    workState: isStateCode(row.workState, rates) ? row.workState : "MS",
    payFrequency: row.payFrequency,
    cardTipPayout: row.cardTipPayout,
    depositSchedule: row.depositSchedule,
    stateUnemploymentRateBps: row.stateUnemploymentRateBps,
    stateUnemploymentWageBase: row.stateUnemploymentWageBase,
    federalEin: row.federalEin,
    stateWithholdingId: row.stateWithholdingId,
    stateUnemploymentId: row.stateUnemploymentId,
    employerAddress: row.employerAddress,
    saved: true,
  };
}

/** The minimum wage rules for a company today. `stale` = this year's rates aren't in yet. */
export async function wageRulesFor(entityId: string): Promise<WageRules & { stale: boolean; year: number }> {
  const settings = await loadPayrollSettings(entityId);
  const { rates, stale, year } = ratesOrLatest(todayText());
  return { state: settings.workState, rates, stale, year };
}

/**
 * One employee of the current organization with what the pay actions need, or null when
 * the id isn't theirs.
 */
export async function loadEmployee(organizationId: string, id: string) {
  const employee = await db.employee.findFirst({
    where: { id, entity: { organizationId } },
    include: {
      location: { select: { id: true, name: true, code: true } },
      payChanges: { orderBy: [{ effectiveOn: "desc" }, { createdAt: "desc" }] },
    },
  });
  if (!employee) return null;
  const now: EmployeeNow = {
    hourlyRate: employee.hourlyRate,
    jobTitle: employee.jobTitle,
    hiredOn: dayText(employee.hiredOn),
    terminatedOn: employee.terminatedOn ? dayText(employee.terminatedOn) : null,
    lastChangeOn: employee.payChanges[0] ? dayText(employee.payChanges[0].effectiveOn) : dayText(employee.hiredOn),
  };
  return { employee, now };
}

/**
 * Card tips the POS import recorded for each shop in a period (credits to 2310 Tips
 * payable from daily POS entries that weren't undone), for sharing out by hours.
 */
export async function posTipsByShop(entityId: string, start: string, end: string): Promise<Map<string, bigint>> {
  const lines = await db.journalLine.findMany({
    where: {
      locationId: { not: null },
      account: { entityId, code: "2310" },
      entry: {
        entityId,
        date: { gte: dayValue(start), lte: dayValue(end) },
        reversedBy: null,
        OR: [{ externalRef: { startsWith: "pos:" } }, { externalRef: { startsWith: "toast:" } }],
      },
    },
    select: { locationId: true, credit: true, debit: true },
  });
  const out = new Map<string, bigint>();
  for (const l of lines) out.set(l.locationId!, (out.get(l.locationId!) ?? 0n) + l.credit - l.debit);
  return out;
}
