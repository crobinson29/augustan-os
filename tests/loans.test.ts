import { describe, expect, it } from "vitest";
import {
  addMonthsKeepingDay,
  balanceAfter,
  formatRateMilli,
  interestInYear,
  interestMoveLines,
  levelPayment,
  loanSchedule,
  monthInterest,
  nextToRecord,
  paymentLines,
  paymentMatches,
  principalDue,
  readLoan,
  rateChangeProblem,
  rateOn,
  readRate,
  removeRateProblem,
  rowStatus,
  scheduleTotals,
  type ScheduleRow,
} from "@/modules/finance/loans";

const dollars = (n: number) => BigInt(Math.round(n * 100));
const rowsOf = (r: ReturnType<typeof loanSchedule>): ScheduleRow[] => {
  if ("error" in r) throw new Error(r.error);
  return r.rows;
};

describe("level payments", () => {
  it("match the standard loan tables", () => {
    expect(levelPayment(dollars(100_000), 6000, 360)).toBe(dollars(599.55));
    expect(levelPayment(dollars(10_000), 5000, 36)).toBe(dollars(299.71));
    expect(levelPayment(dollars(25_000), 6875, 60)).toBe(dollars(493.56));
  });
  it("divides evenly with no interest (rounding up)", () => {
    expect(levelPayment(dollars(1_200), 0, 12)).toBe(dollars(100));
    expect(levelPayment(100n, 0, 3)).toBe(34n);
  });
  it("makes a schedule that ends at zero on the last payment", () => {
    const rows = rowsOf(loanSchedule({ kind: "LEVEL", principal: dollars(10_000), rateMilli: 5000, firstPaymentDate: "2026-01-15", termMonths: 36, payment: null }));
    expect(rows).toHaveLength(36);
    expect(rows[0]).toEqual({ number: 1, date: "2026-01-15", payment: dollars(299.71), interest: dollars(41.67), principal: dollars(258.04), balance: dollars(9_741.96) });
    expect(rows.at(-1)!.balance).toBe(0n);
    expect(rows.at(-1)!.date).toBe("2028-12-15");
    const totals = scheduleTotals(rows);
    expect(totals.principal).toBe(dollars(10_000));
    expect(totals.payment).toBe(totals.principal + totals.interest);
    // Every payment but the last is the level amount; the last is within a few cents of it.
    expect(rows.slice(0, -1).every((r) => r.payment === dollars(299.71))).toBe(true);
    expect(Number(rows.at(-1)!.payment - dollars(299.71))).toBeLessThan(50);
  });
  it("uses the bank's payment when given, until paid off", () => {
    const rows = rowsOf(loanSchedule({ kind: "LEVEL", principal: dollars(10_000), rateMilli: 5000, firstPaymentDate: "2026-01-15", termMonths: null, payment: dollars(500) }));
    expect(rows[0].payment).toBe(dollars(500));
    expect(rows.at(-1)!.balance).toBe(0n);
    expect(rows.length).toBe(21);
  });
  it("refuses a payment that doesn't cover the interest", () => {
    expect(loanSchedule({ kind: "LEVEL", principal: dollars(100_000), rateMilli: 12000, firstPaymentDate: "2026-01-01", termMonths: null, payment: dollars(900) })).toHaveProperty("error");
  });
});

describe("fixed principal (the demo's SBA loan)", () => {
  const rows = rowsOf(loanSchedule({ kind: "FIXED_PRINCIPAL", principal: dollars(141_600), rateMilli: 7500, firstPaymentDate: "2024-12-20", termMonths: null, payment: dollars(1_800) }));
  it("pays the same principal plus that month's interest", () => {
    expect(rows[0]).toEqual({ number: 1, date: "2024-12-20", payment: dollars(2_685), interest: dollars(885), principal: dollars(1_800), balance: dollars(139_800) });
    expect(rows[1].interest).toBe(dollars(873.75));
    expect(rows).toHaveLength(79);
    expect(rows.at(-1)!.principal).toBe(dollars(1_200));
    expect(rows.at(-1)!.balance).toBe(0n);
  });
  it("rounds interest like the demo data: halves up", () => {
    expect(monthInterest(14_160_000n, 7500)).toBe(88_500n);
    expect(monthInterest(1n, 6000)).toBe(0n);
    expect(monthInterest(100n, 6000)).toBe(1n); // 0.5 cent rounds up
  });
  it("knows what's owed after the payments made", () => {
    const paid = new Set(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(balanceAfter(dollars(141_600), rows, paid)).toBe(dollars(98_400));
    expect(nextToRecord(rows, paid)).toMatchObject({ number: 25, date: "2026-12-20" });
    expect(interestInYear(rows, 2025)).toBe(rows.filter((r) => r.date.startsWith("2025")).reduce((s, r) => s + r.interest, 0n));
  });
  it("labels each payment", () => {
    const paid = new Set([1, 2]);
    expect(rowStatus(rows[0], paid, "2026-12-21")).toBe("paid");
    expect(rowStatus(rows[2], paid, "2026-12-21")).toBe("late");
    expect(rowStatus(rows[24], new Set(), "2026-12-15")).toBe("due");
    expect(rowStatus(rows[25], new Set(), "2026-12-15")).toBe("upcoming");
  });
  it("gives the principal due for the cash forecast (interest is already in its costs)", () => {
    const paid = new Set(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(principalDue(rows, paid, "2026-12-22", "2027-03-22")).toEqual([
      { due: "2026-12-20", amount: dollars(1_800) },
      { due: "2027-01-20", amount: dollars(1_800) },
      { due: "2027-02-20", amount: dollars(1_800) },
      { due: "2027-03-20", amount: dollars(1_800) },
    ].filter((d) => d.due >= "2026-12-22"));
  });
});

describe("dates", () => {
  it("keep the day, or the month's last day", () => {
    expect(addMonthsKeepingDay("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsKeepingDay("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonthsKeepingDay("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsKeepingDay("2026-11-15", 2)).toBe("2027-01-15");
  });
});

describe("recording payments", () => {
  const row: ScheduleRow = { number: 3, date: "2026-03-20", payment: dollars(2_659.13), interest: dollars(859.13), principal: dollars(1_800), balance: dollars(100_000) };
  const accounts = { loan: "L", interest: "I", paidFrom: "B" };
  it("splits a payment into principal and interest from the bank", () => {
    const lines = paymentLines(row, accounts);
    expect(lines).toEqual([
      { accountId: "L", debit: dollars(1_800), credit: 0n, memo: "Principal" },
      { accountId: "I", debit: dollars(859.13), credit: 0n, memo: "Interest" },
      { accountId: "B", debit: 0n, credit: dollars(2_659.13), memo: "Loan payment" },
    ]);
    expect(lines.reduce((s, l) => s + l.debit - l.credit, 0n)).toBe(0n);
  });
  it("finds entries that are probably the payment, best first", () => {
    const matches = paymentMatches(row, [
      { id: "far", date: "2026-04-05", loanDebit: dollars(1_800), interestDebit: dollars(859.13) },
      { id: "whole", date: "2026-03-21", loanDebit: dollars(2_659.13), interestDebit: 0n },
      { id: "split", date: "2026-03-23", loanDebit: dollars(1_800), interestDebit: dollars(859.13) },
      { id: "odd", date: "2026-03-20", loanDebit: dollars(500), interestDebit: 0n },
      { id: "borrowed", date: "2026-03-20", loanDebit: -dollars(5_000), interestDebit: 0n },
    ]);
    expect(matches.map((m) => [m.id, m.fit])).toEqual([
      ["split", "split"],
      ["whole", "whole"],
      ["odd", "other"],
    ]);
  });
  it("moves the interest out when the bank import put it all on the loan", () => {
    const lines = interestMoveLines(row, accounts);
    expect(lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ["I", dollars(859.13), 0n],
      ["L", 0n, dollars(859.13)],
    ]);
    expect(interestMoveLines({ ...row, interest: 0n }, accounts)).toEqual([]);
  });
});

describe("the loan form", () => {
  const base = { name: "Equipment loan", kind: "LEVEL", principal: "25,000", rate: "6.875%", firstPaymentDate: "2027-01-05", termMonths: "60", payment: "" };
  it("reads rates with up to three decimals", () => {
    expect(readRate("7.5")).toBe(7500);
    expect(readRate("6.875%")).toBe(6875);
    expect(readRate("0")).toBe(0);
    expect(readRate("6.8751")).toBeNull();
    expect(readRate("45")).toBeNull();
    expect(readRate("abc")).toBeNull();
    expect(formatRateMilli(7500)).toBe("7.5%");
    expect(formatRateMilli(6875)).toBe("6.875%");
    expect(formatRateMilli(6000)).toBe("6%");
  });
  it("makes the terms and schedule", () => {
    const r = readLoan(base, "USD");
    if ("error" in r) throw new Error(r.error);
    expect(r.terms).toEqual({ kind: "LEVEL", principal: dollars(25_000), rateMilli: 6875, firstPaymentDate: "2027-01-05", termMonths: 60, payment: null });
    expect(r.rows).toHaveLength(60);
  });
  it("explains what's missing or wrong", () => {
    expect(readLoan({ ...base, name: "" }, "USD")).toHaveProperty("error");
    expect(readLoan({ ...base, principal: "" }, "USD")).toHaveProperty("error");
    expect(readLoan({ ...base, principal: "12.345" }, "USD")).toHaveProperty("error");
    expect(readLoan({ ...base, rate: "50" }, "USD")).toHaveProperty("error");
    expect(readLoan({ ...base, firstPaymentDate: "soon" }, "USD")).toHaveProperty("error");
    expect(readLoan({ ...base, termMonths: "", payment: "" }, "USD")).toHaveProperty("error");
    expect(readLoan({ ...base, termMonths: "2.5" }, "USD")).toHaveProperty("error");
    expect(readLoan({ ...base, kind: "FIXED_PRINCIPAL", payment: "" }, "USD")).toHaveProperty("error");
    const fixed = readLoan({ ...base, kind: "FIXED_PRINCIPAL", payment: "500", termMonths: "" }, "USD");
    expect(fixed).not.toHaveProperty("error");
  });
});

describe("extra payments", () => {
  const level = { kind: "LEVEL" as const, principal: 1_200_000n, rateMilli: 6000, firstPaymentDate: "2026-01-15", termMonths: 12, payment: null };
  it("an extra payment ends a level loan sooner with less interest", async () => {
    const { loanSchedule, scheduleTotals } = await import("@/modules/finance/loans");
    const base = loanSchedule(level);
    const extra = loanSchedule(level, [{ date: "2026-03-01", amount: 300_000n }]);
    if ("error" in base || "error" in extra) throw new Error("schedule");
    expect(extra.rows.length).toBeLessThan(base.rows.length);
    // The first two payments don't change; the same level payment continues.
    expect(extra.rows.slice(0, 2)).toEqual(base.rows.slice(0, 2));
    expect(extra.rows[2].payment).toBe(base.rows[2].payment);
    expect(scheduleTotals(extra.rows).interest).toBeLessThan(scheduleTotals(base.rows).interest);
    // Principal from the schedule plus the extra pays exactly what was borrowed.
    expect(scheduleTotals(extra.rows).principal + 300_000n).toBe(1_200_000n);
    expect(extra.rows.at(-1)!.balance).toBe(0n);
  });
  it("an extra on a payment's own date counts after that payment", async () => {
    const { loanSchedule } = await import("@/modules/finance/loans");
    const a = loanSchedule(level, [{ date: "2026-01-15", amount: 100_000n }]);
    const b = loanSchedule(level);
    if ("error" in a || "error" in b) throw new Error("schedule");
    expect(a.rows[0]).toEqual(b.rows[0]);
    expect(a.rows[1].interest).toBeLessThan(b.rows[1].interest);
  });
  it("an extra paying off everything stops the schedule", async () => {
    const { loanSchedule } = await import("@/modules/finance/loans");
    const s = loanSchedule({ kind: "FIXED_PRINCIPAL", principal: 300_000n, rateMilli: 0, firstPaymentDate: "2026-01-01", termMonths: null, payment: 100_000n }, [{ date: "2026-01-10", amount: 200_000n }]);
    if ("error" in s) throw new Error("schedule");
    expect(s.rows).toHaveLength(1);
  });
  it("checks when an extra can be recorded or undone", async () => {
    const { extraPaymentProblem, undoExtraProblem, balanceAfter } = await import("@/modules/finance/loans");
    const ok = { amount: 100n, date: "2026-03-01", owed: 1_000n, lastPaidDate: "2026-02-15", today: "2026-03-05" };
    expect(extraPaymentProblem(ok)).toBeNull();
    expect(extraPaymentProblem({ ...ok, amount: 0n })).toMatch(/Enter/);
    expect(extraPaymentProblem({ ...ok, amount: 2_000n })).toMatch(/more than/);
    expect(extraPaymentProblem({ ...ok, date: "2026-02-01" })).toMatch(/already in the books/);
    expect(extraPaymentProblem({ ...ok, date: "2026-04-01" })).toMatch(/future/);
    const rows = [{ number: 1, date: "2026-02-15", payment: 0n, interest: 0n, principal: 10n, balance: 0n }, { number: 2, date: "2026-03-15", payment: 0n, interest: 0n, principal: 10n, balance: 0n }];
    expect(undoExtraProblem("2026-03-01", rows, new Set([1]))).toBeNull();
    expect(undoExtraProblem("2026-03-01", rows, new Set([1, 2]))).toMatch(/#2/);
    expect(balanceAfter(100n, rows, new Set([1]), 30n)).toBe(60n);
  });
});

describe("variable rates", () => {
  const level = { kind: "LEVEL" as const, principal: dollars(12000), rateMilli: 6000, firstPaymentDate: "2026-01-15", termMonths: 12, payment: null };
  it("picks the newest change on or before a date", () => {
    const ch = [{ fromDate: "2026-07-01", rateMilli: 8000 }, { fromDate: "2026-04-01", rateMilli: 7000 }];
    expect(rateOn("2026-03-31", 6000, ch)).toBe(6000);
    expect(rateOn("2026-04-01", 6000, ch)).toBe(7000);
    expect(rateOn("2026-12-01", 6000, ch)).toBe(8000);
  });
  it("leaves payments before the change alone and re-works a level payment so it still ends on time", () => {
    const before = rowsOf(loanSchedule(level));
    const after = rowsOf(loanSchedule(level, [], [{ fromDate: "2026-07-01", rateMilli: 9000 }]));
    expect(after.slice(0, 6)).toEqual(before.slice(0, 6));
    expect(after).toHaveLength(12);
    expect(after[11].balance).toBe(0n);
    expect(after[6].interest).toBe(monthInterest(before[5].balance, 9000));
    expect(after[6].payment).toBe(levelPayment(before[5].balance, 9000, 6));
    expect(after[6].payment > before[6].payment).toBe(true);
  });
  it("keeps a set payment and takes longer when the rate goes up", () => {
    const set = { ...level, termMonths: null, payment: dollars(1100) };
    const base = rowsOf(loanSchedule(set));
    const up = rowsOf(loanSchedule(set, [], [{ fromDate: "2026-03-01", rateMilli: 12000 }]));
    expect(up[3].payment).toBe(dollars(1100));
    expect(up.length >= base.length).toBe(true);
  });
  it("changes only the interest of a fixed-principal loan", () => {
    const fp = { kind: "FIXED_PRINCIPAL" as const, principal: dollars(12000), rateMilli: 6000, firstPaymentDate: "2026-01-15", termMonths: null, payment: dollars(1000) };
    const r = rowsOf(loanSchedule(fp, [], [{ fromDate: "2026-02-01", rateMilli: 0 }]));
    expect(r[1].interest).toBe(0n);
    expect(r[1].principal).toBe(dollars(1000));
  });
  it("refuses a change that would alter recorded payments, odd rates and doubles", () => {
    const base = { fromDate: "2026-05-01", rateMilli: 7000, lastPaidDate: "2026-04-15", existing: [] };
    expect(rateChangeProblem(base)).toBeNull();
    expect(rateChangeProblem({ ...base, fromDate: "2026-04-15" })).toMatch(/already in the books/);
    expect(rateChangeProblem({ ...base, rateMilli: 40001 })).toMatch(/0% to 40%/);
    expect(rateChangeProblem({ ...base, existing: [{ fromDate: "2026-05-01", rateMilli: 1 }] })).toMatch(/already/);
  });
  it("refuses removing a change a recorded payment used", () => {
    const rows = rowsOf(loanSchedule(level));
    expect(removeRateProblem("2026-03-01", rows, new Set([1, 2]))).toBeNull();
    expect(removeRateProblem("2026-02-01", rows, new Set([1, 2]))).toMatch(/#2/);
  });
});
