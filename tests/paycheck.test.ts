import { describe, expect, test } from "vitest";
import {
  annualFromTable,
  applyBps,
  bracketTax,
  minimumWageFor,
  calculatePaycheck,
  federalWithholding,
  illinoisWithholding,
  payForHours,
  type PaycheckInput,
  type TaxSetup,
} from "@/modules/payroll/paycheck";
import { payrollRates, ratesFor } from "@/modules/payroll/tax-rates";

const rates = payrollRates[2026];
const single: TaxSetup = {
  filingStatus: "SINGLE",
  step2Checkbox: false,
  step3Credits: 0n,
  step4aOtherIncome: 0n,
  step4bDeductions: 0n,
  step4cExtra: 0n,
  ilLine1: 1,
  ilLine2: 0,
  stateExtra: 0n,
};
const base: PaycheckInput = {
  hourlyRate: 1_500n,
  regularHours: 8_000, // 80 hours
  overtimeHours: 0,
  cardTips: 5_000n,
  cashTips: 2_000n,
  cardTipPayout: "PAYCHECK",
  tax: single,
  frequency: "BIWEEKLY",
  workState: "IL",
  yearToDateWages: 0n,
};

describe("2027 rates", () => {
  const r27 = payrollRates[2027];

  test("new limits and Illinois amounts", () => {
    expect(r27.socialSecurity.wageBase).toBe(19_230_000n);
    expect(r27.futa.wageBase).toBe(700_000n);
    expect(r27.illinois.line1Allowance).toBe(302_500n);
    expect(r27.illinois.unemploymentWageBase).toBe(1_459_200n);
    expect(r27.states.MI.minimumWage).toBe(1_500n);
    expect(r27.states.MS.minimumWage).toBe(725n);
    expect(r27.states.WA.minimumWage).toBe(1_773n);
    // Mississippi cut its rate for 2027 (tests/withholding-2027.test.ts); Illinois keeps its formula.
    expect(r27.states.MS.incomeTax).not.toEqual(rates.states.MS.incomeTax);
    expect(r27.states.IL.incomeTax).toEqual(rates.states.IL.incomeTax);
  });

  test("federal withholding uses the 2027 table: single, $1,000 every two weeks", () => {
    // $26,000 a year − $8,600 (line 1g) = $17,400; 10% over $8,000 = $940 a year ÷ 26 = $36.15.
    expect(federalWithholding(100_000n, single, 26, r27)).toBe(3_615n);
    // 2026: 10% over $7,500 = $990 ÷ 26 = $38.077, cut to $38.07.
    expect(federalWithholding(100_000n, single, 26, rates)).toBe(3_807n);
  });

  test("Illinois uses the 2027 allowance", () => {
    // ($1,000 × 26 − $3,025) × 4.95% ÷ 26 = $43.74.
    expect(illinoisWithholding(100_000n, single, 26, r27)).toBe(4_374n);
  });
});

describe("tax rates file", () => {
  test("2026 and 2027 are there; a year not in the file is refused", () => {
    expect(ratesFor("2026-12-11")?.year).toBe(2026);
    expect(ratesFor("2027-01-08")?.year).toBe(2027);
    expect(ratesFor("2031-01-09")).toBeNull();
  });

  test("each IRS table row's base is the row before plus its percentage (catches typing mistakes)", () => {
    for (const set of Object.values(payrollRates).flatMap((y) => [y.federal.standard, y.federal.step2Checkbox])) {
      for (const rows of Object.values(set)) {
        for (let i = 1; i < rows.length - 1; i++) {
          const expected = rows[i].base + applyBps(rows[i + 1].from - rows[i].from, rows[i].rateBps);
          // The IRS prints rounded bracket edges (e.g. $108,938 for $108,937.50): allow 50 cents.
          const gap = expected - rows[i + 1].base;
          expect(gap < 0n ? -gap : gap).toBeLessThanOrEqual(50n);
        }
      }
    }
  });
});

describe("pieces", () => {
  test("hours and overtime", () => {
    expect(payForHours(1_500n, 8_000)).toBe(120_000n); // 80 h × $15
    expect(payForHours(1_700n, 250, 15)).toBe(6_375n); // 2.5 h × $17 × 1.5
  });

  test("annual table lookup: $24,420 single = $1,240 + 12% of $4,520", () => {
    expect(annualFromTable(rates.federal.standard.SINGLE, 2_442_000n)).toBe(178_240n);
    expect(annualFromTable(rates.federal.standard.SINGLE, 500_000n)).toBe(0n);
  });

  test("federal withholding follows Worksheet 1A", () => {
    // $1,270 biweekly → $33,020 a year − $8,600 = $24,420 → $1,782.40 ÷ 26 = $68.55
    expect(federalWithholding(127_000n, single, 26, rates)).toBe(6_855n);
    // Married, Step 2 box checked: no line 1g, checkbox table. $33,020: $1,240 + 12% × $4,520 = $1,782.40
    expect(federalWithholding(127_000n, { ...single, filingStatus: "MARRIED_JOINT", step2Checkbox: true }, 26, rates)).toBe(6_855n);
    // Married, standard: $33,020 − $12,900 = $20,120 → 10% × $820 = $82 ÷ 26 = $3.15
    expect(federalWithholding(127_000n, { ...single, filingStatus: "MARRIED_JOINT" }, 26, rates)).toBe(315n);
    // Step 3 credits of $2,000 a year take $76.92 off each check, not below zero; Step 4(c) adds on.
    expect(federalWithholding(127_000n, { ...single, step3Credits: 200_000n }, 26, rates)).toBe(0n);
    expect(federalWithholding(127_000n, { ...single, step4cExtra: 1_000n }, 26, rates)).toBe(7_855n);
  });

  test("Illinois withholding: 4.95% × (wages − allowances ÷ pay periods)", () => {
    // ($1,270 − $2,925 ÷ 26 = $112.50) × 4.95% = $57.30
    expect(illinoisWithholding(127_000n, single, 26, rates)).toBe(5_730n);
    // Illinois's own example: $300 weekly, 2 Line 1 and 1 Line 2 allowances: (300 − 6,850 ÷ 52) × 4.95% = $8.33
    expect(illinoisWithholding(30_000n, { ...single, ilLine1: 2, ilLine2: 1 }, 52, rates)).toBe(833n);
  });
});

describe("calculatePaycheck", () => {
  test("a biweekly check at minimum wage with tips", () => {
    const check = calculatePaycheck(base, rates);
    expect(check).toMatchObject({
      regularPay: 120_000n,
      grossPay: 127_000n,
      federalIncomeTax: 6_855n,
      socialSecurity: 7_874n, // 6.2%
      medicare: 1_842n, // 1.45%
      stateIncomeTax: 5_730n,
      stateTaxIsEstimate: false,
      totalWithheld: 22_301n,
      netPay: 102_699n, // $1,200 + $50 card tips − $223.01 (cash tips were already kept)
      cardTipsFromCash: 0n,
      warnings: [],
    });
    expect(check.employer).toEqual({ socialSecurity: 7_874n, medicare: 1_842n, futa: 762n, stateUnemployment: 4_255n, total: 14_733n });
  });

  test("yearly limits: Social Security, FUTA and Illinois unemployment stop; extra Medicare starts", () => {
    const late = calculatePaycheck({ ...base, yearToDateWages: 18_400_000n }, rates); // $184,000 so far
    expect(late.socialSecurity).toBe(3_100n); // only $500 left under $184,500
    expect(late.employer.futa).toBe(0n);
    expect(late.employer.stateUnemployment).toBe(0n);
    const high = calculatePaycheck({ ...base, hourlyRate: 15_000n, yearToDateWages: 19_900_000n }, rates);
    // $12,000 + $70 tips = $12,070; $199,000 + $12,070 is $11,070 over $200,000: 1.45% × 12,070 + 0.9% × 11,070
    expect(high.medicare).toBe(17_502n + 9_963n);
    const futa = calculatePaycheck({ ...base, yearToDateWages: 690_000n }, rates);
    expect(futa.employer.futa).toBe(60n); // 0.6% of the last $100 under $7,000
  });

  test("warnings: below minimum wage, and taxes larger than the check", () => {
    expect(calculatePaycheck({ ...base, hourlyRate: 1_400n }, rates).warnings[0]).toMatch(/below the Illinois minimum wage of \$15.00/);
    // The demo's Mississippi shops: the federal $7.25 applies, so $7.25 is fine and $7.00 is not.
    expect(calculatePaycheck({ ...base, workState: "MS", hourlyRate: 725n }, rates).warnings.some((w) => /minimum wage/.test(w))).toBe(false);
    expect(calculatePaycheck({ ...base, workState: "MS", hourlyRate: 700n }, rates).warnings[0]).toMatch(/below the Mississippi minimum wage of \$7.25/);
    const tipsOnly = calculatePaycheck({ ...base, regularHours: 100, cardTips: 0n, cashTips: 300_000n }, rates);
    // One hour ($15.00) of wages can't cover the taxes on $3,000 of cash tips.
    expect(tipsOnly.netPay).toBe(0n);
    expect(tipsOnly.totalWithheld).toBe(tipsOnly.regularPay);
    expect(tipsOnly.socialSecurity + tipsOnly.uncollectedSocialSecurity).toBe(18_693n); // 6.2% of $3,015.00
    expect(tipsOnly.federalIncomeTax).toBe(0n);
    expect(tipsOnly.incomeTaxNotWithheld).toBeGreaterThan(0n);
    expect(tipsOnly.employer.socialSecurity).toBe(18_693n); // the employer's match is never cut
    expect(tipsOnly.warnings.some((w) => /too small to withhold all the taxes/.test(w))).toBe(true);
  });

  test("withholding that fits is unchanged and leaves nothing uncollected", () => {
    const p = calculatePaycheck(base, rates);
    expect([p.uncollectedSocialSecurity, p.uncollectedMedicare, p.incomeTaxNotWithheld]).toEqual([0n, 0n, 0n]);
    expect(p.netPay).toBe(p.regularPay + p.overtimePay + p.cardTips - p.totalWithheld);
  });

  test("the employer's own unemployment rate is used when given", () => {
    expect(calculatePaycheck({ ...base, stateUnemployment: { rateBps: 100, wageBase: 1_425_000n } }, rates).employer.stateUnemployment).toBe(1_270n);
  });
});

describe("states", () => {
  test("all 50 states and DC, each with a minimum wage of at least the federal $7.25", () => {
    const codes = Object.keys(rates.states);
    expect(codes).toHaveLength(51);
    for (const code of codes) {
      const s = rates.states[code as keyof typeof rates.states];
      expect(minimumWageFor(code as keyof typeof rates.states, rates)).toBeGreaterThanOrEqual(725n);
      if (s.incomeTax.kind === "brackets") {
        for (const list of [s.incomeTax.single, s.incomeTax.married]) {
          list.forEach((b, i) => {
            expect(b.rateBps).toBeGreaterThanOrEqual(0);
            expect(b.rateBps).toBeLessThanOrEqual(1_500);
            if (i > 0) expect(b.over).toBeGreaterThan(list[i - 1].over);
          });
        }
      }
    }
    const noTax = codes.filter((c) => rates.states[c as keyof typeof rates.states].incomeTax.kind === "none").sort();
    expect(noTax).toEqual(["AK", "FL", "NH", "NV", "SD", "TN", "TX", "WA", "WY"]);
    expect(minimumWageFor("GA", rates)).toBe(725n); // state law $5.15: federal wins
    expect(minimumWageFor("CA", rates)).toBe(1_690n);
  });

  test("bracket tax: Alabama single on $10,000 = 2% × 500 + 4% × 2,500 + 5% × 7,000", () => {
    const al = rates.states.AL.incomeTax;
    if (al.kind !== "brackets") throw new Error("AL should have brackets");
    expect(bracketTax(al.single, 1_000_000n)).toBe(46_000n);
  });

  test("Mississippi (the demo): estimate from 4% over $10,000 after deduction and exemption", () => {
    const check = calculatePaycheck({ ...base, workState: "MS", hourlyRate: 1_500n, stateUnemployment: { rateBps: 100, wageBase: 1_400_000n } }, rates);
    // $33,020 a year − $2,300 − $6,000 = $24,720; 4% × $14,720 = $588.80 ÷ 26 = $22.64
    expect(check.stateIncomeTax).toBe(2_264n);
    expect(check.stateTaxIsEstimate).toBe(true);
    expect(check.warnings).toEqual([expect.stringMatching(/Mississippi income tax is an estimate/)]);
    const low = calculatePaycheck({ ...base, workState: "MS", hourlyRate: 725n, stateUnemployment: { rateBps: 100, wageBase: 1_400_000n } }, rates);
    expect(low.warnings.some((w) => /minimum wage/.test(w))).toBe(false);
  });

  test("Texas: no state income tax; asks for the unemployment rate until it is entered", () => {
    const check = calculatePaycheck({ ...base, workState: "TX" }, rates);
    expect(check.stateIncomeTax).toBe(0n);
    expect(check.employer.stateUnemployment).toBe(0n);
    expect(check.warnings).toEqual([expect.stringMatching(/Enter your Texas unemployment tax rate/)]);
  });
});

describe("card tip payout", () => {
  test("paid from the day's cash: still taxed, not paid again on the check", () => {
    const onCheck = calculatePaycheck(base, rates);
    const fromCash = calculatePaycheck({ ...base, cardTipPayout: "CASH_DEPOSIT" }, rates);
    expect(fromCash.grossPay).toBe(onCheck.grossPay);
    expect(fromCash.totalWithheld).toBe(onCheck.totalWithheld);
    expect(fromCash.netPay).toBe(onCheck.netPay - 5_000n);
    expect(fromCash.cardTipsFromCash).toBe(5_000n);
    expect(onCheck.cardTipsFromCash).toBe(0n);
  });
});
