/**
 * Pay runs: pay periods, hours, overtime per week, which rate applies, sharing tips by
 * hours, and turning each person's hours and tips into a paycheck. Pure functions (no
 * database), tested in tests/pay-runs.test.ts. Dates are "YYYY-MM-DD"; money is cents;
 * hours are hundredths (38.25 hours = 3825).
 */
import { addDays, rateOn, type PayHistoryRow } from "./employees";
import { calculatePaycheck, type CardTipPayout, type Paycheck, type PayFrequency, type TaxSetup } from "./paycheck";
import type { StateCode, YearRates } from "./tax-rates";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Federal overtime: hours over 40 in a workweek are paid at 1.5×. */
export const OVERTIME_AFTER = 4000;
/** More hours than this in one week is almost certainly a typing mistake. */
export const MAX_WEEK_HOURS = 10000;

/** How many weeks to enter hours for: overtime is counted per week. 0 = enter regular and overtime directly. */
export function weeksIn(frequency: PayFrequency): number {
  return frequency === "WEEKLY" ? 1 : frequency === "BIWEEKLY" ? 2 : 0;
}

/**
 * The last day of a pay period starting on `start`: 7 or 14 days for weekly and
 * every-two-weeks pay; the 15th or the month's end for twice a month (which must start on
 * the 1st or the 16th); the month's end for monthly (which must start on the 1st).
 */
export function periodEndFor(frequency: PayFrequency, start: string): { end: string } | { error: string } {
  if (!isDate(start)) return { error: "Type the first day of the pay period as YYYY-MM-DD." };
  const [y, m, d] = start.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  switch (frequency) {
    case "WEEKLY":
      return { end: addDays(start, 6) };
    case "BIWEEKLY":
      return { end: addDays(start, 13) };
    case "SEMIMONTHLY":
      if (d === 1) return { end: `${y}-${pad(m)}-15` };
      if (d === 16) return { end: `${y}-${pad(m)}-${pad(lastDayOfMonth(y, m))}` };
      return { error: "Twice-a-month pay periods start on the 1st or the 16th." };
    case "MONTHLY":
      if (d !== 1) return { error: "Monthly pay periods start on the 1st." };
      return { end: `${y}-${pad(m)}-${pad(lastDayOfMonth(y, m))}` };
  }
}

/** The period after one that ended on `lastEnd`. */
export function nextPeriodStart(lastEnd: string): string {
  return addDays(lastEnd, 1);
}

export type Period = { start: string; end: string; payDate: string };

/**
 * Checks a new pay run's period and pay date. The pay date is on or after the last day of
 * the period and at most 31 days later; the period can't overlap another run's.
 */
export function readPeriod(
  text: { start: string; payDate: string },
  frequency: PayFrequency,
  others: readonly { start: string; end: string }[],
): { period: Period } | { error: string } {
  const start = text.start.trim();
  const ended = periodEndFor(frequency, start);
  if ("error" in ended) return ended;
  const payDate = text.payDate.trim();
  if (!isDate(payDate)) return { error: "Type the pay date as YYYY-MM-DD." };
  if (payDate < ended.end) return { error: `The pay date can't be before the period ends (${ended.end}).` };
  if (payDate > addDays(ended.end, 31)) return { error: "The pay date must be within a month of the period's end." };
  const clash = others.find((o) => o.start <= ended.end && start <= o.end);
  if (clash) return { error: `This period overlaps the pay run for ${clash.start} to ${clash.end}.` };
  return { period: { start, end: ended.end, payDate } };
}

/** "38.5", "38:30" (hours:minutes) or "" → hundredths of an hour; null when it isn't a number of hours. */
export function parseHours(text: string): number | null {
  const t = text.trim();
  if (t === "") return 0;
  const clock = /^(\d{1,3}):([0-5]\d)$/.exec(t);
  if (clock) return Number(clock[1]) * 100 + Math.round((Number(clock[2]) * 100) / 60);
  const dec = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(t);
  if (!dec) return null;
  return Number(dec[1]) * 100 + Number((dec[2] ?? "").padEnd(2, "0"));
}

/** Hundredths of an hour as text: 3825 → "38.25", 4000 → "40". */
export function hoursText(h: number): string {
  if (h === 0) return "";
  const whole = Math.floor(h / 100);
  const frac = h % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}

/** Each week's hours split into regular (up to 40) and overtime (over 40), added up. */
export function splitWeeklyHours(weekHours: readonly number[]): { regular: number; overtime: number } {
  let regular = 0;
  let overtime = 0;
  for (const h of weekHours) {
    regular += Math.min(h, OVERTIME_AFTER);
    overtime += Math.max(0, h - OVERTIME_AFTER);
  }
  return { regular, overtime };
}

/** True when someone worked here for at least one day of the period. */
export function employedDuring(e: { hiredOn: string; terminatedOn: string | null }, start: string, end: string): boolean {
  return e.hiredOn <= end && (e.terminatedOn === null || e.terminatedOn >= start);
}

/**
 * The hourly rate for a period: the rate on the last day they worked in it. `changedOn`
 * is a raise or cut that started during the period (after its first day), so a person can
 * check it: the whole period is paid at the newer rate.
 */
export function rateForPeriod(
  history: readonly PayHistoryRow[],
  e: { terminatedOn: string | null },
  start: string,
  end: string,
): { rate: bigint; changedOn: string | null } | null {
  const lastDay = e.terminatedOn && e.terminatedOn < end ? e.terminatedOn : end;
  const rate = rateOn(history, lastDay);
  if (rate === null) return null;
  const changed = history.find(
    (h) => (h.kind === "PROMOTION" || h.kind === "DEMOTION") && h.effectiveOn > start && h.effectiveOn <= lastDay,
  );
  return { rate, changedOn: changed?.effectiveOn ?? null };
}

/**
 * Shares an amount (a shop's card tips) in proportion to hours worked, to the cent. Leftover
 * cents go to the largest remainders (earlier people first on ties), so the shares add up exactly.
 */
export function shareByHours(total: bigint, hours: readonly number[]): bigint[] {
  const sum = hours.reduce((a, h) => a + BigInt(Math.max(0, h)), 0n);
  if (total <= 0n || sum === 0n) return hours.map(() => 0n);
  const exact = hours.map((h) => total * BigInt(Math.max(0, h)));
  const shares = exact.map((x) => x / sum);
  let left = total - shares.reduce((a, s) => a + s, 0n);
  const order = exact.map((x, i) => ({ i, rem: x % sum })).sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  for (const { i } of order) {
    if (left === 0n) break;
    shares[i] += 1n;
    left -= 1n;
  }
  return shares;
}

/** What one person's line needs from the form, as typed. */
export type LineText = { weekHours: string[]; regularHours: string; overtimeHours: string; cardTips: string; cashTips: string };

export type LineInputs = { weekHours: number[]; regularHours: number; overtimeHours: number; cardTips: bigint; cashTips: bigint };

const amount = (text: string): bigint | null => {
  const t = text.trim().replace(/[$,]/g, "");
  if (t === "") return 0n;
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(t);
  return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0")) : null;
};

/** Checks one person's hours and tips. `weeks` = weeksIn(frequency). */
export function readLine(text: LineText, weeks: number, name: string): { inputs: LineInputs } | { error: string } {
  let weekHours: number[] = [];
  let regularHours: number;
  let overtimeHours: number;
  if (weeks > 0) {
    for (let w = 0; w < weeks; w++) {
      const h = parseHours(text.weekHours[w] ?? "");
      if (h === null) return { error: `${name}: week ${w + 1} hours must be a number like 38.5 or 38:30.` };
      if (h > MAX_WEEK_HOURS) return { error: `${name}: ${hoursText(h)} hours in week ${w + 1} is too many. Check it.` };
      weekHours.push(h);
    }
    ({ regular: regularHours, overtime: overtimeHours } = splitWeeklyHours(weekHours));
  } else {
    const r = parseHours(text.regularHours);
    const o = parseHours(text.overtimeHours);
    if (r === null || o === null) return { error: `${name}: hours must be numbers like 80 or 86.5.` };
    regularHours = r;
    overtimeHours = o;
    weekHours = [];
  }
  const cardTips = amount(text.cardTips);
  const cashTips = amount(text.cashTips);
  if (cardTips === null || cashTips === null) return { error: `${name}: tips must be amounts like 42.50.` };
  return { inputs: { weekHours, regularHours, overtimeHours, cardTips, cashTips } };
}

/** Everything about the run that is the same for every paycheck in it. */
export type RunSettings = {
  frequency: PayFrequency;
  workState: StateCode;
  cardTipPayout: CardTipPayout;
  stateUnemployment?: { rateBps: number; wageBase: bigint };
  rates: YearRates;
};

/** One person's paycheck from their hours and tips. */
export function paycheckFor(
  line: { hourlyRate: bigint; inputs: LineInputs; tax: TaxSetup; yearToDateWages: bigint },
  run: RunSettings,
): Paycheck {
  return calculatePaycheck(
    {
      hourlyRate: line.hourlyRate,
      regularHours: line.inputs.regularHours,
      overtimeHours: line.inputs.overtimeHours,
      cardTips: line.inputs.cardTips,
      cashTips: line.inputs.cashTips,
      cardTipPayout: run.cardTipPayout,
      tax: line.tax,
      frequency: run.frequency,
      workState: run.workState,
      yearToDateWages: line.yearToDateWages,
      stateUnemployment: run.stateUnemployment,
    },
    run.rates,
  );
}

/** True when a line has nothing to pay: no hours and no tips. */
export function isEmptyLine(i: { regularHours: number; overtimeHours: number; cardTips: bigint; cashTips: bigint }): boolean {
  return i.regularHours === 0 && i.overtimeHours === 0 && i.cardTips === 0n && i.cashTips === 0n;
}

export type RunTotals = {
  people: number;
  hours: number;
  overtimeHours: number;
  grossPay: bigint;
  tips: bigint;
  withheld: bigint;
  netPay: bigint;
  cardTipsFromCash: bigint;
  employerTaxes: bigint;
  /** What the run costs the business: gross pay plus the employer's taxes. */
  totalCost: bigint;
};

type TotalsLine = {
  regularHours: number;
  overtimeHours: number;
  cardTips: bigint;
  cashTips: bigint;
  grossPay: bigint;
  federalIncomeTax: bigint;
  socialSecurity: bigint;
  medicare: bigint;
  stateIncomeTax: bigint;
  netPay: bigint;
  cardTipsFromCash: bigint;
  employerSocialSecurity: bigint;
  employerMedicare: bigint;
  employerFuta: bigint;
  employerStateUnemployment: bigint;
};

/** Totals for a run (or a shop within it). Empty lines don't count as people. */
export function runTotals(lines: readonly TotalsLine[]): RunTotals {
  const t: RunTotals = { people: 0, hours: 0, overtimeHours: 0, grossPay: 0n, tips: 0n, withheld: 0n, netPay: 0n, cardTipsFromCash: 0n, employerTaxes: 0n, totalCost: 0n };
  for (const l of lines) {
    if (!isEmptyLine(l)) t.people += 1;
    t.hours += l.regularHours + l.overtimeHours;
    t.overtimeHours += l.overtimeHours;
    t.grossPay += l.grossPay;
    t.tips += l.cardTips + l.cashTips;
    t.withheld += l.federalIncomeTax + l.socialSecurity + l.medicare + l.stateIncomeTax;
    t.netPay += l.netPay;
    t.cardTipsFromCash += l.cardTipsFromCash;
    t.employerTaxes += l.employerSocialSecurity + l.employerMedicare + l.employerFuta + l.employerStateUnemployment;
  }
  t.totalCost = t.grossPay + t.employerTaxes;
  return t;
}

/**
 * Warnings for the run as a whole: one that every paycheck has (e.g. "state tax is an
 * estimate") is shown once at the top instead of on every line.
 */
export function splitWarnings(lines: readonly { warnings: readonly string[] }[]): { runWide: string[]; perLine: string[][] } {
  const everyone = lines.length < 2 ? [] : lines[0].warnings.filter((w) => lines.every((l) => l.warnings.includes(w)));
  return { runWide: everyone, perLine: lines.map((l) => l.warnings.filter((w) => !everyone.includes(w))) };
}

/** Why a run can't be approved yet, or null when it can. */
export function whyNotApprovable(run: { status: string }, lines: readonly { regularHours: number; overtimeHours: number; cardTips: bigint; cashTips: bigint }[]): string | null {
  if (run.status !== "DRAFT") return "Only a draft pay run can be approved.";
  if (lines.every(isEmptyLine)) return "Nobody has hours or tips yet.";
  return null;
}
