import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";
import { applyBps } from "@/modules/payroll/paycheck";
import {
  afterQuarterDue,
  federalDepositDue,
  isBusinessDay,
  legalHolidays,
  quarterRange,
  yearEndDue,
} from "@/modules/payroll/tax-dates";
import {
  dollars,
  employeesOnThe12th,
  federalDeposits,
  form940,
  form941,
  stateQuarters,
  taxChecks,
  w2s,
  w3,
  type TaxCheck,
} from "@/modules/payroll/tax-export";
import { depositsCsv, w2Csv, type TaxPerson } from "@/modules/payroll/tax-files";
import { payrollRates } from "@/modules/payroll/tax-rates";

const rates = payrollRates[2026];

/** A check with taxes worked out the simple way (no income tax unless given). */
function check(over: Partial<TaxCheck> & { employeeId: string; payDate: string; wages: bigint; tips?: bigint }): TaxCheck {
  const { wages, tips = 0n, ...rest } = over;
  const gross = wages + tips;
  return {
    payRunId: `run-${over.payDate}`,
    periodStart: over.payDate,
    periodEnd: over.payDate,
    workState: "MS",
    regularPay: wages,
    overtimePay: 0n,
    cardTips: tips,
    cashTips: 0n,
    grossPay: gross,
    federalIncomeTax: 0n,
    socialSecurity: applyBps(gross, 620),
    medicare: applyBps(gross, 145),
    stateIncomeTax: 0n,
    employerSocialSecurity: applyBps(gross, 620),
    employerMedicare: applyBps(gross, 145),
    employerFuta: 0n,
    employerStateUnemployment: 0n,
    uncollectedSocialSecurity: 0n,
    uncollectedMedicare: 0n,
    ...rest,
  };
}

describe("tax due dates", () => {
  it("knows the legal holidays, moved off weekends", () => {
    const h = legalHolidays(2026);
    expect(h.has("2026-11-26")).toBe(true); // Thanksgiving
    expect(h.has("2026-07-03")).toBe(true); // July 4 is a Saturday
    expect(h.has("2026-12-25")).toBe(true);
    expect(h.has("2026-04-16")).toBe(true); // DC Emancipation Day
    expect(legalHolidays(2021).has("2021-12-31")).toBe(true); // New Year's 2022 was a Saturday
    expect(isBusinessDay("2026-12-26")).toBe(false); // Saturday
  });

  it("monthly deposits are due the 15th of the next month, moved to a business day", () => {
    expect(federalDepositDue("2026-12-18", "MONTHLY")).toBe("2027-01-15");
    expect(federalDepositDue("2026-07-31", "MONTHLY")).toBe("2026-08-17"); // Aug 15 is a Saturday
  });

  it("semiweekly deposits: Wed–Fri paydays the next Wednesday, Sat–Tue the next Friday, plus a day for holidays", () => {
    expect(federalDepositDue("2026-12-18", "SEMIWEEKLY")).toBe("2026-12-23"); // Friday → Wednesday
    expect(federalDepositDue("2026-12-15", "SEMIWEEKLY")).toBe("2026-12-18"); // Tuesday → Friday
    expect(federalDepositDue("2026-12-22", "SEMIWEEKLY")).toBe("2026-12-28"); // Christmas on the Friday
    expect(federalDepositDue("2026-12-19", "SEMIWEEKLY")).toBe("2026-12-28"); // Saturday
  });

  it("$100,000 from one payday is due the next business day", () => {
    expect(federalDepositDue("2026-12-18", "MONTHLY", 10_000_000n)).toBe("2026-12-21");
  });

  it("941 is due the end of the month after the quarter; 940 and W-2s January 31", () => {
    expect(afterQuarterDue(2026, 1)).toBe("2026-04-30");
    expect(afterQuarterDue(2026, 4)).toBe("2027-02-01"); // Jan 31, 2027 is a Sunday
    expect(yearEndDue(2026)).toBe("2027-02-01");
    expect(quarterRange(2026, 4)).toEqual({ start: "2026-10-01", end: "2026-12-31" });
  });
});

describe("taxable wages", () => {
  it("counts wages before tips toward the Social Security limit", () => {
    const base = rates.socialSecurity.wageBase;
    const [first, second] = taxChecks(
      [
        check({ employeeId: "a", payDate: "2026-06-01", wages: base - 100_00n }),
        check({ employeeId: "a", payDate: "2026-06-15", wages: 60_00n, tips: 80_00n }),
      ],
      rates,
      null,
    );
    expect(first.socialSecurityWages).toBe(base - 100_00n);
    expect(second.yearToDate).toBe(base - 100_00n);
    expect(second.socialSecurityWages).toBe(60_00n);
    expect(second.socialSecurityTips).toBe(40_00n); // only $100 was left under the limit
    expect(second.futaWages).toBe(0n);
  });

  it("works the year to date out from the checks, in pay-date order", () => {
    const taxed = taxChecks(
      [
        check({ employeeId: "a", payDate: "2026-03-01", wages: 4_000_00n }),
        check({ employeeId: "a", payDate: "2026-01-01", wages: 5_000_00n }),
      ],
      rates,
      14_000_00n,
    );
    expect(taxed.map((c) => c.payDate)).toEqual(["2026-01-01", "2026-03-01"]);
    expect(taxed[1].futaWages).toBe(2_000_00n);
    expect(taxed[1].stateUnemploymentWages).toBe(4_000_00n);
  });

  it("Additional Medicare applies only to wages over $200,000", () => {
    const [, c] = taxChecks(
      [
        check({ employeeId: "a", payDate: "2026-01-01", wages: 199_000_00n }),
        check({ employeeId: "a", payDate: "2026-02-01", wages: 3_000_00n }),
      ],
      rates,
      null,
    );
    expect(c.additionalMedicareWages).toBe(2_000_00n);
  });
});

describe("Form 941", () => {
  it("adds up the quarter and adjusts for fractions of cents", () => {
    const taxed = taxChecks(
      [
        check({ employeeId: "a", payDate: "2026-10-09", wages: 100_05n, federalIncomeTax: 5_00n }),
        check({ employeeId: "b", payDate: "2026-10-09", wages: 100_05n }),
      ],
      rates,
      null,
    );
    const f = form941(taxed, 2026, 4, 2, rates);
    const line = (n: string) => f.lines.find((l) => l.line === n)!.amount;
    expect(line("1")).toBe(2);
    expect(line("2")).toBe(200_10n);
    expect(line("5a col. 2")).toBe(24_81n); // 12.4% of $200.10, rounded
    expect(line("7")).toBe(-1n); // each check rounded down: $24.80 was really withheld and matched
    expect(line("10")).toBe(5_00n + 24_80n + 5_80n);
    expect(f.months[0].amount + f.months[1].amount + f.months[2].amount).toBe(f.totalTax);
    expect(f.due).toBe("2027-02-01");
  });

  it("takes uncollected Social Security and Medicare off on line 9", () => {
    const c = check({ employeeId: "a", payDate: "2026-11-20", wages: 10_00n, tips: 300_00n });
    const short = { ...c, socialSecurity: 10_00n, medicare: 0n, uncollectedSocialSecurity: c.socialSecurity - 10_00n, uncollectedMedicare: c.medicare };
    const f = form941(taxChecks([short], rates, null), 2026, 4, 1, rates);
    const line = (n: string) => f.lines.find((l) => l.line === n)!.amount as bigint;
    expect(line("9")).toBe(-(short.uncollectedSocialSecurity + short.uncollectedMedicare));
    expect(line("10")).toBe(10_00n + short.employerSocialSecurity + short.employerMedicare);
    expect(f.totalTax).toBe(f.months.reduce((s, m) => s + m.amount, 0n));
  });

  it("counts people paid for the period including the 12th of the last month", () => {
    const checks = [
      { ...check({ employeeId: "a", payDate: "2026-12-18", wages: 1n }), periodStart: "2026-11-29", periodEnd: "2026-12-12" },
      { ...check({ employeeId: "b", payDate: "2026-12-18", wages: 1n }), periodStart: "2026-11-29", periodEnd: "2026-12-12" },
      { ...check({ employeeId: "c", payDate: "2026-12-31", wages: 1n }), periodStart: "2026-12-13", periodEnd: "2026-12-26" },
    ];
    expect(employeesOnThe12th(checks, 2026, 4)).toBe(2);
  });
});

describe("deposits", () => {
  it("groups paydays by due date", () => {
    const taxed = taxChecks(
      [
        check({ employeeId: "a", payDate: "2026-12-04", wages: 1_000_00n, federalIncomeTax: 50_00n }),
        check({ employeeId: "a", payDate: "2026-12-18", wages: 1_000_00n, federalIncomeTax: 50_00n }),
      ],
      rates,
      null,
    );
    const monthly = federalDeposits(taxed, "MONTHLY");
    expect(monthly).toHaveLength(1);
    expect(monthly[0].due).toBe("2027-01-15");
    expect(monthly[0].total).toBe(2n * (50_00n + 124_00n + 29_00n));
    const semi = federalDeposits(taxed, "SEMIWEEKLY");
    expect(semi.map((d) => d.due)).toEqual(["2026-12-09", "2026-12-23"]);
  });
});

describe("Form 940", () => {
  it("taxes the first $7,000 per person and splits it by quarter", () => {
    const taxed = taxChecks(
      [
        check({ employeeId: "a", payDate: "2026-02-01", wages: 5_000_00n }),
        check({ employeeId: "a", payDate: "2026-05-01", wages: 5_000_00n }),
        check({ employeeId: "b", payDate: "2026-11-01", wages: 3_000_00n }),
      ],
      rates,
      null,
    );
    const f = form940(taxed, 2026, rates);
    const line = (n: string) => f.lines.find((l) => l.line === n)!.amount;
    expect(line("3")).toBe(13_000_00n);
    expect(line("5")).toBe(3_000_00n);
    expect(line("7")).toBe(10_000_00n);
    expect(f.totalTax).toBe(60_00n);
    expect(f.quarters.map((q) => q.amount)).toEqual([30_00n, 12_00n, 0n, 18_00n]);
    expect(f.quarters.every((q) => q.depositDue === null)).toBe(true); // never over $500
  });

  it("asks for a deposit once more than $500 is owed", () => {
    const many = Array.from({ length: 12 }, (_, i) => check({ employeeId: `p${i}`, payDate: "2026-03-01", wages: 7_000_00n }));
    const f = form940(taxChecks(many, rates, null), 2026, rates);
    expect(f.quarters[0]).toEqual({ quarter: 1, amount: 504_00n, depositDue: "2026-04-30" });
  });
});

describe("state and W-2", () => {
  const taxed = taxChecks(
    [
      check({ employeeId: "a", payDate: "2026-10-09", wages: 900_00n, tips: 100_00n, stateIncomeTax: 20_00n, employerStateUnemployment: 10_00n }),
      check({ employeeId: "a", payDate: "2026-11-06", wages: 900_00n, stateIncomeTax: 18_00n, uncollectedMedicare: 1_00n }),
      check({ employeeId: "b", payDate: "2026-11-06", wages: 500_00n, stateIncomeTax: 5_00n }),
    ],
    rates,
    1_500_00n,
  );

  it("adds up state withholding and unemployment wages", () => {
    const [ms] = stateQuarters(taxed, 2026, 4);
    expect(ms.state).toBe("MS");
    expect(ms.withheld).toBe(43_00n);
    expect(ms.months.map((m) => m.amount)).toEqual([20_00n, 23_00n, 0n]);
    expect(ms.taxableUnemploymentWages).toBe(1_500_00n + 500_00n); // a is capped at the $1,500 base
  });

  it("fills the W-2 boxes and the W-3 totals", () => {
    const forms = w2s(taxed);
    const a = forms.find((f) => f.employeeId === "a")!;
    expect(a.box1).toBe(1_900_00n);
    expect(a.box3).toBe(1_800_00n);
    expect(a.box7).toBe(100_00n);
    expect(a.box5).toBe(1_900_00n);
    expect(a.box12B).toBe(1_00n);
    expect(a.states).toEqual([{ state: "MS", wages: 1_900_00n, tax: 38_00n }]);
    const t = w3(forms);
    expect(t.count).toBe(2);
    expect(t.box1).toBe(2_400_00n);
    expect(t.stateTax).toBe(43_00n);
  });

  it("writes the W-2 file with the W-3 totals and says which SSNs are missing", () => {
    const people = new Map<string, TaxPerson>([
      ["a", { id: "a", firstName: "Ann", lastName: "Lee", shop: "S1", addressLine1: "1 Main", addressLine2: "", city: "Jackson", homeState: "MS", postalCode: "39201" }],
    ]);
    const csv = w2Csv(2026, w2s(taxed), people, { name: "Demo LLC", ein: null, address: null, stateIds: { withholding: null, unemployment: null } });
    expect(csv).toContain('"Lee, Ann",Missing,"1 Main, Jackson MS 39201",1900.00');
    expect(csv).toContain("W-3 totals (2 forms)");
    expect(csv).toContain("2 of 2 employees have no Social Security number in Augustan");
    expect(csv).toContain("Not set: add it in Payroll settings");
  });

  it("puts each saved SSN in full in the W-2 file, and warns to keep it private", () => {
    const people = new Map<string, TaxPerson>([
      ["a", { id: "a", firstName: "Ann", lastName: "Lee", shop: "S1", addressLine1: "", addressLine2: "", city: "", homeState: "", postalCode: "" }],
    ]);
    const forms = w2s(taxed);
    const all = new Map(forms.map((f, i) => [f.employeeId, `12345678${i}`]));
    const csv = w2Csv(2026, forms, people, { name: "Demo LLC", ein: null, address: null, stateIds: { withholding: null, unemployment: null } }, all);
    expect(csv).toContain('"Lee, Ann",123-45-6780,');
    expect(csv).toContain("This file holds Social Security numbers");
    expect(csv).not.toContain("Missing");
  });
});

describe("CSV", () => {
  it("quotes and defuses formulas but keeps negative numbers", () => {
    expect(toCsv([["a,b", 'say "hi"', "=SUM(A1)", "-12.50", "-x", 5n]])).toBe('"a,b","say ""hi""",\'=SUM(A1),-12.50,\'-x,5\r\n');
  });

  it("shows money as plain dollars", () => {
    expect(dollars(123_456n)).toBe("1234.56");
    expect(dollars(-3n)).toBe("-0.03");
  });

  it("lists deposits with their paydays", () => {
    const taxed = taxChecks([check({ employeeId: "a", payDate: "2026-12-18", wages: 100_00n })], rates, null);
    const csv = depositsCsv(2026, 4, federalDeposits(taxed, "MONTHLY"), { name: "X", ein: "12-3456789", address: null, stateIds: { withholding: null, unemployment: null } });
    expect(csv).toContain("2027-01-15,2026-12-18,0.00,12.40,2.90,15.30,");
  });
});
