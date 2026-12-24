// 2027 federal withholding (IRS Pub. 15-T (2027), dated December 2, 2026), 2019 or earlier
// Forms W-4 (Worksheet 1A lines 1j–1l), choosing the year by pay date, and Mississippi 2027.
import { describe, expect, test } from "vitest";
import { calculatePaycheck, federalWithholding, type PaycheckInput, type TaxSetup } from "@/modules/payroll/paycheck";
import { readEmployee, taxSetupOf, type EmployeeFormText } from "@/modules/payroll/employees";
import { payrollRates, ratesFor } from "@/modules/payroll/tax-rates";

const r26 = payrollRates[2026];
const r27 = payrollRates[2027];

const w4 = (over: Partial<TaxSetup> = {}): TaxSetup => ({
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
const oldW4 = (allowances: number, over: Partial<TaxSetup> = {}) => w4({ w4Form: "PRE_2020", allowances, ...over });
/** Pub. 15-T "Rounding": withheld amounts may be rounded to the nearest dollar (50¢ up). */
const nearestDollar = (cents: bigint) => ((cents + 50n) / 100n) * 100n;

describe("IRS Pub. 15-T (2027) worked example", () => {
  test("page 6: weekly, Single, 1 allowance on a 2019 W-4, $536.50 for withholding → $31", () => {
    // $300 of wages plus $236.50 (Table 1, the nonresident alien add-on, weekly) = $536.50.
    // The IRS works it with the wage bracket tables and gets $31. By the percentage method:
    // $536.50 × 52 = $27,898 − $4,300 (1 allowance) = $23,598; Single row $20,800:
    // $1,280 + 12% × $2,798 = $1,615.76 a year ÷ 52 = $31.07.
    const cents = federalWithholding(53_650n, oldW4(1), 52, r27);
    expect(cents).toBe(3_107n);
    expect(nearestDollar(cents)).toBe(3_100n);
  });
});

describe("2027 tables, as printed on page 12", () => {
  const f = r27.federal;
  const row = (t: typeof f.standard.SINGLE, from: number) => t.find((r) => r.from === BigInt(from * 100));

  test("worksheet amounts: $12,900 / $8,600 (line 1g) and $4,300 per allowance (line 1k)", () => {
    expect(f.line1g).toEqual({ marriedJoint: 1_290_000n, other: 860_000n });
    expect(f.allowance).toBe(430_000n);
    expect(r26.federal.allowance).toBe(430_000n);
  });

  test("first taxed row and top row of each table", () => {
    expect(row(f.standard.MARRIED_JOINT, 20_300)).toEqual({ from: 2_030_000n, base: 0n, rateBps: 1000 });
    expect(row(f.standard.MARRIED_JOINT, 813_950)).toEqual({ from: 81_395_000n, base: 21_329_050n, rateBps: 3700 });
    expect(row(f.standard.SINGLE, 8_000)).toEqual({ from: 800_000n, base: 0n, rateBps: 1000 });
    expect(row(f.standard.SINGLE, 669_375)).toEqual({ from: 66_937_500n, base: 19_923_775n, rateBps: 3700 });
    expect(row(f.standard.HEAD_OF_HOUSEHOLD, 677_675)).toEqual({ from: 67_767_500n, base: 19_736_000n, rateBps: 3700 });
    expect(row(f.step2Checkbox.MARRIED_JOINT, 413_425)).toEqual({ from: 41_342_500n, base: 10_664_525n, rateBps: 3700 });
    expect(row(f.step2Checkbox.SINGLE, 338_988)).toEqual({ from: 33_898_800n, base: 9_961_888n, rateBps: 3700 });
    expect(row(f.step2Checkbox.HEAD_OF_HOUSEHOLD, 343_138)).toEqual({ from: 34_313_800n, base: 9_868_000n, rateBps: 3700 });
    for (const t of [...Object.values(f.standard), ...Object.values(f.step2Checkbox)]) expect(t).toHaveLength(8);
  });

  test("Social Security wage base $192,300 in 2027 ($184,500 in 2026)", () => {
    expect(r27.socialSecurity).toEqual({ rateBps: 620, wageBase: 19_230_000n });
    expect(r26.socialSecurity.wageBase).toBe(18_450_000n);
  });
});

describe("the automated tables agree with the 2027 weekly manual tables (page 58)", () => {
  // The manual tables are the annual ones ÷ 52, rounded; they may differ by a few cents.
  const close = (cents: bigint, manual: bigint) => expect(cents > manual ? cents - manual : manual - cents).toBeLessThanOrEqual(10n);

  test("Single, $1,000 a week: $24.60 + 12% over $565 = $76.80", () => {
    close(federalWithholding(100_000n, w4(), 52, r27), 7_680n);
  });
  test("Married filing jointly, $2,000 a week: $49.30 + 12% over $1,131 = $153.58", () => {
    close(federalWithholding(200_000n, w4({ filingStatus: "MARRIED_JOINT" }), 52, r27), 15_358n);
  });
  test("Single, Step 2 box checked, $1,000 a week: $57.54 + 22% over $660 = $132.34", () => {
    close(federalWithholding(100_000n, w4({ step2Checkbox: true }), 52, r27), 13_234n);
  });
});

describe("2019 or earlier W-4 (Worksheet 1A lines 1j–1l)", () => {
  test("Married, 3 allowances, $2,000 every two weeks, plus $10 extra (line 6)", () => {
    // $52,000 − 3 × $4,300 = $39,100; Married filing jointly row $20,300: 10% × $18,800 = $1,880 ÷ 26 = $72.30.
    expect(federalWithholding(200_000n, oldW4(3, { filingStatus: "MARRIED_JOINT" }), 26, r27)).toBe(7_230n);
    expect(federalWithholding(200_000n, oldW4(3, { filingStatus: "MARRIED_JOINT", step4cExtra: 1_000n }), 26, r27)).toBe(8_230n);
  });

  test("no $8,600 line 1g amount, and Steps 2–4(b) don't apply", () => {
    // 0 allowances: $26,000 straight into the Single table: $1,280 + 12% × $5,200 = $1,904 ÷ 26 = $73.23.
    expect(federalWithholding(100_000n, oldW4(0), 26, r27)).toBe(7_323n);
    const ignored = oldW4(0, { step2Checkbox: true, step3Credits: 200_000n, step4aOtherIncome: 500_000n, step4bDeductions: 500_000n });
    expect(federalWithholding(100_000n, ignored, 26, r27)).toBe(7_323n);
  });

  test("never uses the Head of Household table", () => {
    const hoh = oldW4(1, { filingStatus: "HEAD_OF_HOUSEHOLD" });
    expect(federalWithholding(100_000n, hoh, 26, r27)).toBe(federalWithholding(100_000n, oldW4(1), 26, r27));
  });

  test("allowances above the wages mean nothing withheld", () => {
    expect(federalWithholding(10_000n, oldW4(5), 26, r27)).toBe(0n);
  });

  test("employees saved before this change count as 2020 or later W-4s", () => {
    const saved = { filingStatus: "SINGLE" as const, w4Step2: false, w4Step3Credits: 0n, w4Step4aOther: 0n, w4Step4bDeduction: 0n, w4Step4cExtra: 0n, ilLine1: 0, ilLine2: 0, stateExtra: 0n };
    expect(taxSetupOf(saved)).toMatchObject({ w4Form: "CURRENT", allowances: 0 });
    expect(taxSetupOf({ ...saved, w4Form: "PRE_2020", w4Allowances: 2 })).toMatchObject({ w4Form: "PRE_2020", allowances: 2 });
  });
});

describe("the tax year follows the pay date", () => {
  test("Single, 1 allowance, $1,000 every two weeks: $56.00 paid Dec 31, 2026, $53.38 paid Jan 8, 2027", () => {
    // 2026: $26,000 − $4,300 = $21,700; row $19,900: $1,240 + 12% × $1,800 = $1,456 ÷ 26 = $56.00.
    // 2027: row $20,800: $1,280 + 12% × $900 = $1,388 ÷ 26 = $53.38.
    expect(federalWithholding(100_000n, oldW4(1), 26, ratesFor("2026-12-31")!)).toBe(5_600n);
    expect(federalWithholding(100_000n, oldW4(1), 26, ratesFor("2027-01-08")!)).toBe(5_338n);
  });
});

describe("Mississippi 2027: 3.75% over $10,000 (4% in 2026)", () => {
  const check = (rates: typeof r27): PaycheckInput => ({
    hourlyRate: 1_250n,
    regularHours: 8_000, // 80 hours × $12.50 = $1,000
    overtimeHours: 0,
    cardTips: 0n,
    cashTips: 0n,
    cardTipPayout: "PAYCHECK",
    tax: w4(),
    frequency: "BIWEEKLY",
    workState: "MS",
    yearToDateWages: 0n,
    stateUnemployment: { rateBps: 0, wageBase: rates.futa.wageBase },
  });

  test("brackets", () => {
    expect(r27.states.MS.incomeTax).toMatchObject({ kind: "brackets", single: [{ over: 1_000_000n, rateBps: 375 }] });
    expect(r26.states.MS.incomeTax).toMatchObject({ kind: "brackets", single: [{ over: 1_000_000n, rateBps: 400 }] });
  });

  test("Single, $1,000 every two weeks: $11 in 2027, $12 in 2026 (whole dollars, as the flowchart rounds)", () => {
    // $26,000 − $2,300 standard deduction − $6,000 exemption = $17,700; taxed over $10,000: $7,700.
    // 2027: 3.75% = $288.75 ÷ 26 = $11.11 → $11. 2026: 4% = $308 ÷ 26 = $11.85 → $12.
    expect(calculatePaycheck(check(r27), r27).stateIncomeTax).toBe(1_100n);
    expect(calculatePaycheck(check(r26), r26).stateIncomeTax).toBe(1_200n);
  });
});

describe("employee form: which W-4", () => {
  const form = (over: Partial<EmployeeFormText> = {}): EmployeeFormText => ({
    firstName: "Avery",
    lastName: "Stone",
    locationId: "shop-1",
    jobTitle: "Scooper",
    hourlyRate: "7.25",
    hiredOn: "2026-05-01",
    email: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    homeState: "",
    postalCode: "",
    filingStatus: "SINGLE",
    w4Form: "",
    w4Allowances: "",
    w4Step2: false,
    w4Step3Credits: "",
    w4Step4aOther: "",
    w4Step4bDeduction: "",
    w4Step4cExtra: "",
    ilLine1: "",
    ilLine2: "",
    stateExtra: "",
    ...over,
  });
  const opts = { isNew: true, rules: { state: "MS" as const, rates: r26 }, today: "2026-12-19", shopIds: ["shop-1"] };
  const read = (over: Partial<EmployeeFormText>) => readEmployee(form(over), opts);

  test("blank means a 2020 or later W-4", () => {
    const r = read({});
    expect("values" in r && r.values.w4Form).toBe("CURRENT");
  });

  test("a 2019 or earlier W-4 with allowances and extra withholding", () => {
    const r = read({ w4Form: "PRE_2020", w4Allowances: "2", filingStatus: "MARRIED_JOINT", w4Step4cExtra: "15" });
    expect("values" in r && r.values).toMatchObject({ w4Form: "PRE_2020", w4Allowances: 2, w4Step4cExtra: 1_500n });
  });

  test("refuses what a 2019 or earlier W-4 doesn't have", () => {
    expect(read({ w4Form: "PRE_2020", filingStatus: "HEAD_OF_HOUSEHOLD" })).toMatchObject({ error: expect.stringContaining("Head of household") });
    expect(read({ w4Form: "PRE_2020", w4Step2: true })).toMatchObject({ error: expect.stringContaining("Steps 2, 3, 4(a) and 4(b)") });
    expect(read({ w4Form: "PRE_2020", w4Step3Credits: "2000" })).toMatchObject({ error: expect.stringContaining("Steps 2, 3") });
  });

  test("refuses allowances on a 2020 or later W-4, and bad numbers", () => {
    expect(read({ w4Allowances: "2" })).toMatchObject({ error: expect.stringContaining("only on 2019 or earlier") });
    expect(read({ w4Form: "PRE_2020", w4Allowances: "two" })).toMatchObject({ error: expect.stringContaining("whole number") });
    expect(read({ w4Form: "1999" })).toMatchObject({ error: expect.stringContaining("Choose which W-4") });
  });
});
