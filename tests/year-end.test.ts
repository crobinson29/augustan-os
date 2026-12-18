import { describe, expect, it } from "vitest";
import { checkBalanced } from "@/modules/finance/journal";
import { closingLines, isInClosedPeriod, nextYearToClose, yearEndDate } from "@/modules/finance/year-end";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("closingLines", () => {
  it("zeroes income and expenses and credits the profit to retained earnings", () => {
    const { lines, profit } = closingLines(
      [
        { accountId: "sales", type: "INCOME", debit: 500n, credit: 100_500n }, // 100,000 of sales
        { accountId: "food", type: "EXPENSE", debit: 30_000n, credit: 0n },
        { accountId: "rent", type: "EXPENSE", debit: 50_000n, credit: 1_000n }, // 49,000 after a refund
        { accountId: "cash", type: "ASSET", debit: 9_999n, credit: 0n }, // ignored
        { accountId: "tips", type: "EXPENSE", debit: 200n, credit: 200n }, // nothing to move
      ],
      "re",
    );
    expect(profit).toBe(21_000n);
    expect(lines).toEqual([
      { accountId: "sales", locationId: null, debit: 100_000n, credit: 0n, memo: "Year-end close" },
      { accountId: "food", locationId: null, debit: 0n, credit: 30_000n, memo: "Year-end close" },
      { accountId: "rent", locationId: null, debit: 0n, credit: 49_000n, memo: "Year-end close" },
      { accountId: "re", locationId: null, debit: 0n, credit: 21_000n, memo: "Profit for the year" },
    ]);
    expect(checkBalanced(lines)).toBeNull();
  });

  it("debits retained earnings for a loss", () => {
    const { lines, profit } = closingLines(
      [
        { accountId: "sales", type: "INCOME", debit: 0n, credit: 10_000n },
        { accountId: "wages", type: "EXPENSE", debit: 12_500n, credit: 0n },
      ],
      "re",
    );
    expect(profit).toBe(-2_500n);
    expect(lines.at(-1)).toEqual({ accountId: "re", locationId: null, debit: 2_500n, credit: 0n, memo: "Loss for the year" });
    expect(checkBalanced(lines)).toBeNull();
  });

  it("has no lines when there is nothing to move", () => {
    expect(closingLines([], "re")).toEqual({ lines: [], profit: 0n });
  });
});

describe("nextYearToClose", () => {
  it("offers the first year with entries once it has ended", () => {
    expect(nextYearToClose({ closedThrough: null, firstEntryDate: d("2025-11-30"), today: d("2026-12-18") })).toBe(2025);
  });
  it("offers the year after the last close, in order", () => {
    expect(nextYearToClose({ closedThrough: d("2025-12-31"), firstEntryDate: d("2025-11-30"), today: d("2026-12-18") })).toBeNull();
    expect(nextYearToClose({ closedThrough: d("2025-12-31"), firstEntryDate: d("2025-11-30"), today: d("2027-01-01") })).toBe(2026);
  });
  it("never offers the year still in progress, or anything without entries", () => {
    expect(nextYearToClose({ closedThrough: null, firstEntryDate: d("2026-03-01"), today: d("2026-12-31") })).toBeNull();
    expect(nextYearToClose({ closedThrough: null, firstEntryDate: null, today: d("2030-01-01") })).toBeNull();
  });
});

describe("isInClosedPeriod", () => {
  it("locks the closing day and everything before it", () => {
    const through = yearEndDate(2025);
    expect(isInClosedPeriod(d("2025-12-31"), through)).toBe(true);
    expect(isInClosedPeriod(d("2024-06-01"), through)).toBe(true);
    expect(isInClosedPeriod(d("2026-01-01"), through)).toBe(false);
    expect(isInClosedPeriod(d("2020-01-01"), null)).toBe(false);
  });
});
