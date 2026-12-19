import { describe, expect, it } from "vitest";
import { addAmounts, payStubPdf, stubNotes, stubRows, zeroAmounts, type PayStubData, type StubAmounts } from "@/modules/payroll/pay-stub";

const check: StubAmounts = {
  regularHours: 8000,
  overtimeHours: 500,
  regularPay: 122000n,
  overtimePay: 11438n,
  cardTips: 9350n,
  cashTips: 2975n,
  grossPay: 145763n,
  federalIncomeTax: 9300n,
  socialSecurity: 9037n,
  medicare: 2114n,
  stateIncomeTax: 4000n,
  netPay: 127337n,
};

describe("year-to-date amounts", () => {
  it("adds paychecks field by field", () => {
    const two = addAmounts(check, check);
    expect(two.grossPay).toBe(291526n);
    expect(two.overtimeHours).toBe(1000);
    expect(addAmounts()).toEqual(zeroAmounts());
  });
});

describe("stubRows", () => {
  it("lists earnings and taxes with hours, rates and year to date", () => {
    const { earnings, taxes } = stubRows(1525n, check, addAmounts(check, check), "Mississippi");
    expect(earnings.map((r) => [r.label, r.hours, r.rate])).toEqual([
      ["Regular pay", "80", "$15.25"],
      ["Overtime (×1.5)", "5", "$22.875"],
      ["Card tips", "", ""],
      ["Cash tips (reported)", "", ""],
    ]);
    expect(earnings[0].ytd).toBe(244000n);
    expect(taxes.map((r) => r.label)).toEqual(["Federal income tax", "Social Security", "Medicare", "Mississippi income tax"]);
  });

  it("leaves out rows with nothing this period or this year", () => {
    const plain = { ...check, overtimeHours: 0, overtimePay: 0n, cashTips: 0n, stateIncomeTax: 0n };
    const { earnings, taxes } = stubRows(725n, plain, plain, "Texas");
    expect(earnings.map((r) => r.label)).toEqual(["Regular pay", "Card tips"]);
    expect(taxes.map((r) => r.label)).not.toContain("Texas income tax");
    // Overtime earlier in the year still shows, with $0.00 this period.
    const withOvertimeEarlier = stubRows(725n, plain, check, "Texas");
    expect(withOvertimeEarlier.earnings.find((r) => r.label.startsWith("Overtime"))?.current).toBe(0n);
  });

  it("shows a whole-cent overtime rate without extra digits", () => {
    expect(stubRows(1000n, check, check, "MS").earnings[1].rate).toBe("$15.00");
  });
});

describe("stubNotes", () => {
  it("explains tips paid from cash, cash tips, estimates and previews", () => {
    const notes = stubNotes({ cardTipsFromCash: 9350n, cashTips: 100n, stateTaxIsEstimate: true, status: "DRAFT" });
    expect(notes).toHaveLength(4);
    expect(notes[0]).toContain("$93.50");
    expect(stubNotes({ cardTipsFromCash: 0n, cashTips: 0n, stateTaxIsEstimate: false, status: "APPROVED" })).toEqual([]);
  });
});

describe("payStubPdf", () => {
  const stub: PayStubData = {
    status: "APPROVED",
    company: "Demo Creamery LLC",
    employerAddress: "1 Main St\nJackson, MS 39201",
    federalEin: "12-3456789",
    shop: "Downtown",
    employee: { name: "Avery Stone", jobTitle: "Manager", addressLines: ["5 Oak Ave", "Jackson, MS 39202"] },
    periodStart: "2026-11-01",
    periodEnd: "2026-11-14",
    payDate: "2026-11-20",
    hourlyRate: 1525n,
    stateName: "Mississippi",
    stateTaxIsEstimate: true,
    current: check,
    ytd: addAmounts(check, check),
    cardTipsFromCash: 0n,
    employer: { socialSecurity: 9037n, medicare: 2114n, futa: 875n, stateUnemployment: 0n },
  };

  it("writes one page per stub with the amounts in it", () => {
    const text = Buffer.from(payStubPdf([stub, { ...stub, employee: { ...stub.employee, name: "Jordan Hale" } }])).toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Count 2");
    expect(text).toContain("(EARNINGS STATEMENT)");
    expect(text).toContain("($1,273.37)");
    expect(text).toContain("(Avery Stone)");
    expect(text).toContain("(Jordan Hale)");
    expect(text).toContain("(EIN 12-3456789)");
    expect(text).not.toContain("PREVIEW");
  });

  it("marks a draft as a preview", () => {
    const text = Buffer.from(payStubPdf([{ ...stub, status: "DRAFT" }])).toString("latin1");
    expect(text).toContain("PREVIEW");
  });

  it("says so when there are no stubs", () => {
    expect(Buffer.from(payStubPdf([])).toString("latin1")).toContain("No pay stubs");
  });
});
