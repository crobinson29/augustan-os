import { describe, expect, it } from "vitest";
import { activityLines, activityProblem, available, creditBalance, interestEstimate } from "@/modules/finance/credit-lines";

describe("lines of credit", () => {
  it("adds draws and interest added to the balance, takes off repayments", () => {
    expect(creditBalance(10_000n, [
      { kind: "DRAW", amount: 5_000n, toBalance: false },
      { kind: "REPAYMENT", amount: 2_000n, toBalance: false },
      { kind: "INTEREST", amount: 100n, toBalance: true },
      { kind: "INTEREST", amount: 50n, toBalance: false },
    ])).toBe(13_100n);
  });
  const ok = { kind: "DRAW" as const, amount: 1_000n, balance: 4_000n, limit: 5_000n, date: "2026-12-01", startDate: "2026-11-01", today: "2026-12-10", toBalance: false };
  it("checks limits, balance and dates", () => {
    expect(activityProblem(ok)).toBeNull();
    expect(activityProblem({ ...ok, amount: 1_001n })).toMatch(/credit limit/);
    expect(activityProblem({ ...ok, kind: "REPAYMENT", amount: 4_001n })).toMatch(/more than is owed/);
    expect(activityProblem({ ...ok, kind: "INTEREST", amount: 2_000n, toBalance: true })).toMatch(/credit limit/);
    expect(activityProblem({ ...ok, kind: "INTEREST", amount: 2_000n })).toBeNull();
    expect(activityProblem({ ...ok, date: "2026-12-11" })).toMatch(/future/);
    expect(activityProblem({ ...ok, date: "2026-10-31" })).toMatch(/starts/);
    expect(activityProblem({ ...ok, amount: 0n })).toMatch(/amount/);
  });
  it("makes balanced entries", () => {
    const a = { line: "L", interest: "I", bank: "B" };
    expect(activityLines("DRAW", 5n, false, a, "m").map((l) => [l.accountId, l.debit, l.credit])).toEqual([["B", 5n, 0n], ["L", 0n, 5n]]);
    expect(activityLines("REPAYMENT", 5n, false, a, "m").map((l) => [l.accountId, l.debit, l.credit])).toEqual([["L", 5n, 0n], ["B", 0n, 5n]]);
    expect(activityLines("INTEREST", 5n, false, a, "m").map((l) => l.accountId)).toEqual(["I", "B"]);
    expect(activityLines("INTEREST", 5n, true, a, "m").map((l) => l.accountId)).toEqual(["I", "L"]);
  });
  it("estimates a month's interest and what's available", () => {
    expect(interestEstimate(1_200_000n, 12_000)).toBe(12_000n);
    expect(interestEstimate(1_200_000n, null)).toBeNull();
    expect(available(5_000n, 6_000n)).toBe(0n);
    expect(available(5_000n, 1_000n)).toBe(4_000n);
  });
});
