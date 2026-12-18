import { describe, expect, test } from "vitest";
import { checkBalanced } from "@/modules/finance/journal";
import {
  matchTrialBalanceRow,
  openingLines,
  parseTrialBalance,
  plainName,
} from "@/modules/finance/opening-balances";

describe("openingLines", () => {
  test("puts each balance on its natural side and balances with retained earnings", () => {
    const { lines, retainedEarnings } = openingLines(
      [
        { accountId: "bank", type: "ASSET", amount: 2500000n },
        { accountId: "equipment", type: "ASSET", amount: 18000000n },
        { accountId: "depreciation", type: "ASSET", amount: -4000000n }, // contra asset
        { accountId: "card", type: "LIABILITY", amount: 800000n },
        { accountId: "loan", type: "LIABILITY", amount: 12000000n },
        { accountId: "capital", type: "EQUITY", amount: 5000000n },
        { accountId: "empty", type: "ASSET", amount: 0n },
      ],
      "retained",
    );
    expect(checkBalanced(lines)).toBeNull();
    expect(lines.find((l) => l.accountId === "bank")).toMatchObject({ debit: 2500000n, credit: 0n });
    expect(lines.find((l) => l.accountId === "depreciation")).toMatchObject({ debit: 0n, credit: 4000000n });
    expect(lines.find((l) => l.accountId === "loan")).toMatchObject({ debit: 0n, credit: 12000000n });
    expect(lines.some((l) => l.accountId === "empty")).toBe(false);
    // Owns 165,000; owes 128,000; capital 50,000 → past losses of 13,000.
    expect(retainedEarnings).toBe(-1300000n);
    expect(lines.at(-1)).toMatchObject({ accountId: "retained", debit: 1300000n, credit: 0n });
  });

  test("past profits show as a credit to retained earnings", () => {
    const { lines, retainedEarnings } = openingLines([{ accountId: "bank", type: "ASSET", amount: 100n }], "retained");
    expect(retainedEarnings).toBe(100n);
    expect(lines).toHaveLength(2);
    expect(checkBalanced(lines)).toBeNull();
  });

  test("an amount typed for retained earnings itself is ignored (it is worked out)", () => {
    const { lines } = openingLines(
      [
        { accountId: "bank", type: "ASSET", amount: 100n },
        { accountId: "retained", type: "EQUITY", amount: 999n },
      ],
      "retained",
    );
    expect(lines.filter((l) => l.accountId === "retained")).toEqual([
      { accountId: "retained", locationId: null, debit: 0n, credit: 100n },
    ]);
  });
});

describe("QuickBooks trial balance", () => {
  const csv = [
    "Trial Balance",
    "Demo Creamery LLC",
    "As of October 31, 2026",
    "",
    ",Debit,Credit",
    "1010 Operating bank account,\"25,000.00\",",
    "Bank Accounts:Petty Cash,1200.00,",
    "Accumulated Depreciation,,40000.00",
    "2100 Business credit card,,8000.00",
    "Sales,,90000.00",
    "Rent,30000.00,",
    "Fixed Assets,,",
    "TOTAL,\"56,200.00\",\"138,000.00\"",
    "",
    "Accrual basis Monday, November 2, 2026",
  ].join("\n");

  test("reads accounts, numbers and the 'as of' date, skipping titles and totals", () => {
    const result = parseTrialBalance(csv, "USD");
    if ("error" in result) throw new Error(result.error);
    expect(result.asOf).toBe("2026-10-31");
    expect(result.rows.map((r) => [r.name, r.code, r.debitMinusCredit])).toEqual([
      ["1010 Operating bank account", "1010", 2500000n],
      ["Bank Accounts:Petty Cash", null, 120000n],
      ["Accumulated Depreciation", null, -4000000n],
      ["2100 Business credit card", "2100", -800000n],
      ["Sales", null, -9000000n],
      ["Rent", null, 3000000n],
    ]);
  });

  test("refuses files that aren't a trial balance", () => {
    expect(parseTrialBalance("Date,Amount\n1,2", "USD")).toEqual({ error: expect.stringContaining("Debit and Credit") });
  });

  test("matches accounts by number, then by name ignoring QuickBooks parents", () => {
    const accounts = [
      { id: "a", code: "1010", name: "Operating bank account" },
      { id: "b", code: "1590", name: "Accumulated depreciation" },
    ];
    const row = (name: string, code: string | null) => ({ line: 1, name, code, debitMinusCredit: 0n });
    expect(matchTrialBalanceRow(row("1010 Checking", "1010"), accounts)?.id).toBe("a");
    expect(matchTrialBalanceRow(row("Fixed Assets:Accumulated Depreciation", null), accounts)?.id).toBe("b");
    expect(matchTrialBalanceRow(row("Petty Cash", null), accounts)).toBeUndefined();
    expect(plainName("1010 - Checking")).toBe("checking");
  });
});
