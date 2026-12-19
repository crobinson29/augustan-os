import { describe, expect, it } from "vitest";
import { checkBalanced } from "@/modules/finance/journal";
import { calculatePaycheck, type TaxSetup } from "@/modules/payroll/paycheck";
import { accountsNeeded, payrollEntryLines, payrollMemo, type EntryLine, type PayrollAccountKey } from "@/modules/payroll/payroll-entry";
import { payrollRates } from "@/modules/payroll/tax-rates";

const rates = payrollRates[2026];
const single: TaxSetup = { filingStatus: "SINGLE", step2Checkbox: false, step3Credits: 0n, step4aOtherIncome: 0n, step4bDeductions: 0n, step4cExtra: 0n, ilLine1: 0, ilLine2: 0, stateExtra: 0n };
const ids: Record<PayrollAccountKey, string> = { wages: "a6000", managerWages: "a6010", payrollTaxes: "a6050", liabilities: "a2300", tips: "a2310", cash: "a1000" };
const all = (k: PayrollAccountKey) => ids[k];

/** A real paycheck from the calculator, turned into what the entry needs. */
function line(opts: { shop: string; title: string; rate: bigint; hours: number; card: bigint; cash: bigint; payout: "PAYCHECK" | "CASH_DEPOSIT" }): EntryLine {
  const p = calculatePaycheck(
    {
      hourlyRate: opts.rate,
      regularHours: Math.min(opts.hours, 8000),
      overtimeHours: Math.max(0, opts.hours - 8000),
      cardTips: opts.card,
      cashTips: opts.cash,
      cardTipPayout: opts.payout,
      tax: single,
      frequency: "BIWEEKLY",
      workState: "MS",
      yearToDateWages: 0n,
    },
    rates,
  );
  return {
    locationId: opts.shop,
    jobTitle: opts.title,
    regularPay: p.regularPay,
    overtimePay: p.overtimePay,
    cardTips: p.cardTips,
    cardTipsFromCash: p.cardTipsFromCash,
    netPay: p.netPay,
    federalIncomeTax: p.federalIncomeTax,
    socialSecurity: p.socialSecurity,
    medicare: p.medicare,
    stateIncomeTax: p.stateIncomeTax,
    employerSocialSecurity: p.employer.socialSecurity,
    employerMedicare: p.employer.medicare,
    employerFuta: p.employer.futa,
    employerStateUnemployment: p.employer.stateUnemployment,
  };
}

const total = (ls: ReturnType<typeof payrollEntryLines>, account: string, side: "debit" | "credit") =>
  ls.filter((l) => l.accountId === account).reduce((s, l) => s + l[side], 0n);

describe("payrollEntryLines", () => {
  const crew = line({ shop: "S1", title: "Crew", rate: 725n, hours: 3000, card: 4000n, cash: 1500n, payout: "PAYCHECK" });
  const manager = line({ shop: "S1", title: "Manager", rate: 1525n, hours: 8500, card: 9000n, cash: 3000n, payout: "PAYCHECK" });
  const other = line({ shop: "S2", title: "Shift lead", rate: 925n, hours: 6000, card: 5000n, cash: 0n, payout: "PAYCHECK" });

  it("balances and puts wages, tips and taxes where they belong", () => {
    const ls = payrollEntryLines([crew, manager, other], all);
    expect(checkBalanced(ls)).toBeNull();
    expect(total(ls, "a6000", "debit")).toBe(crew.regularPay + other.regularPay);
    expect(total(ls, "a6010", "debit")).toBe(manager.regularPay + manager.overtimePay);
    expect(total(ls, "a2310", "debit")).toBe(18000n);
    // Everything owed, in one place until the payroll service pays it.
    const owed = [crew, manager, other].reduce(
      (s, l) => s + l.netPay + l.federalIncomeTax + l.socialSecurity + l.medicare + l.stateIncomeTax + l.employerSocialSecurity + l.employerMedicare + l.employerFuta + l.employerStateUnemployment,
      0n,
    );
    expect(total(ls, "a2300", "credit")).toBe(owed);
    // Expenses and tips are per shop; liabilities aren't.
    expect(ls.filter((l) => l.accountId === "a6000").map((l) => l.locationId)).toEqual(["S1", "S2"]);
    expect(ls.filter((l) => l.accountId === "a2300").every((l) => l.locationId === null)).toBe(true);
    expect(ls.every((l) => l.debit > 0n || l.credit > 0n)).toBe(true);
  });

  it("pays card tips from the day's cash when chosen, and still balances", () => {
    const fromCash = line({ shop: "S1", title: "Crew", rate: 725n, hours: 3000, card: 4000n, cash: 1500n, payout: "CASH_DEPOSIT" });
    const ls = payrollEntryLines([fromCash], all);
    expect(checkBalanced(ls)).toBeNull();
    expect(total(ls, "a1000", "credit")).toBe(4000n);
    expect(total(ls, "a2310", "debit")).toBe(4000n);
  });

  it("balances when the check is too small to withhold every tax", () => {
    const tipsOnly = line({ shop: "S1", title: "Crew", rate: 725n, hours: 100, card: 0n, cash: 200000n, payout: "PAYCHECK" });
    expect(tipsOnly.netPay).toBe(0n);
    expect(checkBalanced(payrollEntryLines([tipsOnly], all))).toBeNull();
  });

  it("uses 6000 for managers when there is no 6010, and asks for a missing account", () => {
    const no6010 = (k: PayrollAccountKey) => (k === "managerWages" ? null : ids[k]);
    const ls = payrollEntryLines([crew, manager], no6010);
    expect(total(ls, "a6000", "debit")).toBe(crew.regularPay + manager.regularPay + manager.overtimePay);
    expect(() => payrollEntryLines([crew], (k) => (k === "tips" ? null : ids[k]))).toThrow(/2310 Tips payable/);
  });

  it("knows which accounts are needed", () => {
    expect(accountsNeeded([other])).toEqual(["wages", "payrollTaxes", "liabilities", "tips"]);
    const fromCash = line({ shop: "S1", title: "Crew", rate: 725n, hours: 3000, card: 4000n, cash: 0n, payout: "CASH_DEPOSIT" });
    expect(accountsNeeded([fromCash])).toContain("cash");
  });
});

describe("payrollMemo", () => {
  it("names the period and head count", () => {
    expect(payrollMemo("2026-11-29", "2026-12-12", 53)).toBe("Payroll Nov 29 – Dec 12, 2026 (53 people)");
    expect(payrollMemo("2026-12-27", "2027-01-09", 1)).toBe("Payroll Dec 27, 2026 – Jan 9, 2027 (1 person)");
  });
});

describe("bank import guess once pay runs are recorded", () => {
  it("sends a payroll service's withdrawal to 2300, not 6000", async () => {
    const { suggestWithPayroll } = await import("@/modules/finance/imports");
    expect(suggestWithPayroll("GUSTO NET PAY 1234", -1_681_106n, false)).toBe("6000");
    expect(suggestWithPayroll("GUSTO NET PAY 1234", -1_681_106n, true)).toBe("2300");
    expect(suggestWithPayroll("ADP TAX", -250_000n, true)).toBe("2300");
    expect(suggestWithPayroll("SYSCO", -50_000n, true)).toBe("5000");
  });
});
