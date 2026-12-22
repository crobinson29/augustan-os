import { describe, expect, it } from "vitest";
import { amountInWords, checkAmountText, checkNumberProblem, checksFrom, numberChecks, readCheckNumber } from "@/modules/operations/checks";

describe("checks", () => {
  it("reads check numbers", () => {
    expect(readCheckNumber(" ")).toEqual({ number: null });
    expect(readCheckNumber("#1042")).toEqual({ number: 1042 });
    expect("error" in readCheckNumber("0")).toBe(true);
    expect("error" in readCheckNumber("12a")).toBe(true);
    expect("error" in readCheckNumber("123456789")).toBe(true);
  });
  it("writes amounts in words", () => {
    expect(amountInWords(123456n)).toBe("One thousand two hundred thirty-four and 56/100");
    expect(amountInWords(5n)).toBe("Zero and 05/100");
    expect(amountInWords(100000000n)).toBe("One million and 00/100");
    expect(amountInWords(1101500n)).toBe("Eleven thousand fifteen and 00/100");
    expect(amountInWords(9999999n)).toBe("Ninety-nine thousand nine hundred ninety-nine and 99/100");
    expect(amountInWords(2000000100n)).toBe("Twenty million one and 00/100");
    expect(() => amountInWords(-1n)).toThrow();
  });
  it("pads the figure", () => {
    expect(checkAmountText(123456n)).toBe("******1,234.56");
    expect(checkAmountText(7n, 6)).toBe("**0.07");
  });
  it("groups payments into checks and numbers a batch per vendor", () => {
    const p = (id: string, n: number, amount: bigint, payee: string, acct = "bank") => ({ id, checkNumber: n, accountId: acct, date: "2026-12-20", amount, payee, payeeAddress: null, bill: `BILL-${id}`, reference: null });
    const checks = checksFrom([p("2", 1002, 500n, "Dairy"), p("1", 1001, 1000n, "Cones"), p("3", 1002, 250n, "Dairy"), p("4", 1001, 9n, "Other", "card")]);
    expect(checks.map((c) => [c.checkNumber, c.accountId, c.amount])).toEqual([[1001, "bank", 1000n], [1001, "card", 9n], [1002, "bank", 750n]]);
    expect(checks[2].lines.map((l) => l.bill)).toEqual(["BILL-2", "BILL-3"]);
    const n = numberChecks([{ contactId: "a" }, { contactId: "b" }, { contactId: "a" }], 500);
    expect([...n]).toEqual([["a", 500], ["b", 501]]);
    expect(checkNumberProblem(500, "a", [{ checkNumber: 500, contactId: "a" }])).toBeNull();
    expect(checkNumberProblem(500, "b", [{ checkNumber: 500, contactId: "a" }])).toMatch(/already used/);
  });
});
