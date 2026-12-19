import { describe, expect, it } from "vitest";
import type { TaxSetup } from "@/modules/payroll/paycheck";
import {
  employedDuring,
  hoursText,
  isEmptyLine,
  nextPeriodStart,
  parseHours,
  paycheckFor,
  periodEndFor,
  rateForPeriod,
  readLine,
  readPeriod,
  runTotals,
  shareByHours,
  splitWarnings,
  splitWeeklyHours,
  weeksIn,
  whyNotApprovable,
} from "@/modules/payroll/pay-runs";
import { payrollRates } from "@/modules/payroll/tax-rates";

const rates = payrollRates[2026];
const single: TaxSetup = {
  filingStatus: "SINGLE",
  step2Checkbox: false,
  step3Credits: 0n,
  step4aOtherIncome: 0n,
  step4bDeductions: 0n,
  step4cExtra: 0n,
  ilLine1: 0,
  ilLine2: 0,
  stateExtra: 0n,
};

describe("pay periods", () => {
  it("ends weekly and every-two-weeks periods 7 and 14 days on", () => {
    expect(periodEndFor("BIWEEKLY", "2026-11-29")).toEqual({ end: "2026-12-12" });
    expect(periodEndFor("WEEKLY", "2026-12-27")).toEqual({ end: "2027-01-02" });
    expect(nextPeriodStart("2026-12-12")).toBe("2026-12-13");
  });

  it("ends twice-a-month and monthly periods on the 15th or the month's end", () => {
    expect(periodEndFor("SEMIMONTHLY", "2026-02-16")).toEqual({ end: "2026-02-28" });
    expect(periodEndFor("SEMIMONTHLY", "2026-02-01")).toEqual({ end: "2026-02-15" });
    expect(periodEndFor("MONTHLY", "2028-02-01")).toEqual({ end: "2028-02-29" });
    expect("error" in periodEndFor("SEMIMONTHLY", "2026-02-10")).toBe(true);
    expect("error" in periodEndFor("MONTHLY", "2026-02-02")).toBe(true);
  });

  it("checks the pay date and overlaps with other runs", () => {
    const others = [{ start: "2026-11-15", end: "2026-11-28" }];
    expect(readPeriod({ start: "2026-11-29", payDate: "2026-12-18" }, "BIWEEKLY", others)).toEqual({
      period: { start: "2026-11-29", end: "2026-12-12", payDate: "2026-12-18" },
    });
    expect(readPeriod({ start: "2026-11-22", payDate: "2026-12-11" }, "BIWEEKLY", others)).toEqual({
      error: "This period overlaps the pay run for 2026-11-15 to 2026-11-28.",
    });
    expect("error" in readPeriod({ start: "2026-11-29", payDate: "2026-12-11" }, "BIWEEKLY", [])).toBe(true);
    expect("error" in readPeriod({ start: "2026-11-29", payDate: "2027-01-20" }, "BIWEEKLY", [])).toBe(true);
  });

  it("asks for hours per week only when weeks line up with the period", () => {
    expect([weeksIn("WEEKLY"), weeksIn("BIWEEKLY"), weeksIn("SEMIMONTHLY"), weeksIn("MONTHLY")]).toEqual([1, 2, 0, 0]);
  });
});

describe("hours", () => {
  it("reads decimals and hours:minutes", () => {
    expect(parseHours("38.5")).toBe(3850);
    expect(parseHours("38:30")).toBe(3850);
    expect(parseHours("7:20")).toBe(733);
    expect(parseHours("")).toBe(0);
    expect(parseHours("abc")).toBeNull();
    expect(parseHours("-3")).toBeNull();
    expect(hoursText(3850)).toBe("38.5");
    expect(hoursText(3825)).toBe("38.25");
    expect(hoursText(4000)).toBe("40");
  });

  it("counts overtime per week, not over the two weeks", () => {
    // 45 + 30 = 75 hours: 5 hours of overtime in week 1, although 75 is under 80.
    expect(splitWeeklyHours([4500, 3000])).toEqual({ regular: 7000, overtime: 500 });
    expect(splitWeeklyHours([4000, 4000])).toEqual({ regular: 8000, overtime: 0 });
  });

  it("reads a line, refusing nonsense", () => {
    const text = { weekHours: ["44", "38.5"], regularHours: "", overtimeHours: "", cardTips: "$42.10", cashTips: "15" };
    expect(readLine(text, 2, "Avery")).toEqual({
      inputs: { weekHours: [4400, 3850], regularHours: 7850, overtimeHours: 400, cardTips: 4210n, cashTips: 1500n },
    });
    expect(readLine({ ...text, weekHours: ["101", ""] }, 2, "Avery")).toEqual({ error: "Avery: 101 hours in week 1 is too many. Check it." });
    expect("error" in readLine({ ...text, cardTips: "4.333" }, 2, "Avery")).toBe(true);
    const semi = readLine({ ...text, regularHours: "86.67", overtimeHours: "2" }, 0, "Avery");
    expect("inputs" in semi && [semi.inputs.regularHours, semi.inputs.overtimeHours, semi.inputs.weekHours]).toEqual([8667, 200, []]);
  });
});

describe("who and which rate", () => {
  it("includes anyone who worked at least one day of the period", () => {
    expect(employedDuring({ hiredOn: "2026-12-12", terminatedOn: null }, "2026-11-29", "2026-12-12")).toBe(true);
    expect(employedDuring({ hiredOn: "2026-12-13", terminatedOn: null }, "2026-11-29", "2026-12-12")).toBe(false);
    expect(employedDuring({ hiredOn: "2026-01-01", terminatedOn: "2026-11-29" }, "2026-11-29", "2026-12-12")).toBe(true);
    expect(employedDuring({ hiredOn: "2026-01-01", terminatedOn: "2026-11-28" }, "2026-11-29", "2026-12-12")).toBe(false);
  });

  it("uses the rate on the last day worked and points out a change during the period", () => {
    const history = [
      { kind: "HIRE" as const, effectiveOn: "2026-03-01", newRate: 725n },
      { kind: "PROMOTION" as const, effectiveOn: "2026-12-05", newRate: 925n },
    ];
    expect(rateForPeriod(history, { terminatedOn: null }, "2026-11-29", "2026-12-12")).toEqual({ rate: 925n, changedOn: "2026-12-05" });
    expect(rateForPeriod(history, { terminatedOn: null }, "2026-11-15", "2026-11-28")).toEqual({ rate: 725n, changedOn: null });
    const left = [...history, { kind: "TERMINATION" as const, effectiveOn: "2026-12-03", newRate: 725n }];
    expect(rateForPeriod(left.slice(0, 1).concat(left[2]), { terminatedOn: "2026-12-03" }, "2026-11-29", "2026-12-12")).toEqual({
      rate: 725n,
      changedOn: null,
    });
  });
});

describe("shareByHours", () => {
  it("shares to the cent and always adds up", () => {
    expect(shareByHours(10000n, [3000, 3000, 4000])).toEqual([3000n, 3000n, 4000n]);
    const odd = shareByHours(10000n, [1, 1, 1]);
    expect(odd).toEqual([3334n, 3333n, 3333n]);
    expect(odd.reduce((a, b) => a + b, 0n)).toBe(10000n);
    expect(shareByHours(5000n, [0, 0])).toEqual([0n, 0n]);
    expect(shareByHours(0n, [10, 20])).toEqual([0n, 0n]);
  });
});

describe("paycheckFor and totals", () => {
  const run = { frequency: "BIWEEKLY" as const, workState: "MS" as const, cardTipPayout: "PAYCHECK" as const, rates };

  it("pays overtime at time and a half", () => {
    const inputs = { weekHours: [4400, 4000], regularHours: 8000, overtimeHours: 400, cardTips: 0n, cashTips: 0n };
    const check = paycheckFor({ hourlyRate: 1525n, inputs, tax: single, yearToDateWages: 0n }, run);
    expect(check.regularPay).toBe(122000n); // 80 × $15.25
    expect(check.overtimePay).toBe(9150n); // 4 × $22.875
    expect(check.grossPay).toBe(131150n);
  });

  it("adds up a run, leaving empty lines out of the head count", () => {
    const zero = { federalIncomeTax: 0n, socialSecurity: 0n, medicare: 0n, stateIncomeTax: 0n, cardTipsFromCash: 0n, employerFuta: 0n, employerStateUnemployment: 0n };
    const lines = [
      { ...zero, regularHours: 6000, overtimeHours: 0, cardTips: 2000n, cashTips: 500n, grossPay: 46000n, socialSecurity: 2852n, netPay: 43148n, employerSocialSecurity: 2852n, employerMedicare: 667n },
      { ...zero, regularHours: 0, overtimeHours: 0, cardTips: 0n, cashTips: 0n, grossPay: 0n, netPay: 0n, employerSocialSecurity: 0n, employerMedicare: 0n },
    ];
    const t = runTotals(lines);
    expect(t).toMatchObject({ people: 1, hours: 6000, grossPay: 46000n, tips: 2500n, withheld: 2852n, employerTaxes: 3519n, totalCost: 49519n });
    expect(isEmptyLine(lines[1])).toBe(true);
    expect(whyNotApprovable({ status: "DRAFT" }, [lines[1]])).toBe("Nobody has hours or tips yet.");
    expect(whyNotApprovable({ status: "APPROVED" }, lines)).toBe("Only a draft pay run can be approved.");
    expect(whyNotApprovable({ status: "DRAFT" }, lines)).toBeNull();
  });

  it("shows a warning every paycheck has once, for the whole run", () => {
    const r = splitWarnings([{ warnings: ["estimate", "low pay"] }, { warnings: ["estimate"] }]);
    expect(r).toEqual({ runWide: ["estimate"], perLine: [["low pay"], []] });
  });
});
