import "server-only";
/**
 * Loads a company's approved paychecks for a year and works out the tax export from them
 * (see tax-export.ts). Only approved pay runs count; drafts are listed so a screen can warn.
 */
import { db } from "@/lib/db";
import { dayText, loadPayrollSettings } from "./payroll-data";
import {
  employeesOnThe12th,
  federalDeposits,
  form940,
  form941,
  inQuarter,
  stateQuarters,
  taxChecks,
  w2s,
  type TaxCheck,
} from "./tax-export";
import type { Employer, TaxPerson } from "./tax-files";
import { payrollRates, ratesFor } from "./tax-rates";

export async function loadTaxYear(entityId: string, year: number) {
  const [entity, settings] = await Promise.all([
    db.entity.findUniqueOrThrow({ where: { id: entityId }, select: { name: true, legalName: true } }),
    loadPayrollSettings(entityId),
  ]);
  const from = new Date(`${year}-01-01T00:00:00Z`);
  const to = new Date(`${year + 1}-01-01T00:00:00Z`);
  const [runs, drafts, years] = await Promise.all([
    db.payRun.findMany({
      where: { entityId, status: "APPROVED", payDate: { gte: from, lt: to } },
      orderBy: { payDate: "asc" },
      include: {
        lines: {
          where: { grossPay: { gt: 0n } },
          include: { employee: true, location: { select: { name: true, code: true } } },
        },
      },
    }),
    db.payRun.findMany({
      where: { entityId, status: "DRAFT", payDate: { gte: from, lt: to } },
      orderBy: { payDate: "asc" },
      select: { id: true, payDate: true, periodStart: true, periodEnd: true },
    }),
    db.payRun.findMany({ where: { entityId, status: "APPROVED" }, select: { payDate: true }, distinct: ["payDate"] }),
  ]);
  const exact = ratesFor(`${year}-01-01`);
  const rates = exact ?? payrollRates[Math.max(...Object.keys(payrollRates).map(Number))];
  const suiBase =
    settings.stateUnemploymentWageBase ?? (settings.workState === "IL" ? rates.illinois.unemploymentWageBase : null);

  const checks: TaxCheck[] = [];
  const people = new Map<string, TaxPerson>();
  for (const run of runs) {
    for (const l of run.lines) {
      checks.push({
        payRunId: run.id,
        payDate: dayText(run.payDate),
        periodStart: dayText(run.periodStart),
        periodEnd: dayText(run.periodEnd),
        workState: run.workState,
        employeeId: l.employeeId,
        regularPay: l.regularPay,
        overtimePay: l.overtimePay,
        cardTips: l.cardTips,
        cashTips: l.cashTips,
        grossPay: l.grossPay,
        federalIncomeTax: l.federalIncomeTax,
        socialSecurity: l.socialSecurity,
        medicare: l.medicare,
        stateIncomeTax: l.stateIncomeTax,
        employerSocialSecurity: l.employerSocialSecurity,
        employerMedicare: l.employerMedicare,
        employerFuta: l.employerFuta,
        employerStateUnemployment: l.employerStateUnemployment,
        uncollectedSocialSecurity: l.uncollectedSocialSecurity,
        uncollectedMedicare: l.uncollectedMedicare,
      });
      const e = l.employee;
      people.set(e.id, {
        id: e.id,
        firstName: e.firstName,
        lastName: e.lastName,
        shop: l.location.name,
        addressLine1: e.addressLine1,
        addressLine2: e.addressLine2,
        city: e.city,
        homeState: e.homeState,
        postalCode: e.postalCode,
      });
    }
  }
  const taxed = taxChecks(checks, rates, suiBase);
  const employer: Employer = {
    name: entity.legalName || entity.name,
    ein: settings.federalEin,
    address: settings.employerAddress,
    stateIds: { withholding: settings.stateWithholdingId, unemployment: settings.stateUnemploymentId },
  };
  return {
    year,
    rates,
    ratesMissing: !exact,
    settings,
    employer,
    people,
    taxed,
    runs: runs.map((r) => ({ id: r.id, payDate: dayText(r.payDate), periodStart: dayText(r.periodStart), periodEnd: dayText(r.periodEnd), people: r.lines.length })),
    drafts: drafts.map((r) => ({ id: r.id, payDate: dayText(r.payDate), periodStart: dayText(r.periodStart), periodEnd: dayText(r.periodEnd) })),
    yearsWithRuns: [...new Set(years.map((r) => r.payDate.getUTCFullYear()))].sort(),
  };
}

export type TaxYear = Awaited<ReturnType<typeof loadTaxYear>>;

/** The quarter's deposits, 941 and state figures, and the year's 940 and W-2s. */
export function taxFigures(data: TaxYear, quarter: number) {
  const quarterChecks = data.taxed.filter((c) => inQuarter(c, quarter));
  return {
    quarterChecks,
    deposits: federalDeposits(quarterChecks, data.settings.depositSchedule),
    f941: form941(quarterChecks, data.year, quarter, employeesOnThe12th(data.taxed, data.year, quarter), data.rates),
    states: stateQuarters(quarterChecks, data.year, quarter),
    f940: form940(data.taxed, data.year, data.rates),
    w2: w2s(data.taxed),
  };
}
