/**
 * One employee's paycheck: wages, tips, withholding and the employer's taxes.
 * Pure functions (no database), tested in tests/paycheck.test.ts. Every rate comes from
 * tax-rates.ts. This only calculates; paying and filing stay with the business.
 */
import type { FederalBracket, FilingStatus, StateBracket, StateCode, StateRates, YearRates } from "./tax-rates";

export const PAY_FREQUENCIES = { WEEKLY: 52, BIWEEKLY: 26, SEMIMONTHLY: 24, MONTHLY: 12 } as const;
export type PayFrequency = keyof typeof PAY_FREQUENCIES;

/**
 * How card tips reach staff, chosen by the employer:
 * PAYCHECK = paid with the biweekly paycheck (direct deposit);
 * CASH_DEPOSIT = handed out from the day's cash before it goes to the bank. Either way
 * they are taxed as wages; with CASH_DEPOSIT they are not paid again on the check.
 */
export type CardTipPayout = "PAYCHECK" | "CASH_DEPOSIT";

/**
 * Which Form W-4 an employee gave: 2020 or later (Steps 1–4), or 2019 or earlier (marital
 * status and a number of allowances, still valid for people who haven't filed a new one).
 */
export type W4Form = "CURRENT" | "PRE_2020";

/** What payroll needs from an employee's W-4 and state form. Money in cents. */
export type TaxSetup = {
  /**
   * For a 2019 or earlier W-4: SINGLE = "Single" or "Married, but withhold at higher Single
   * rate", MARRIED_JOINT = "Married". Head of household isn't on those forms.
   */
  filingStatus: FilingStatus;
  /** Which W-4 (default CURRENT). On PRE_2020, Steps 2, 3, 4(a) and 4(b) are ignored. */
  w4Form?: W4Form;
  /** Allowances on line 5 of a 2019 or earlier W-4. */
  allowances?: number;
  /** W-4 Step 2 box (two jobs) checked. */
  step2Checkbox: boolean;
  /** W-4 Step 3 credits, Step 4(a) other income, 4(b) deductions: yearly amounts. */
  step3Credits: bigint;
  step4aOtherIncome: bigint;
  step4bDeductions: bigint;
  /** W-4 Step 4(c) (line 6 on a 2019 or earlier W-4): extra withholding each paycheck. */
  step4cExtra: bigint;
  /** IL-W-4 Line 1 and Line 2 allowances (Illinois only). */
  ilLine1: number;
  ilLine2: number;
  /** Allowances / personal exemptions and dependents on the state's own form (states that use them). */
  stateAllowances?: number;
  stateDependents?: number;
  /** Extra state withholding the employee asked for, each paycheck. */
  stateExtra: bigint;
};

export type PaycheckInput = {
  /** Cents per hour. */
  hourlyRate: bigint;
  /** Hours in hundredths: 38.25 hours = 3825. */
  regularHours: number;
  overtimeHours: number;
  /** Card tips (through the POS) and cash tips (kept after each shift, reported). */
  cardTips: bigint;
  cashTips: bigint;
  cardTipPayout: CardTipPayout;
  tax: TaxSetup;
  frequency: PayFrequency;
  /** The state the employer chose for these shops: minimum wage and state income tax. */
  workState: StateCode;
  /** Wages already paid this calendar year before this check, for the yearly limits. */
  yearToDateWages: bigint;
  /** The employer's state unemployment rate and wage base, from the state's yearly notice. */
  stateUnemployment?: { rateBps: number; wageBase: bigint };
};

export type Paycheck = {
  regularPay: bigint;
  overtimePay: bigint;
  cardTips: bigint;
  cashTips: bigint;
  cardTipPayout: CardTipPayout;
  /** Everything taxable: wages plus all tips. */
  grossPay: bigint;
  federalIncomeTax: bigint;
  socialSecurity: bigint;
  medicare: bigint;
  stateIncomeTax: bigint;
  /** True when the state tax is an estimate from the state's brackets (see tax-rates.ts). */
  stateTaxIsEstimate: boolean;
  /** Everything withheld from the employee. */
  totalWithheld: bigint;
  /**
   * Social Security and Medicare that couldn't be withheld because the pay was too small
   * (usually tips): reported on the W-2 (box 12, codes A and B); the employee pays it.
   */
  uncollectedSocialSecurity: bigint;
  uncollectedMedicare: bigint;
  /** Income tax that couldn't be withheld for the same reason (not owed by the employer). */
  incomeTaxNotWithheld: bigint;
  /** What the paycheck (direct deposit) is for. */
  netPay: bigint;
  /** Card tips handed out from the day's cash instead (CASH_DEPOSIT), else 0. */
  cardTipsFromCash: bigint;
  employer: { socialSecurity: bigint; medicare: bigint; futa: bigint; stateUnemployment: bigint; total: bigint };
  /** Things a person should look at, e.g. pay below minimum wage. */
  warnings: string[];
};

/** amount × basis points, rounded to the nearest cent (halves up). */
export function applyBps(amount: bigint, bps: number): bigint {
  if (amount <= 0n) return 0n;
  return (amount * BigInt(bps) + 5_000n) / 10_000n;
}

/** Cents per hour × hours in hundredths, rounded to the nearest cent. */
export function payForHours(rate: bigint, hundredths: number, multiplierTenths = 10): bigint {
  return (rate * BigInt(hundredths) * BigInt(multiplierTenths) + 500n) / 1_000n;
}

const max0 = (n: bigint) => (n > 0n ? n : 0n);
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const fmt = (c: bigint) => `$${c / 100n}.${String(c % 100n).padStart(2, "0")}`;

/** Wages still under a yearly limit (wage base) for this check. */
export function underLimit(wages: bigint, yearToDate: bigint, limit: bigint): bigint {
  return min(wages, max0(limit - yearToDate));
}

/** The minimum wage an employer in this state must pay: the state's, never below federal. */
export function minimumWageFor(state: StateCode, rates: YearRates): bigint {
  const own = rates.states[state].minimumWage;
  return own > rates.federalMinimumWage ? own : rates.federalMinimumWage;
}

/** The annual tentative withholding from an IRS percentage-method table. */
export function annualFromTable(table: readonly FederalBracket[], annualWage: bigint): bigint {
  let row = table[0];
  for (const r of table) if (annualWage >= r.from) row = r;
  return row.base + applyBps(annualWage - row.from, row.rateBps);
}

/**
 * Federal income tax for one paycheck: IRS Pub. 15-T Worksheet 1A with the Percentage Method
 * Tables for Automated Payroll Systems. Lines 1d–1i for a 2020 or later W-4; lines 1j–1l
 * (allowances) for a 2019 or earlier one, which always uses the STANDARD tables.
 */
export function federalWithholding(taxableWages: bigint, tax: TaxSetup, periods: number, rates: YearRates): bigint {
  const p = BigInt(periods);
  const f = rates.federal;
  if (tax.w4Form === "PRE_2020") {
    const adjusted = max0(taxableWages * p - BigInt(tax.allowances ?? 0) * f.allowance);
    // Step 2 note: don't use the Head of Household table for a 2019 or earlier W-4.
    const status = tax.filingStatus === "MARRIED_JOINT" ? "MARRIED_JOINT" : "SINGLE";
    return annualFromTable(f.standard[status], adjusted) / p + tax.step4cExtra;
  }
  const line1g = tax.step2Checkbox ? 0n : tax.filingStatus === "MARRIED_JOINT" ? f.line1g.marriedJoint : f.line1g.other;
  const adjusted = max0(taxableWages * p + tax.step4aOtherIncome - tax.step4bDeductions - line1g);
  const tables = tax.step2Checkbox ? f.step2Checkbox : f.standard;
  const perPeriod = annualFromTable(tables[tax.filingStatus], adjusted) / p;
  const afterCredits = max0(perPeriod - tax.step3Credits / p);
  return afterCredits + tax.step4cExtra;
}

/** Illinois income tax for one paycheck (IL-700-T formula). */
export function illinoisWithholding(taxableWages: bigint, tax: TaxSetup, periods: number, rates: YearRates): bigint {
  const il = rates.illinois;
  const allowances = (BigInt(tax.ilLine1) * il.line1Allowance + BigInt(tax.ilLine2) * il.line2Allowance) / BigInt(periods);
  return applyBps(max0(taxableWages - allowances), il.rateBps) + tax.stateExtra;
}

/** Yearly tax on taxable income by progressive brackets. */
export function bracketTax(brackets: readonly StateBracket[], income: bigint): bigint {
  let tax = 0n;
  brackets.forEach((b, i) => {
    const top = brackets[i + 1]?.over;
    const slice = (top !== undefined && income > top ? top : income) - b.over;
    if (slice > 0n) tax += applyBps(slice, b.rateBps);
  });
  return tax;
}

/** State income tax for one paycheck: Illinois's formula, a state formula checked against the state (`source`), or an estimate from its brackets. */
export function stateWithholding(
  taxableWages: bigint,
  tax: TaxSetup,
  periods: number,
  state: StateRates,
  rates: YearRates,
): { amount: bigint; estimate: boolean } {
  const t = state.incomeTax;
  if (t.kind === "none") return { amount: 0n, estimate: false };
  if (t.kind === "illinois") return { amount: illinoisWithholding(taxableWages, tax, periods, rates), estimate: false };
  const married = tax.filingStatus === "MARRIED_JOINT";
  const hoh = tax.filingStatus === "HEAD_OF_HOUSEHOLD" ? t.headOfHousehold : undefined;
  const p = BigInt(periods);
  const allowances = BigInt(tax.stateAllowances ?? 0) * (t.perAllowance ?? 0n) + BigInt(tax.stateDependents ?? 0) * (t.perDependent ?? 0n);
  const offWages = hoh
    ? hoh.standardDeduction + hoh.exemption
    : married
      ? t.standardDeduction.married + t.exemption.married
      : t.standardDeduction.single + t.exemption.single;
  const yearly = taxableWages * p - offWages - allowances;
  const yearlyTax = max0(bracketTax(married ? t.married : t.single, max0(yearly)) - (married ? t.credit.married : t.credit.single));
  let amount = (yearlyTax * 2n + p) / (p * 2n); // to the nearest cent
  // Whole dollars, half up (e.g. Mississippi, North Carolina).
  if (t.roundToDollar) amount = ((yearlyTax * 2n + p * 100n) / (p * 200n)) * 100n;
  return { amount: amount + tax.stateExtra, estimate: !t.source };
}

export function calculatePaycheck(input: PaycheckInput, rates: YearRates): Paycheck {
  const periods = PAY_FREQUENCIES[input.frequency];
  const state = rates.states[input.workState];
  const warnings: string[] = [];
  const regularPay = payForHours(input.hourlyRate, input.regularHours);
  const overtimePay = payForHours(input.hourlyRate, input.overtimeHours, 15);
  const grossPay = regularPay + overtimePay + input.cardTips + input.cashTips;
  const minimum = minimumWageFor(input.workState, rates);
  if (input.hourlyRate < minimum) {
    warnings.push(`Pay rate ${fmt(input.hourlyRate)}/hour is below the ${state.name} minimum wage of ${fmt(minimum)}.`);
  }

  const ytd = input.yearToDateWages;
  const ssWages = underLimit(grossPay, ytd, rates.socialSecurity.wageBase);
  const socialSecurity = applyBps(ssWages, rates.socialSecurity.rateBps);
  // Additional Medicare: only on this year's wages above the threshold (employee only).
  const over = rates.medicare.additionalOver;
  const extraMedicareWages = max0(ytd + grossPay - over) - max0(ytd - over);
  const medicare =
    applyBps(grossPay, rates.medicare.rateBps) + applyBps(extraMedicareWages, rates.medicare.additionalRateBps);
  const federalIncomeTax = federalWithholding(grossPay, input.tax, periods, rates);
  const stateTax = stateWithholding(grossPay, input.tax, periods, state, rates);
  if (stateTax.estimate) {
    warnings.push(`${state.name} income tax is an estimate from the state's tax brackets: check it against ${state.name}'s withholding tables.`);
  }
  // Cash tips are already in the employee's pocket, and card tips paid from the day's cash
  // are too: both are taxed, neither is paid again on the check.
  const cardTipsOnCheck = input.cardTipPayout === "PAYCHECK" ? input.cardTips : 0n;
  // Withholding can't be more than the check. As IRS Publication 15 says for tips, Social
  // Security and Medicare come first; income tax (state, then federal) is cut first.
  let room = regularPay + overtimePay + cardTipsOnCheck;
  const take = (wanted: bigint) => {
    const got = wanted < room ? wanted : room > 0n ? room : 0n;
    room -= got;
    return got;
  };
  const ssWithheld = take(socialSecurity);
  const medicareWithheld = take(medicare);
  const federalWithheld = take(federalIncomeTax);
  const stateWithheld = take(stateTax.amount);
  const uncollectedSocialSecurity = socialSecurity - ssWithheld;
  const uncollectedMedicare = medicare - medicareWithheld;
  const incomeTaxNotWithheld = federalIncomeTax - federalWithheld + (stateTax.amount - stateWithheld);
  if (uncollectedSocialSecurity + uncollectedMedicare + incomeTaxNotWithheld > 0n) {
    warnings.push(
      `The check is too small to withhold all the taxes (tips are taxed too): ${fmt(uncollectedSocialSecurity + uncollectedMedicare + incomeTaxNotWithheld)} couldn't be withheld. The employee pays it with their tax return; uncollected Social Security and Medicare go on the W-2.`,
    );
  }
  const totalWithheld = ssWithheld + medicareWithheld + federalWithheld + stateWithheld;
  const netPay = regularPay + overtimePay + cardTipsOnCheck - totalWithheld;

  const employerSS = applyBps(ssWages, rates.socialSecurity.rateBps);
  const employerMedicare = applyBps(grossPay, rates.medicare.rateBps);
  const futa = applyBps(underLimit(grossPay, ytd, rates.futa.wageBase), rates.futa.rateBps);
  // Unemployment: the employer's own rate and wage base; Illinois has a placeholder in tax-rates.ts.
  const sui =
    input.stateUnemployment ??
    (input.workState === "IL"
      ? { rateBps: rates.illinois.unemploymentDefaultRateBps, wageBase: rates.illinois.unemploymentWageBase }
      : null);
  if (!sui) warnings.push(`Enter your ${state.name} unemployment tax rate and wage base (from the state's yearly notice) in payroll settings.`);
  const stateUnemployment = sui ? applyBps(underLimit(grossPay, ytd, sui.wageBase), sui.rateBps) : 0n;
  return {
    regularPay,
    overtimePay,
    cardTips: input.cardTips,
    cashTips: input.cashTips,
    cardTipPayout: input.cardTipPayout,
    grossPay,
    federalIncomeTax: federalWithheld,
    socialSecurity: ssWithheld,
    medicare: medicareWithheld,
    stateIncomeTax: stateWithheld,
    stateTaxIsEstimate: stateTax.estimate,
    totalWithheld,
    uncollectedSocialSecurity,
    uncollectedMedicare,
    incomeTaxNotWithheld,
    netPay,
    cardTipsFromCash: input.cardTipPayout === "CASH_DEPOSIT" ? input.cardTips : 0n,
    employer: {
      socialSecurity: employerSS,
      medicare: employerMedicare,
      futa,
      stateUnemployment,
      total: employerSS + employerMedicare + futa + stateUnemployment,
    },
    warnings,
  };
}
