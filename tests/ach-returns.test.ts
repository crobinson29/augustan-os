// Returned ACH payments: codes, dates, entry lines and advice.
import { describe, expect, test } from "vitest";
import { payrollReturnLines, readReturnCode, returnAdvice, returnDateProblem, vendorReturnLines } from "@/modules/payroll/ach-returns";

describe("ACH returns", () => {
  test("reads return codes", () => {
    expect(readReturnCode("r3")?.code).toBe("R03");
    expect(readReturnCode(" R02 ")?.label).toBe("Account closed");
    expect(readReturnCode("R99")).toBeNull();
    expect(readReturnCode("03")).toBeNull();
  });
  test("return dates: not before the file, not in the future", () => {
    expect(returnDateProblem("2026-12-20", "2026-12-18", "2026-12-24")).toBeNull();
    expect(returnDateProblem("2026-12-18", "2026-12-18", "2026-12-24")).toBeNull();
    expect(returnDateProblem("2026-12-17", "2026-12-18", "2026-12-24")).toMatch(/before that/);
    expect(returnDateProblem("2026-12-25", "2026-12-18", "2026-12-24")).toMatch(/future/);
    expect(returnDateProblem("", "2026-12-18", "2026-12-24")).toMatch(/Enter/);
  });
  test("a returned paycheck: bank back up, net pay owed again", () => {
    expect(payrollReturnLines("bank", "np", 123_45n)).toEqual([
      { accountId: "bank", locationId: null, debit: 123_45n, credit: 0n },
      { accountId: "np", locationId: null, debit: 0n, credit: 123_45n },
    ]);
    expect(() => payrollReturnLines("bank", "np", 0n)).toThrow();
  });
  test("a returned vendor payment turns the payment entry around, shops kept", () => {
    const payment = [
      { accountId: "ap", locationId: "s1", debit: 500n, credit: 0n },
      { accountId: "bank", locationId: "s1", debit: 0n, credit: 500n },
      { accountId: "x", locationId: null, debit: 0n, credit: 0n },
    ];
    expect(vendorReturnLines(payment)).toEqual([
      { accountId: "ap", locationId: "s1", debit: 0n, credit: 500n },
      { accountId: "bank", locationId: "s1", debit: 500n, credit: 0n },
    ]);
    expect(() => vendorReturnLines([])).toThrow();
  });
  test("advice depends on the code", () => {
    expect(returnAdvice(readReturnCode("R04")!, "PAYROLL", "Sam")).toMatch(/^Ask Sam for their correct bank details.*re-issue/);
    expect(returnAdvice(readReturnCode("R15")!, "VENDOR", "Acme")).toMatch(/estate/);
    expect(returnAdvice(readReturnCode("R24")!, "VENDOR", "Acme")).toMatch(/twice/);
    expect(returnAdvice(readReturnCode("R23")!, "VENDOR", "Acme")).toMatch(/pay the bills again/);
  });
});
