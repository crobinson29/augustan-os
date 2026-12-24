// State income tax withholding checked against each state's own formula (tax-rates.ts `source`),
// using the worked examples the states print where there is one.
import { describe, expect, test } from "vitest";
import { calculatePaycheck, stateWithholding, type TaxSetup } from "@/modules/payroll/paycheck";
import { readEmployee, taxSetupOf } from "@/modules/payroll/employees";
import { payrollRates } from "@/modules/payroll/tax-rates";

const r26 = payrollRates[2026];
const r27 = payrollRates[2027];

const setup = (over: Partial<TaxSetup> = {}): TaxSetup => ({
  filingStatus: "SINGLE",
  step2Checkbox: false,
  step3Credits: 0n,
  step4aOtherIncome: 0n,
  step4bDeductions: 0n,
  step4cExtra: 0n,
  ilLine1: 0,
  ilLine2: 0,
  stateExtra: 0n,
  ...over,
});

describe("Kentucky (42A003 TCF, 2026)", () => {
  test("the form's example: monthly $3,270 → $104.65", () => {
    // $3,270 × 12 = $39,240 − $3,360 = $35,880 × 3.5% = $1,255.80 ÷ 12.
    expect(stateWithholding(327_000n, setup(), 12, r26.states.KY, r26)).toEqual({ amount: 10_465n, estimate: false });
  });
  test("biweekly $1,500 → $47.98 (to the nearest cent)", () => {
    // $39,000 − $3,360 = $35,640 × 3.5% = $1,247.40 ÷ 26 = $47.977.
    expect(stateWithholding(150_000n, setup(), 26, r26.states.KY, r26).amount).toBe(4_798n);
  });
  test("2027 stays an estimate until Kentucky publishes its standard deduction", () => {
    expect(stateWithholding(150_000n, setup(), 26, r27.states.KY, r27).estimate).toBe(true);
  });
});

describe("North Carolina (NC-30)", () => {
  test("NC-30 2027 example: weekly $450, 2 allowances → $4", () => {
    // $23,400 − $12,750 − 2 × $2,500 = $5,650 × 3.59% = $202.84 ÷ 52 = $3.90, rounded to $4.
    expect(stateWithholding(45_000n, setup({ stateAllowances: 2 }), 52, r27.states.NC, r27)).toEqual({ amount: 400n, estimate: false });
  });
  test("married uses the single standard deduction; head of household $19,125", () => {
    const married = stateWithholding(200_000n, setup({ filingStatus: "MARRIED_JOINT" }), 26, r27.states.NC, r27).amount;
    const single = stateWithholding(200_000n, setup(), 26, r27.states.NC, r27).amount;
    expect(married).toBe(single);
    // $52,000 − $19,125 = $32,875 × 3.59% = $1,180.21 ÷ 26 = $45.39 → $45.
    expect(stateWithholding(200_000n, setup({ filingStatus: "HEAD_OF_HOUSEHOLD" }), 26, r27.states.NC, r27).amount).toBe(4_500n);
  });
  test("2026 uses 4.09% and is still labelled an estimate", () => {
    // $52,000 − $12,750 = $39,250 × 4.09% = $1,605.33 ÷ 26 = $61.74 → $62.
    expect(stateWithholding(200_000n, setup(), 26, r26.states.NC, r26)).toEqual({ amount: 6_200n, estimate: true });
  });
});

describe("Indiana (Departmental Notice #1)", () => {
  test("2027 example: weekly $800 less $326.92 of exemptions → $13.72", () => {
    // $326.92 a week is $17,000 a year: 2 personal exemptions ($2,000) and 10 dependents ($15,000).
    // ($800 − $326.92) × 2.90% = $13.72.
    const tax = setup({ stateAllowances: 2, stateDependents: 10 });
    expect(stateWithholding(80_000n, tax, 52, r27.states.IN, r27)).toEqual({ amount: 1_372n, estimate: false });
  });
  test("2026 rate 2.95%: biweekly $1,200, 1 exemption → $34.27", () => {
    // $31,200 − $1,000 = $30,200 × 2.95% = $890.90 ÷ 26 = $34.265 → $34.27.
    expect(stateWithholding(120_000n, setup({ stateAllowances: 1 }), 26, r26.states.IN, r26).amount).toBe(3_427n);
  });
});

describe("Mississippi (computer payroll flowchart, 2026)", () => {
  test("biweekly $1,000, Single → $12 (whole dollars)", () => {
    // $26,000 − ($6,000 + $2,300) = $17,700; ($17,700 − $10,000) × 4% = $308 ÷ 26 = $11.85 → $12.
    expect(stateWithholding(100_000n, setup(), 26, r26.states.MS, r26)).toEqual({ amount: 1_200n, estimate: false });
  });
  test("head of family with one dependent → $5", () => {
    // $26,000 − ($8,000 + $1,500 + $3,400) = $13,100; $3,100 × 4% = $124 ÷ 26 = $4.77 → $5.
    const tax = setup({ filingStatus: "HEAD_OF_HOUSEHOLD", stateDependents: 1 });
    expect(stateWithholding(100_000n, tax, 26, r26.states.MS, r26).amount).toBe(500n);
  });
  test("married: $12,000 exemption and $4,600 standard deduction", () => {
    // $52,000 − $16,600 = $35,400; $25,400 × 4% = $1,016 ÷ 26 = $39.08 → $39.
    expect(stateWithholding(200_000n, setup({ filingStatus: "MARRIED_JOINT" }), 26, r26.states.MS, r26).amount).toBe(3_900n);
  });
  test("2027 at 3.75% is labelled an estimate until the 2027 flowchart is out", () => {
    expect(stateWithholding(100_000n, setup(), 26, r27.states.MS, r27)).toEqual({ amount: 1_100n, estimate: true });
  });
  test("extra withholding is added on top", () => {
    expect(stateWithholding(100_000n, setup({ stateExtra: 500n }), 26, r26.states.MS, r26).amount).toBe(1_700n);
  });
});

describe("Pennsylvania and states still estimated", () => {
  test("Pennsylvania: flat 3.07%, no exemptions", () => {
    expect(stateWithholding(100_000n, setup({ stateAllowances: 3 }), 26, r26.states.PA, r26)).toEqual({ amount: 3_070n, estimate: false });
  });
  test("the paycheck warns only for estimated states", () => {
    const input = {
      hourlyRate: 1_500n,
      regularHours: 8_000,
      overtimeHours: 0,
      cardTips: 0n,
      cashTips: 0n,
      cardTipPayout: "PAYCHECK" as const,
      frequency: "BIWEEKLY" as const,
      tax: setup(),
      yearToDateWages: 0n,
    };
    const warned = (workState: "PA" | "MI") =>
      calculatePaycheck({ ...input, workState }, r26).warnings.some((w) => w.includes("is an estimate"));
    expect(warned("PA")).toBe(false);
    expect(warned("MI")).toBe(true);
  });
});

describe("state form allowances on the employee", () => {
  const text = {
    firstName: "Sam",
    lastName: "Lee",
    locationId: "loc",
    jobTitle: "Crew",
    hourlyRate: "15",
    hiredOn: "2026-01-05",
    email: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    homeState: "",
    postalCode: "",
    filingStatus: "SINGLE",
    w4Form: "CURRENT",
    w4Allowances: "",
    w4Step2: false,
    w4Step3Credits: "",
    w4Step4aOther: "",
    w4Step4bDeduction: "",
    w4Step4cExtra: "",
    ilLine1: "",
    ilLine2: "",
    stateExtra: "",
  };
  const rules = { isNew: true, rules: { state: "MS" as const, rates: r26 }, today: "2026-12-23", shopIds: ["loc"] };
  test("read and passed to the paycheck", () => {
    const r = readEmployee({ ...text, stateAllowances: "2", stateDependents: "1" }, rules);
    expect("values" in r && r.values.stateAllowances).toBe(2);
    expect("values" in r && taxSetupOf({ ...r.values }).stateDependents).toBe(1);
  });
  test("blank is 0; text is refused", () => {
    const blank = readEmployee(text, rules);
    expect("values" in blank && blank.values.stateAllowances).toBe(0);
    expect(readEmployee({ ...text, stateDependents: "two" }, rules)).toEqual({
      error: "State form allowances and dependents must be whole numbers (0 to 99).",
    });
  });
});
