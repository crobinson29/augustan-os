/**
 * Employee records: reading the forms, raises and cuts, terminations, and which rate
 * applied on a day. Pure functions (no database), tested in tests/employees.test.ts.
 * Dates are "YYYY-MM-DD" text; money is whole cents.
 *
 * Built so payroll can later pay people and file taxes itself: every pay change is kept
 * (rateOn reads the history, so a pay run for an earlier period uses the rate of the
 * time), and the employee record holds what stubs and W-2s need except the SSN.
 */
import { parseMoney } from "@/lib/money";
import type { CardTipPayout, PayFrequency, TaxSetup, W4Form } from "./paycheck";
import { minimumWageFor } from "./paycheck";
import type { FilingStatus, StateCode, YearRates } from "./tax-rates";

export type PayChangeKind = "HIRE" | "PROMOTION" | "DEMOTION" | "TERMINATION" | "REHIRE";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const fmt = (c: bigint) => `$${c / 100n}.${String(c % 100n).padStart(2, "0")}`;

/** "$7.25", "7.25" or "7" → cents; null when it isn't an amount. */
export function parseAmount(text: string): bigint | null {
  try {
    return parseMoney(text.replace(/\$/g, "").replace(/\/\s*h(ou)?r?$/i, ""), "USD").amount;
  } catch {
    return null;
  }
}

/** True when the text is one of the 50 states or DC in the rates file. */
export function isStateCode(code: string, rates: YearRates): code is StateCode {
  return Object.hasOwn(rates.states, code);
}

/** The states for a drop-down, by name. */
export function stateOptions(rates: YearRates): { code: StateCode; name: string }[] {
  return (Object.keys(rates.states) as StateCode[])
    .map((code) => ({ code, name: rates.states[code].name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** What the minimum wage check needs: the state and its rates. */
export type WageRules = { state: StateCode; rates: YearRates };

/** Refusal text when a rate is under the state's minimum wage, else null. */
export function minimumWageProblem(rate: bigint, rules: WageRules): string | null {
  const minimum = minimumWageFor(rules.state, rules.rates);
  if (rate >= minimum) return null;
  return `${fmt(rate)} an hour is below ${rules.rates.states[rules.state].name}'s minimum wage of ${fmt(minimum)}.`;
}

// ─── The employee form ──────────────────────────────────────────────────────

export type EmployeeFormText = {
  firstName: string;
  lastName: string;
  locationId: string;
  jobTitle: string;
  /** Only read when adding someone: later changes go through promote / demote. */
  hourlyRate: string;
  hiredOn: string;
  email: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  homeState: string;
  postalCode: string;
  filingStatus: string;
  w4Form: string;
  w4Allowances: string;
  w4Step2: boolean;
  w4Step3Credits: string;
  w4Step4aOther: string;
  w4Step4bDeduction: string;
  w4Step4cExtra: string;
  ilLine1: string;
  ilLine2: string;
  /** State form allowances (or personal exemptions) and dependents. */
  stateAllowances?: string;
  stateDependents?: string;
  stateExtra: string;
};

export type EmployeeValues = {
  firstName: string;
  lastName: string;
  locationId: string;
  jobTitle: string;
  hourlyRate: bigint;
  hiredOn: string;
  email: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  homeState: string;
  postalCode: string;
  filingStatus: FilingStatus;
  w4Form: W4Form;
  w4Allowances: number;
  w4Step2: boolean;
  w4Step3Credits: bigint;
  w4Step4aOther: bigint;
  w4Step4bDeduction: bigint;
  w4Step4cExtra: bigint;
  ilLine1: number;
  ilLine2: number;
  stateAllowances: number;
  stateDependents: number;
  stateExtra: bigint;
};

export const w4Forms: { value: W4Form; label: string }[] = [
  { value: "CURRENT", label: "2020 or later" },
  { value: "PRE_2020", label: "2019 or earlier (allowances)" },
];

export const filingStatuses: { value: FilingStatus; label: string }[] = [
  { value: "SINGLE", label: "Single or married filing separately" },
  { value: "MARRIED_JOINT", label: "Married filing jointly" },
  { value: "HEAD_OF_HOUSEHOLD", label: "Head of household" },
];

/**
 * Checks an employee form. `isNew` reads the starting rate (and checks it against the
 * minimum wage); an edit keeps the rate, which only promote / demote change.
 */
export function readEmployee(
  text: EmployeeFormText,
  opts: { isNew: boolean; rules: WageRules; today: string; shopIds: readonly string[] },
): { values: EmployeeValues } | { error: string } {
  const firstName = text.firstName.trim();
  const lastName = text.lastName.trim();
  if (!firstName || !lastName) return { error: "Type the first and last name." };
  if (!opts.shopIds.includes(text.locationId)) return { error: "Choose the shop they work at." };
  const hiredOn = text.hiredOn.trim();
  if (!isDate(hiredOn)) return { error: "Type the hire date as YYYY-MM-DD." };

  let hourlyRate = 0n;
  if (opts.isNew) {
    if (hiredOn > opts.today) return { error: "The hire date can't be in the future: add them on their first day." };
    const rate = parseAmount(text.hourlyRate);
    if (rate === null || rate <= 0n) return { error: "Type the hourly pay, e.g. 7.25." };
    const low = minimumWageProblem(rate, opts.rules);
    if (low) return { error: low };
    hourlyRate = rate;
  }

  const filingStatus = filingStatuses.find((f) => f.value === text.filingStatus)?.value;
  if (!filingStatus) return { error: "Choose the filing status from their W-4." };
  const w4Form = w4Forms.find((f) => f.value === (text.w4Form.trim() || "CURRENT"))?.value;
  if (!w4Form) return { error: "Choose which W-4 they gave: 2020 or later, or 2019 or earlier." };

  const yearly: Record<string, bigint> = {};
  for (const [key, label] of [
    ["w4Step3Credits", "Step 3 (credits)"],
    ["w4Step4aOther", "Step 4(a) (other income)"],
    ["w4Step4bDeduction", "Step 4(b) (deductions)"],
    ["w4Step4cExtra", "Step 4(c) (extra withholding)"],
    ["stateExtra", "Extra state withholding"],
  ] as const) {
    const raw = text[key].trim();
    const value = raw === "" ? 0n : parseAmount(raw);
    if (value === null || value < 0n) return { error: `${label} must be an amount of 0 or more.` };
    yearly[key] = value;
  }
  const count = (raw: string) => (raw.trim() === "" ? 0 : /^\d{1,2}$/.test(raw.trim()) ? Number(raw.trim()) : null);
  const ilLine1 = count(text.ilLine1);
  const ilLine2 = count(text.ilLine2);
  if (ilLine1 === null || ilLine2 === null) return { error: "IL-W-4 allowances must be whole numbers." };
  const stateAllowances = count(text.stateAllowances ?? "");
  const stateDependents = count(text.stateDependents ?? "");
  if (stateAllowances === null || stateDependents === null)
    return { error: "State form allowances and dependents must be whole numbers (0 to 99)." };
  const w4Allowances = count(text.w4Allowances);
  if (w4Allowances === null) return { error: "W-4 allowances must be a whole number (0 to 99)." };
  if (w4Form === "PRE_2020") {
    // Pub. 15-T Worksheet 1A step 2 note: no Head of Household table for these forms.
    if (filingStatus === "HEAD_OF_HOUSEHOLD")
      return {
        error:
          'A 2019 or earlier W-4 has no Head of household: choose Single (also for "Married, but withhold at higher Single rate") or Married filing jointly (for "Married").',
      };
    if (text.w4Step2 || yearly.w4Step3Credits || yearly.w4Step4aOther || yearly.w4Step4bDeduction)
      return { error: "Steps 2, 3, 4(a) and 4(b) are only on 2020 and later W-4s: leave them empty for a 2019 or earlier one (line 6 extra withholding goes in Step 4(c))." };
  } else if (w4Allowances > 0) {
    return { error: 'Allowances are only on 2019 or earlier W-4s: set the W-4 to "2019 or earlier", or leave allowances empty.' };
  }

  const homeState = text.homeState.trim().toUpperCase();
  if (homeState && !isStateCode(homeState, opts.rules.rates)) return { error: "Choose their home state from the list." };
  const email = text.email.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email address doesn't look right." };

  return {
    values: {
      firstName,
      lastName,
      locationId: text.locationId,
      jobTitle: text.jobTitle.trim(),
      hourlyRate,
      hiredOn,
      email,
      addressLine1: text.addressLine1.trim(),
      addressLine2: text.addressLine2.trim(),
      city: text.city.trim(),
      homeState,
      postalCode: text.postalCode.trim(),
      filingStatus,
      w4Form,
      w4Allowances,
      w4Step2: text.w4Step2,
      w4Step3Credits: yearly.w4Step3Credits,
      w4Step4aOther: yearly.w4Step4aOther,
      w4Step4bDeduction: yearly.w4Step4bDeduction,
      w4Step4cExtra: yearly.w4Step4cExtra,
      ilLine1,
      ilLine2,
      stateAllowances,
      stateDependents,
      stateExtra: yearly.stateExtra,
    },
  };
}

/** The W-4 and state choices saved on an employee, as the paycheck needs them. */
export function taxSetupOf(e: {
  filingStatus: "SINGLE" | "MARRIED_JOINT" | "HEAD_OF_HOUSEHOLD";
  w4Form?: W4Form;
  w4Allowances?: number;
  w4Step2: boolean;
  w4Step3Credits: bigint;
  w4Step4aOther: bigint;
  w4Step4bDeduction: bigint;
  w4Step4cExtra: bigint;
  ilLine1: number;
  ilLine2: number;
  stateAllowances?: number;
  stateDependents?: number;
  stateExtra: bigint;
}): TaxSetup {
  return {
    filingStatus: e.filingStatus,
    w4Form: e.w4Form ?? "CURRENT",
    allowances: e.w4Allowances ?? 0,
    step2Checkbox: e.w4Step2,
    step3Credits: e.w4Step3Credits,
    step4aOtherIncome: e.w4Step4aOther,
    step4bDeductions: e.w4Step4bDeduction,
    step4cExtra: e.w4Step4cExtra,
    ilLine1: e.ilLine1,
    ilLine2: e.ilLine2,
    stateAllowances: e.stateAllowances ?? 0,
    stateDependents: e.stateDependents ?? 0,
    stateExtra: e.stateExtra,
  };
}

// ─── Promote, demote, terminate, rehire ─────────────────────────────────────

/** What the actions need to know about the employee as they are now. */
export type EmployeeNow = {
  hourlyRate: bigint;
  jobTitle: string;
  hiredOn: string;
  terminatedOn: string | null;
  /** The latest pay change's effective date: a new change can't be dated before it. */
  lastChangeOn: string;
};

export type PayChange = {
  kind: PayChangeKind;
  effectiveOn: string;
  oldRate: bigint;
  newRate: bigint;
  oldTitle: string;
  newTitle: string;
  note: string;
};

function checkDate(date: string, who: EmployeeNow, today: string): string | null {
  if (!isDate(date)) return "Type the date as YYYY-MM-DD.";
  if (date > today) return "The date can't be in the future.";
  if (date < who.lastChangeOn) return `The date can't be before their last change (${who.lastChangeOn}).`;
  return null;
}

/**
 * A raise (PROMOTION) or cut (DEMOTION) by the amount the employer typed, e.g. "0.50"
 * for 50 cents more an hour. A new job title is optional.
 */
export function readPayChange(
  text: { direction: string; amount: string; jobTitle: string; effectiveOn: string; note: string },
  who: EmployeeNow,
  opts: { rules: WageRules; today: string },
): { change: PayChange } | { error: string } {
  if (who.terminatedOn) return { error: "They no longer work here. Rehire them first." };
  const kind = text.direction === "promote" ? "PROMOTION" : text.direction === "demote" ? "DEMOTION" : null;
  if (!kind) return { error: "Choose promote or demote." };
  const amount = parseAmount(text.amount);
  if (amount === null || amount <= 0n) return { error: "Type how much an hour to change pay by, e.g. 0.50." };
  const newRate = kind === "PROMOTION" ? who.hourlyRate + amount : who.hourlyRate - amount;
  if (newRate <= 0n) return { error: `That would take pay to ${fmt(newRate < 0n ? 0n : newRate)} an hour.` };
  const low = minimumWageProblem(newRate, opts.rules);
  if (low) return { error: kind === "DEMOTION" ? `${low} Pay can't be lowered that far.` : `${low} Raise it by more.` };
  const date = text.effectiveOn.trim();
  const badDate = checkDate(date, who, opts.today);
  if (badDate) return { error: badDate };
  const newTitle = text.jobTitle.trim() || who.jobTitle;
  return {
    change: { kind, effectiveOn: date, oldRate: who.hourlyRate, newRate, oldTitle: who.jobTitle, newTitle, note: text.note.trim() },
  };
}

export const terminationReasons = ["Fired", "Quit", "Laid off", "Seasonal end", "Other"] as const;

/** Ends someone's employment on their last day worked. Their records stay. */
export function readTermination(
  text: { lastDay: string; reason: string; note: string },
  who: EmployeeNow,
  today: string,
): { change: PayChange; reason: string } | { error: string } {
  if (who.terminatedOn) return { error: "They are already terminated." };
  const reason = terminationReasons.find((r) => r === text.reason);
  if (!reason) return { error: "Choose a reason." };
  const date = text.lastDay.trim();
  if (!isDate(date)) return { error: "Type the last day worked as YYYY-MM-DD." };
  if (date < who.hiredOn) return { error: "The last day can't be before they were hired." };
  if (date < who.lastChangeOn) return { error: `The last day can't be before their last change (${who.lastChangeOn}).` };
  // A last day up to two weeks ahead is allowed (notice given); further is a mistake.
  if (date > addDays(today, 14)) return { error: "The last day can be at most two weeks from today." };
  const note = text.note.trim();
  return {
    change: {
      kind: "TERMINATION",
      effectiveOn: date,
      oldRate: who.hourlyRate,
      newRate: who.hourlyRate,
      oldTitle: who.jobTitle,
      newTitle: who.jobTitle,
      note: note ? `${reason}: ${note}` : reason,
    },
    reason,
  };
}

/** Brings a terminated employee back, at their old rate unless a new one is typed. */
export function readRehire(
  text: { date: string; hourlyRate: string },
  who: EmployeeNow,
  opts: { rules: WageRules; today: string },
): { change: PayChange } | { error: string } {
  if (!who.terminatedOn) return { error: "They still work here." };
  const date = text.date.trim();
  if (!isDate(date)) return { error: "Type the date they start again as YYYY-MM-DD." };
  if (date <= who.terminatedOn) return { error: `They start again after their last day (${who.terminatedOn}).` };
  if (date > opts.today) return { error: "The date can't be in the future: rehire them on their first day back." };
  const typed = text.hourlyRate.trim();
  const rate = typed ? parseAmount(typed) : who.hourlyRate;
  if (rate === null || rate <= 0n) return { error: "Type the hourly pay, e.g. 7.25." };
  const low = minimumWageProblem(rate, opts.rules);
  if (low) return { error: low };
  return {
    change: { kind: "REHIRE", effectiveOn: date, oldRate: who.hourlyRate, newRate: rate, oldTitle: who.jobTitle, newTitle: who.jobTitle, note: "" },
  };
}

// ─── Reading the history ────────────────────────────────────────────────────

export type PayHistoryRow = { kind: PayChangeKind; effectiveOn: string; newRate: bigint; createdAt?: Date };

/**
 * The hourly rate on a day, from the pay history; null when they weren't employed then
 * (before hire, or after a termination's last day and before a rehire).
 */
export function rateOn(history: readonly PayHistoryRow[], date: string): bigint | null {
  const sorted = [...history]
    .filter((h) => h.effectiveOn <= date)
    .sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn) || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
  const last = sorted.at(-1);
  if (!last) return null;
  // A termination's date is the last day worked, so they are still paid that day.
  if (last.kind === "TERMINATION") return last.effectiveOn === date ? last.newRate : null;
  return last.newRate;
}

export type EmploymentStatus = "active" | "leaving" | "terminated";

/** Active, leaving (last day still ahead) or terminated, as of today. */
export function employmentStatus(terminatedOn: string | null, today: string): EmploymentStatus {
  if (!terminatedOn) return "active";
  return terminatedOn >= today ? "leaving" : "terminated";
}

/** Plain words for a history row, e.g. "Promoted: $7.25 → $7.75 an hour". */
export function describePayChange(c: { kind: PayChangeKind; oldRate: bigint | null; newRate: bigint; oldTitle?: string | null; newTitle?: string | null }): string {
  const titled = c.newTitle && c.oldTitle !== c.newTitle ? ` (${c.oldTitle ? `${c.oldTitle} → ` : ""}${c.newTitle})` : "";
  switch (c.kind) {
    case "HIRE":
      return `Hired at ${fmt(c.newRate)} an hour${c.newTitle ? ` (${c.newTitle})` : ""}`;
    case "PROMOTION":
      return `Promoted: ${fmt(c.oldRate ?? 0n)} → ${fmt(c.newRate)} an hour${titled}`;
    case "DEMOTION":
      return `Demoted: ${fmt(c.oldRate ?? 0n)} → ${fmt(c.newRate)} an hour${titled}`;
    case "TERMINATION":
      return "Terminated (last day worked)";
    case "REHIRE":
      return `Rehired at ${fmt(c.newRate)} an hour`;
  }
}

/** Employees still working who earn less than a (new) state's minimum wage. */
export function belowMinimum<T extends { hourlyRate: bigint; terminatedOn: string | null }>(employees: readonly T[], rules: WageRules, today: string): T[] {
  const minimum = minimumWageFor(rules.state, rules.rates);
  return employees.filter((e) => employmentStatus(e.terminatedOn, today) !== "terminated" && e.hourlyRate < minimum);
}

// ─── Payroll settings ───────────────────────────────────────────────────────

/** How often federal payroll taxes are deposited (the IRS sets it for each employer). */
export type DepositSchedule = "MONTHLY" | "SEMIWEEKLY";

export type PayrollSettingsValues = {
  workState: StateCode;
  payFrequency: PayFrequency;
  cardTipPayout: CardTipPayout;
  depositSchedule: DepositSchedule;
  stateUnemploymentRateBps: number | null;
  stateUnemploymentWageBase: bigint | null;
  federalEin: string | null;
  stateWithholdingId: string | null;
  stateUnemploymentId: string | null;
  employerAddress: string | null;
};

/**
 * Placeholders until a company saves its own settings (`saved: false`): nothing is calculated
 * with them, since adding staff and starting a pay run first ask for the state (see
 * PAYROLL_SETTINGS_FIRST). The state here is only a stand-in, never assumed.
 */
export const PAYROLL_SETTINGS_FIRST =
  "First choose the state the shops are in and the pay schedule on Payroll → Settings.";

export const defaultPayrollSettings = (state: StateCode = "MS"): PayrollSettingsValues => ({
  workState: state,
  payFrequency: "BIWEEKLY",
  cardTipPayout: "PAYCHECK",
  depositSchedule: "MONTHLY",
  stateUnemploymentRateBps: null,
  stateUnemploymentWageBase: null,
  federalEin: null,
  stateWithholdingId: null,
  stateUnemploymentId: null,
  employerAddress: null,
});

/** "2.7" (percent) → 270 basis points; null when blank. */
export function parsePercentBps(text: string): number | null | "bad" {
  const t = text.trim().replace(/%$/, "");
  if (!t) return null;
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return "bad";
  const [whole, frac = ""] = t.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export function readPayrollSettings(
  text: {
    workState: string;
    payFrequency: string;
    cardTipPayout: string;
    depositSchedule?: string;
    stateUnemploymentRate: string;
    stateUnemploymentWageBase: string;
    federalEin: string;
    stateWithholdingId: string;
    stateUnemploymentId: string;
    employerAddress?: string;
  },
  rates: YearRates,
): { values: PayrollSettingsValues } | { error: string } {
  const workState = text.workState.trim().toUpperCase();
  if (!isStateCode(workState, rates)) return { error: "Choose the state the shops are in." };
  const payFrequency = (["WEEKLY", "BIWEEKLY", "SEMIMONTHLY", "MONTHLY"] as const).find((f) => f === text.payFrequency);
  if (!payFrequency) return { error: "Choose how often people are paid." };
  const cardTipPayout = (["PAYCHECK", "CASH_DEPOSIT"] as const).find((p) => p === text.cardTipPayout);
  if (!cardTipPayout) return { error: "Choose how card tips are paid." };
  const depositSchedule = (["MONTHLY", "SEMIWEEKLY"] as const).find((p) => p === (text.depositSchedule || "MONTHLY"));
  if (!depositSchedule) return { error: "Choose how often federal payroll taxes are deposited." };
  const rate = parsePercentBps(text.stateUnemploymentRate);
  if (rate === "bad") return { error: "Type the state unemployment rate as a percent, e.g. 2.7." };
  const baseText = text.stateUnemploymentWageBase.trim();
  const base = baseText ? parseAmount(baseText) : null;
  if (baseText && (base === null || base <= 0n)) return { error: "Type the state unemployment wage base in dollars, e.g. 14000." };
  if ((rate === null) !== (base === null)) return { error: "Type both the state unemployment rate and its wage base, or neither." };
  const ein = text.federalEin.trim();
  if (ein && !/^\d{2}-?\d{7}$/.test(ein)) return { error: "The EIN has 9 digits, e.g. 12-3456789." };
  const blank = (s: string) => s.trim() || null;
  return {
    values: {
      workState,
      payFrequency,
      cardTipPayout,
      depositSchedule,
      stateUnemploymentRateBps: rate,
      stateUnemploymentWageBase: base,
      federalEin: ein ? `${ein.replace("-", "").slice(0, 2)}-${ein.replace("-", "").slice(2)}` : null,
      stateWithholdingId: blank(text.stateWithholdingId),
      stateUnemploymentId: blank(text.stateUnemploymentId),
      employerAddress: blank((text.employerAddress ?? "").replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 4).join("\n")),
    },
  };
}

/** "YYYY-MM-DD" plus days. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
