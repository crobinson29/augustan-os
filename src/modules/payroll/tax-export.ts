/**
 * Payroll tax figures for deposits and filings, from approved paychecks: pure
 * calculations, no database. The payroll service or accountant files them; this only
 * works the numbers out (Form 941, Form 940, state withholding and unemployment, W-2s).
 *
 * Taxes are counted by the **pay date** (wages paid in a quarter go on that quarter's 941).
 * The yearly limits (Social Security wage base, FUTA's $7,000, the state wage base) are
 * worked out again here from the checks themselves, in pay-date order, so a pay run voided
 * later doesn't leave stale year-to-date figures behind.
 */
import type { DepositSchedule } from "./employees";
import { applyBps, underLimit } from "./paycheck";
import { afterQuarterDue, federalDepositDue, quarterOf, yearEndDue } from "./tax-dates";
import type { YearRates } from "./tax-rates";

/** One approved paycheck, as stored on its pay run line. */
export type TaxCheck = {
  payRunId: string;
  payDate: string;
  periodStart: string;
  periodEnd: string;
  workState: string;
  employeeId: string;
  regularPay: bigint;
  overtimePay: bigint;
  cardTips: bigint;
  cashTips: bigint;
  grossPay: bigint;
  federalIncomeTax: bigint;
  socialSecurity: bigint;
  medicare: bigint;
  stateIncomeTax: bigint;
  employerSocialSecurity: bigint;
  employerMedicare: bigint;
  employerFuta: bigint;
  employerStateUnemployment: bigint;
  uncollectedSocialSecurity: bigint;
  uncollectedMedicare: bigint;
};

/** A check with the wages each tax applies to. */
export type TaxedCheck = TaxCheck & {
  /** Gross pay earlier this year (approved checks before this one). */
  yearToDate: bigint;
  /** Social Security wages, without tips (941 line 5a, W-2 box 3), and tips (5b, box 7). */
  socialSecurityWages: bigint;
  socialSecurityTips: bigint;
  /** Wages over $200,000 this year, for the 0.9% Additional Medicare tax (941 line 5d). */
  additionalMedicareWages: bigint;
  futaWages: bigint;
  /** Wages under the state unemployment wage base (null when it isn't set). */
  stateUnemploymentWages: bigint | null;
  /** Federal taxes owed from this check: income tax withheld + both halves of Social Security and Medicare. */
  federalDeposit: bigint;
};

const max0 = (n: bigint) => (n > 0n ? n : 0n);
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const total = <T>(rows: readonly T[], f: (r: T) => bigint) => rows.reduce((s, r) => s + f(r), 0n);

/** Puts checks in pay-date order and works out the taxable wages of each. */
export function taxChecks(
  checks: readonly TaxCheck[],
  rates: YearRates,
  stateUnemploymentWageBase: bigint | null,
): TaxedCheck[] {
  const sorted = [...checks].sort((a, b) => a.payDate.localeCompare(b.payDate) || a.payRunId.localeCompare(b.payRunId));
  const ytd = new Map<string, bigint>();
  return sorted.map((c) => {
    const before = ytd.get(c.employeeId) ?? 0n;
    ytd.set(c.employeeId, before + c.grossPay);
    // Wages count toward the Social Security limit before tips.
    const ssTaxable = underLimit(c.grossPay, before, rates.socialSecurity.wageBase);
    const socialSecurityWages = min(c.regularPay + c.overtimePay, ssTaxable);
    const over = rates.medicare.additionalOver;
    return {
      ...c,
      yearToDate: before,
      socialSecurityWages,
      socialSecurityTips: ssTaxable - socialSecurityWages,
      additionalMedicareWages: max0(before + c.grossPay - over) - max0(before - over),
      futaWages: underLimit(c.grossPay, before, rates.futa.wageBase),
      stateUnemploymentWages: stateUnemploymentWageBase === null ? null : underLimit(c.grossPay, before, stateUnemploymentWageBase),
      federalDeposit: c.federalIncomeTax + c.socialSecurity + c.medicare + c.employerSocialSecurity + c.employerMedicare,
    };
  });
}

export const inQuarter = (c: { payDate: string }, quarter: number) => quarterOf(c.payDate) === quarter;

// ─── Federal deposits ───────────────────────────────────────────────────────

export type FederalDeposit = {
  due: string;
  /** The paydays it covers and their pay runs. */
  payDates: string[];
  payRunIds: string[];
  federalIncomeTax: bigint;
  /** Employee and employer halves together. */
  socialSecurity: bigint;
  medicare: bigint;
  total: bigint;
  /** Due the next business day because $100,000 or more was owed from one payday. */
  nextDay: boolean;
};

/** The federal tax deposits (Form 941 taxes) for these checks, by due date. */
export function federalDeposits(checks: readonly TaxedCheck[], schedule: DepositSchedule): FederalDeposit[] {
  const byPayDate = new Map<string, TaxedCheck[]>();
  for (const c of checks) byPayDate.set(c.payDate, [...(byPayDate.get(c.payDate) ?? []), c]);
  const byDue = new Map<string, FederalDeposit>();
  for (const [payDate, rows] of [...byPayDate].sort(([a], [b]) => a.localeCompare(b))) {
    const owed = total(rows, (r) => r.federalDeposit);
    const due = federalDepositDue(payDate, schedule, owed);
    const nextDay = due !== federalDepositDue(payDate, schedule);
    const d = byDue.get(due) ?? {
      due,
      payDates: [],
      payRunIds: [],
      federalIncomeTax: 0n,
      socialSecurity: 0n,
      medicare: 0n,
      total: 0n,
      nextDay: false,
    };
    d.payDates.push(payDate);
    for (const id of new Set(rows.map((r) => r.payRunId))) if (!d.payRunIds.includes(id)) d.payRunIds.push(id);
    d.federalIncomeTax += total(rows, (r) => r.federalIncomeTax);
    d.socialSecurity += total(rows, (r) => r.socialSecurity + r.employerSocialSecurity);
    d.medicare += total(rows, (r) => r.medicare + r.employerMedicare);
    d.total += owed;
    d.nextDay ||= nextDay;
    byDue.set(due, d);
  }
  return [...byDue.values()].sort((a, b) => a.due.localeCompare(b.due));
}

// ─── Form 941 (quarterly) ───────────────────────────────────────────────────

export type FormLine = { line: string; label: string; amount: bigint | number; note?: string };

export type Form941 = {
  year: number;
  quarter: number;
  due: string;
  lines: FormLine[];
  /** Line 16: tax owed in each month of the quarter (by pay date). */
  months: { month: string; amount: bigint }[];
  /** Schedule B (semiweekly depositors): tax owed on each payday. */
  days: { date: string; amount: bigint }[];
  totalTax: bigint;
  notes: string[];
};

/**
 * Form 941 for one quarter. `checks` are the quarter's checks (from `taxChecks`, so the yearly
 * limits are right). `employeesOnThe12th` is line 1: people paid for the pay period that
 * includes the 12th of the quarter's last month.
 */
export function form941(
  checks: readonly TaxedCheck[],
  year: number,
  quarter: number,
  employeesOnThe12th: number,
  rates: YearRates,
): Form941 {
  const ssRate = rates.socialSecurity.rateBps * 2;
  const medRate = rates.medicare.rateBps * 2;
  const ssWages = total(checks, (c) => c.socialSecurityWages);
  const ssTips = total(checks, (c) => c.socialSecurityTips);
  const medWages = total(checks, (c) => c.grossPay);
  const extraWages = total(checks, (c) => c.additionalMedicareWages);
  const l5a = applyBps(ssWages, ssRate);
  const l5b = applyBps(ssTips, ssRate);
  const l5c = applyBps(medWages, medRate);
  const l5d = applyBps(extraWages, rates.medicare.additionalRateBps);
  const l5e = l5a + l5b + l5c + l5d;
  const l3 = total(checks, (c) => c.federalIncomeTax);
  const l6 = l3 + l5e;
  const uncollected = total(checks, (c) => c.uncollectedSocialSecurity + c.uncollectedMedicare);
  // What was really withheld plus the employer's share, against the rate × total above.
  const actual = total(checks, (c) => c.socialSecurity + c.medicare + c.employerSocialSecurity + c.employerMedicare);
  const l7 = actual + uncollected - l5e;
  const l9 = -uncollected;
  const l10 = l6 + l7 + l9;
  const monthTotals = new Map<string, bigint>();
  const dayTotals = new Map<string, bigint>();
  for (const c of checks) {
    monthTotals.set(c.payDate.slice(0, 7), (monthTotals.get(c.payDate.slice(0, 7)) ?? 0n) + c.federalDeposit);
    dayTotals.set(c.payDate, (dayTotals.get(c.payDate) ?? 0n) + c.federalDeposit);
  }
  const months = [0, 1, 2].map((i) => {
    const month = `${year}-${String(quarter * 3 - 2 + i).padStart(2, "0")}`;
    return { month, amount: monthTotals.get(month) ?? 0n };
  });
  const notes = [
    "Line 13 (deposits made) and the lines after it come from your own deposit records.",
    "Lines 8 (sick pay) and 11 (credits) are $0: Augustan doesn't record either.",
  ];
  if (l10 > 0n && l10 < 250_000n) {
    notes.push("Under $2,500 for the quarter: the IRS lets you pay it with the return instead of depositing it.");
  }
  return {
    year,
    quarter,
    due: afterQuarterDue(year, quarter),
    lines: [
      { line: "1", label: "Employees paid for the pay period including the 12th of the last month", amount: employeesOnThe12th },
      { line: "2", label: "Wages, tips and other compensation", amount: medWages },
      { line: "3", label: "Federal income tax withheld", amount: l3 },
      { line: "5a col. 1", label: "Taxable Social Security wages", amount: ssWages },
      { line: "5a col. 2", label: `× ${pct(ssRate)}`, amount: l5a },
      { line: "5b col. 1", label: "Taxable Social Security tips", amount: ssTips },
      { line: "5b col. 2", label: `× ${pct(ssRate)}`, amount: l5b },
      { line: "5c col. 1", label: "Taxable Medicare wages and tips", amount: medWages },
      { line: "5c col. 2", label: `× ${pct(medRate)}`, amount: l5c },
      { line: "5d col. 1", label: "Wages and tips subject to Additional Medicare Tax", amount: extraWages },
      { line: "5d col. 2", label: `× ${pct(rates.medicare.additionalRateBps)}`, amount: l5d },
      { line: "5e", label: "Total Social Security and Medicare taxes", amount: l5e },
      { line: "6", label: "Total taxes before adjustments", amount: l6 },
      { line: "7", label: "Adjustment for fractions of cents", amount: l7 },
      { line: "9", label: "Adjustment for tips (Social Security and Medicare the checks were too small to withhold)", amount: l9 },
      { line: "10", label: "Total taxes after adjustments", amount: l10 },
      { line: "12", label: "Total taxes after adjustments and credits", amount: l10 },
    ],
    months,
    days: [...dayTotals].sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, amount })),
    totalTax: l10,
    notes,
  };
}

/** Basis points as a percent with what's needed: 1240 → "12.4%". */
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : bps % 10 === 0 ? 1 : 2)}%`;

/** People paid for the pay period that includes the 12th of the quarter's last month (941 line 1). */
export function employeesOnThe12th(checks: readonly TaxCheck[], year: number, quarter: number): number {
  const day = `${year}-${String(quarter * 3).padStart(2, "0")}-12`;
  return new Set(checks.filter((c) => c.periodStart <= day && day <= c.periodEnd && c.grossPay > 0n).map((c) => c.employeeId)).size;
}

// ─── Form 940 (federal unemployment, yearly) ────────────────────────────────

export type Form940 = {
  year: number;
  due: string;
  lines: FormLine[];
  /** Line 16: FUTA owed each quarter, and whether a deposit is due (over $500 not yet deposited). */
  quarters: { quarter: number; amount: bigint; depositDue: string | null }[];
  totalTax: bigint;
  notes: string[];
};

export function form940(checks: readonly TaxedCheck[], year: number, rates: YearRates): Form940 {
  const paid = total(checks, (c) => c.grossPay);
  const taxable = total(checks, (c) => c.futaWages);
  const tax = applyBps(taxable, rates.futa.rateBps);
  // Each quarter's share is cut from the running total, so the quarters add up to line 12 exactly.
  let cumulative = 0n;
  let before = 0n;
  let undeposited = 0n;
  const quarters = [1, 2, 3, 4].map((q) => {
    cumulative += total(checks.filter((c) => inQuarter(c, q)), (c) => c.futaWages);
    const upTo = applyBps(cumulative, rates.futa.rateBps);
    const amount = upTo - before;
    before = upTo;
    undeposited += amount;
    // Over $500 not yet deposited: deposit by the end of the next month (Q4: or pay with the 940).
    let depositDue: string | null = null;
    if (undeposited > 50_000n) {
      depositDue = afterQuarterDue(year, q);
      undeposited = 0n;
    }
    return { quarter: q, amount, depositDue };
  });
  return {
    year,
    due: yearEndDue(year),
    lines: [
      { line: "3", label: "Total payments to all employees", amount: paid },
      { line: "4", label: "Payments exempt from FUTA tax", amount: 0n },
      { line: "5", label: `Payments over $${(rates.futa.wageBase / 100n).toLocaleString("en-US")} per employee`, amount: paid - taxable },
      { line: "6", label: "Subtotal (line 4 + line 5)", amount: paid - taxable },
      { line: "7", label: "Total taxable FUTA wages", amount: taxable },
      { line: "8", label: `FUTA tax before adjustments (× ${pct(rates.futa.rateBps)})`, amount: tax },
      { line: "12", label: "Total FUTA tax after adjustments", amount: tax },
    ],
    quarters,
    totalTax: tax,
    notes: [
      `${pct(rates.futa.rateBps)} assumes state unemployment tax was paid on time. A "credit reduction" state (listed by the IRS each November) owes more on Schedule A.`,
      "Line 13 (FUTA deposited) comes from your own deposit records.",
    ],
  };
}

// ─── State withholding and unemployment ─────────────────────────────────────

export type StateQuarter = {
  state: string;
  withheld: bigint;
  /** Withholding by month, for states that want monthly returns. */
  months: { month: string; amount: bigint }[];
  wages: bigint;
  taxableUnemploymentWages: bigint | null;
  unemploymentTax: bigint;
  /** Per person, for the quarterly wage report. */
  people: { employeeId: string; wages: bigint; taxableWages: bigint | null; withheld: bigint; unemploymentTax: bigint }[];
};

/** State figures for a quarter, one block per state the checks were paid in. */
export function stateQuarters(checks: readonly TaxedCheck[], year: number, quarter: number): StateQuarter[] {
  const states = [...new Set(checks.map((c) => c.workState))].sort();
  return states.map((state) => {
    const rows = checks.filter((c) => c.workState === state);
    const people = new Map<string, StateQuarter["people"][number]>();
    for (const c of rows) {
      const p = people.get(c.employeeId) ?? { employeeId: c.employeeId, wages: 0n, taxableWages: 0n, withheld: 0n, unemploymentTax: 0n };
      p.wages += c.grossPay;
      p.taxableWages = c.stateUnemploymentWages === null || p.taxableWages === null ? null : p.taxableWages + c.stateUnemploymentWages;
      p.withheld += c.stateIncomeTax;
      p.unemploymentTax += c.employerStateUnemployment;
      people.set(c.employeeId, p);
    }
    const list = [...people.values()];
    return {
      state,
      withheld: total(rows, (c) => c.stateIncomeTax),
      months: [0, 1, 2].map((i) => {
        const month = `${year}-${String(quarter * 3 - 2 + i).padStart(2, "0")}`;
        return { month, amount: total(rows.filter((c) => c.payDate.startsWith(month)), (c) => c.stateIncomeTax) };
      }),
      wages: total(rows, (c) => c.grossPay),
      taxableUnemploymentWages: list.some((p) => p.taxableWages === null) ? null : total(list, (p) => p.taxableWages ?? 0n),
      unemploymentTax: total(rows, (c) => c.employerStateUnemployment),
      people: list,
    };
  });
}

// ─── W-2s (yearly, per person) ──────────────────────────────────────────────

export type W2 = {
  employeeId: string;
  box1: bigint; // wages, tips, other compensation
  box2: bigint; // federal income tax withheld
  box3: bigint; // Social Security wages
  box4: bigint; // Social Security tax withheld
  box5: bigint; // Medicare wages and tips
  box6: bigint; // Medicare tax withheld
  box7: bigint; // Social Security tips
  box12A: bigint; // uncollected Social Security tax on tips
  box12B: bigint; // uncollected Medicare tax on tips
  /** Boxes 15–17, one row per state. */
  states: { state: string; wages: bigint; tax: bigint }[];
};

export function w2s(checks: readonly TaxedCheck[]): W2[] {
  const byPerson = new Map<string, TaxedCheck[]>();
  for (const c of checks) byPerson.set(c.employeeId, [...(byPerson.get(c.employeeId) ?? []), c]);
  return [...byPerson].map(([employeeId, rows]) => ({
    employeeId,
    box1: total(rows, (c) => c.grossPay),
    box2: total(rows, (c) => c.federalIncomeTax),
    box3: total(rows, (c) => c.socialSecurityWages),
    box4: total(rows, (c) => c.socialSecurity),
    box5: total(rows, (c) => c.grossPay),
    box6: total(rows, (c) => c.medicare),
    box7: total(rows, (c) => c.socialSecurityTips),
    box12A: total(rows, (c) => c.uncollectedSocialSecurity),
    box12B: total(rows, (c) => c.uncollectedMedicare),
    states: [...new Set(rows.map((c) => c.workState))].sort().map((state) => {
      const s = rows.filter((c) => c.workState === state);
      return { state, wages: total(s, (c) => c.grossPay), tax: total(s, (c) => c.stateIncomeTax) };
    }),
  }));
}

/** W-3: the W-2s added up. */
export function w3(forms: readonly W2[]): Omit<W2, "employeeId" | "states"> & { count: number; stateWages: bigint; stateTax: bigint } {
  return {
    count: forms.length,
    box1: total(forms, (f) => f.box1),
    box2: total(forms, (f) => f.box2),
    box3: total(forms, (f) => f.box3),
    box4: total(forms, (f) => f.box4),
    box5: total(forms, (f) => f.box5),
    box6: total(forms, (f) => f.box6),
    box7: total(forms, (f) => f.box7),
    box12A: total(forms, (f) => f.box12A),
    box12B: total(forms, (f) => f.box12B),
    stateWages: total(forms, (f) => total(f.states, (s) => s.wages)),
    stateTax: total(forms, (f) => total(f.states, (s) => s.tax)),
  };
}

/** Cents as plain dollars for a spreadsheet: "1234.56", "-0.03". */
export function dollars(cents: bigint): string {
  const neg = cents < 0n;
  const a = neg ? -cents : cents;
  return `${neg ? "-" : ""}${a / 100n}.${String(a % 100n).padStart(2, "0")}`;
}
