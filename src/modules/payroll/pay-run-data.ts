/**
 * Creating and recalculating pay runs in the database. Used by the payroll actions and the
 * demo seed, so both take the database client (or a transaction) to write with. The
 * calculations are the pure functions in pay-runs.ts and paycheck.ts.
 */
import type { Prisma } from "@/generated/prisma/client";
import { taxSetupOf, type PayrollSettingsValues } from "./employees";
import { employedDuring, paycheckFor, rateForPeriod, type LineInputs, type Period, type RunSettings } from "./pay-runs";
import { ratesFor, type StateCode } from "./tax-rates";

type Client = Prisma.TransactionClient;

const dayText = (d: Date) => d.toISOString().slice(0, 10);
const dayValue = (s: string) => new Date(`${s}T00:00:00Z`);

/** The run-wide settings for a pay date, or why payroll can't be calculated for it. */
export function runSettings(
  settings: Pick<PayrollSettingsValues, "payFrequency" | "workState" | "cardTipPayout" | "stateUnemploymentRateBps" | "stateUnemploymentWageBase">,
  payDate: string,
): RunSettings | { error: string } {
  const rates = ratesFor(payDate);
  if (!rates) {
    return { error: `The tax rates for ${payDate.slice(0, 4)} haven't been added yet (src/modules/payroll/tax-rates.ts). Add them before paying anyone in that year.` };
  }
  return {
    frequency: settings.payFrequency,
    workState: settings.workState as StateCode,
    cardTipPayout: settings.cardTipPayout,
    stateUnemployment:
      settings.stateUnemploymentRateBps !== null && settings.stateUnemploymentWageBase !== null
        ? { rateBps: settings.stateUnemploymentRateBps, wageBase: settings.stateUnemploymentWageBase }
        : undefined,
    rates,
  };
}

/** Wages already paid this calendar year in approved runs, per employee, leaving out one run. */
export async function yearToDateWages(tx: Client, entityId: string, year: number, exceptRunId: string): Promise<Map<string, bigint>> {
  const rows = await tx.payRunLine.groupBy({
    by: ["employeeId"],
    where: {
      payRun: { entityId, status: "APPROVED", id: { not: exceptRunId }, payDate: { gte: dayValue(`${year}-01-01`), lte: dayValue(`${year}-12-31`) } },
    },
    _sum: { grossPay: true },
  });
  return new Map(rows.map((r) => [r.employeeId, r._sum.grossPay ?? 0n]));
}

/**
 * Starts a draft pay run with an empty paycheck for everyone who worked at least one day of
 * the period, at the rate from their pay history. Returns the run's id.
 */
export async function createPayRun(
  tx: Client,
  args: { entityId: string; period: Period; settings: PayrollSettingsValues; run: RunSettings; createdById: string | null },
): Promise<{ id: string; rateChanges: string[] }> {
  const { start, end, payDate } = args.period;
  const staff = await tx.employee.findMany({
    where: { entityId: args.entityId, hiredOn: { lte: dayValue(end) }, OR: [{ terminatedOn: null }, { terminatedOn: { gte: dayValue(start) } }] },
    include: { payChanges: true, location: { select: { code: true } } },
    orderBy: [{ location: { code: "asc" } }, { lastName: "asc" }, { firstName: "asc" }],
  });
  const rateChanges: string[] = [];
  const lines: { employeeId: string; locationId: string; hourlyRate: bigint }[] = [];
  for (const e of staff) {
    const terminatedOn = e.terminatedOn ? dayText(e.terminatedOn) : null;
    if (!employedDuring({ hiredOn: dayText(e.hiredOn), terminatedOn }, start, end)) continue;
    const history = e.payChanges.map((c) => ({ kind: c.kind, effectiveOn: dayText(c.effectiveOn), newRate: c.newRate, createdAt: c.createdAt }));
    const rate = rateForPeriod(history, { terminatedOn }, start, end);
    if (!rate) continue;
    if (rate.changedOn) rateChanges.push(`${e.firstName} ${e.lastName}'s pay changed on ${rate.changedOn}; the whole period uses the new rate.`);
    lines.push({ employeeId: e.id, locationId: e.locationId, hourlyRate: rate.rate });
  }
  const run = await tx.payRun.create({
    data: {
      entityId: args.entityId,
      periodStart: dayValue(start),
      periodEnd: dayValue(end),
      payDate: dayValue(payDate),
      payFrequency: args.settings.payFrequency,
      workState: args.settings.workState,
      cardTipPayout: args.settings.cardTipPayout,
      ratesYear: Number(payDate.slice(0, 4)),
      note: rateChanges.join("\n"),
      createdById: args.createdById,
      lines: { create: lines },
    },
  });
  return { id: run.id, rateChanges };
}

/**
 * Saves the hours and tips given (by employee id; others keep theirs) and recalculates every
 * paycheck in a draft run. Refuses runs that aren't drafts.
 */
export async function recalculatePayRun(
  tx: Client,
  runId: string,
  settings: PayrollSettingsValues,
  inputs: Map<string, LineInputs> = new Map(),
): Promise<{ error: string } | { ok: true }> {
  const run = await tx.payRun.findUnique({
    where: { id: runId },
    include: { lines: { include: { employee: true } } },
  });
  if (!run) return { error: "Pay run not found." };
  if (run.status !== "DRAFT") return { error: "This pay run is approved, so it can't change." };
  const payDate = dayText(run.payDate);
  // The run keeps the frequency, state and tip choice it was started with; the
  // unemployment rate comes from the current settings (it may have been entered since).
  const settingsNow = runSettings(
    { ...settings, payFrequency: run.payFrequency, workState: run.workState as StateCode, cardTipPayout: run.cardTipPayout },
    payDate,
  );
  if ("error" in settingsNow) return settingsNow;
  const ytd = await yearToDateWages(tx, run.entityId, Number(payDate.slice(0, 4)), run.id);
  for (const line of run.lines) {
    const typed = inputs.get(line.employeeId);
    const current: LineInputs = typed ?? {
      weekHours: line.weekHours,
      regularHours: line.regularHours,
      overtimeHours: line.overtimeHours,
      cardTips: line.cardTips,
      cashTips: line.cashTips,
    };
    const yearToDate = ytd.get(line.employeeId) ?? 0n;
    const check = paycheckFor({ hourlyRate: line.hourlyRate, inputs: current, tax: taxSetupOf(line.employee), yearToDateWages: yearToDate }, settingsNow);
    await tx.payRunLine.update({
      where: { id: line.id },
      data: {
        ...current,
        yearToDateWages: yearToDate,
        regularPay: check.regularPay,
        overtimePay: check.overtimePay,
        grossPay: check.grossPay,
        federalIncomeTax: check.federalIncomeTax,
        socialSecurity: check.socialSecurity,
        medicare: check.medicare,
        stateIncomeTax: check.stateIncomeTax,
        stateTaxIsEstimate: check.stateTaxIsEstimate,
        netPay: check.netPay,
        cardTipsFromCash: check.cardTipsFromCash,
        employerSocialSecurity: check.employer.socialSecurity,
        employerMedicare: check.employer.medicare,
        employerFuta: check.employer.futa,
        employerStateUnemployment: check.employer.stateUnemployment,
        uncollectedSocialSecurity: check.uncollectedSocialSecurity,
        uncollectedMedicare: check.uncollectedMedicare,
        // A line with nothing to pay has nothing to warn about.
        warnings: current.regularHours + current.overtimeHours === 0 && current.cardTips + current.cashTips === 0n ? [] : check.warnings,
      },
    });
  }
  return { ok: true };
}
