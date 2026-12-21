// Bank reconciliation (src/modules/finance/reconcile.ts). Made-up amounts.
import { describe, expect, it } from "vitest";
import { autoTicked, readStatement, recAmount, recTotals, whyNotFinish, whyNotUndo } from "@/modules/finance/reconcile";

const line = (id: string, debit: number, credit: number, extra: Record<string, unknown> = {}) => ({
  id,
  date: "2026-11-15",
  debit: BigInt(debit),
  credit: BigInt(credit),
  ...extra,
});

describe("recAmount", () => {
  it("is money in for a bank account and money owed for a card", () => {
    expect(recAmount("bank", line("a", 500, 0))).toBe(500n); // deposit
    expect(recAmount("bank", line("a", 0, 200))).toBe(-200n); // payment
    expect(recAmount("card", line("a", 0, 80))).toBe(80n); // charge: owed more
    expect(recAmount("card", line("a", 300, 0))).toBe(-300n); // paid off
  });
});

describe("recTotals", () => {
  const lines = [line("dep", 100_000, 0), line("rent", 0, 40_000), line("fee", 0, 1_500), line("late", 25_000, 0)];

  it("adds the ticked lines to the beginning balance and shows the difference", () => {
    const t = recTotals({ kind: "bank", beginning: 50_000n, statement: 108_500n, lines, ticked: new Set(["dep", "rent", "fee"]) });
    expect(t).toEqual({
      beginning: 50_000n,
      clearedIn: 100_000n,
      clearedOut: 41_500n,
      cleared: 108_500n,
      statement: 108_500n,
      difference: 0n,
      ticked: 3,
      notTicked: 1,
    });
    expect(whyNotFinish(t)).toBeNull();
  });

  it("can't finish until the difference is zero, to the cent", () => {
    const t = recTotals({ kind: "bank", beginning: 50_000n, statement: 108_501n, lines, ticked: new Set(["dep", "rent", "fee"]) });
    expect(t.difference).toBe(1n);
    expect(whyNotFinish(t)).toMatch(/\$0\.00/);
  });

  it("works for a card: charges add to what's owed, payments take it down", () => {
    const card = [line("c1", 0, 12_000), line("c2", 0, 3_000), line("pay", 10_000, 0)];
    const t = recTotals({ kind: "card", beginning: 10_000n, statement: 15_000n, lines: card, ticked: new Set(["c1", "c2", "pay"]) });
    expect(t.cleared).toBe(15_000n);
    expect(t.difference).toBe(0n);
  });

  it("nothing ticked: cleared is the beginning balance", () => {
    const t = recTotals({ kind: "bank", beginning: 7n, statement: 7n, lines, ticked: new Set() });
    expect(t).toMatchObject({ cleared: 7n, difference: 0n, ticked: 0, notTicked: 4 });
  });
});

describe("autoTicked", () => {
  it("ticks only lines imported from this account's own statement, up to the statement date", () => {
    const lines = [
      line("mine", 100, 0, { source: "BANK_IMPORT", externalRef: "acct-1:ofx:123" }),
      line("other", 100, 0, { source: "BANK_IMPORT", externalRef: "acct-2:ofx:9" }),
      line("typed", 100, 0, { source: "MANUAL", externalRef: null }),
      line("late", 100, 0, { source: "BANK_IMPORT", externalRef: "acct-1:bank:x", date: "2026-12-02" }),
    ];
    expect([...autoTicked(lines, "acct-1", "2026-11-30")]).toEqual(["mine"]);
  });
});

describe("readStatement", () => {
  const ctx = { lastFinished: "2026-10-31", today: "2026-12-20", currency: "USD" };
  it("reads the date and the ending balance", () => {
    expect(readStatement({ date: "2026-11-30", balance: "$12,345.67" }, ctx)).toEqual({ date: "2026-11-30", balance: 1_234_567n });
    expect(readStatement({ date: "2026-11-30", balance: "(25.00)" }, ctx)).toEqual({ date: "2026-11-30", balance: -2_500n });
    expect(readStatement({ date: "2026-11-30", balance: "-5" }, ctx)).toEqual({ date: "2026-11-30", balance: -500n });
  });
  it("refuses a bad or out-of-order statement", () => {
    expect(readStatement({ date: "", balance: "1" }, ctx)).toEqual({ error: "Choose the statement's last day." });
    expect(readStatement({ date: "2026-12-21", balance: "1" }, ctx)).toMatchObject({ error: expect.stringMatching(/future/) });
    expect(readStatement({ date: "2026-10-31", balance: "1" }, ctx)).toMatchObject({ error: expect.stringMatching(/through 2026-10-31/) });
    expect(readStatement({ date: "2026-11-30", balance: "" }, ctx)).toMatchObject({ error: expect.stringMatching(/ending balance/) });
    expect(readStatement({ date: "2026-11-30", balance: "12.345" }, ctx)).toMatchObject({ error: expect.stringMatching(/isn't an amount/) });
    expect(readStatement({ date: "2026-11-30", balance: "abc" }, { ...ctx, lastFinished: null })).toMatchObject({ error: expect.stringMatching(/isn't an amount/) });
  });
});

describe("whyNotUndo", () => {
  it("only the newest finished reconciliation can be undone", () => {
    expect(whyNotUndo({ status: "FINISHED", statementDate: "2026-11-30" }, "2026-11-30")).toBeNull();
    expect(whyNotUndo({ status: "FINISHED", statementDate: "2026-10-31" }, "2026-11-30")).toMatch(/newer/);
    expect(whyNotUndo({ status: "IN_PROGRESS", statementDate: "2026-11-30" }, "2026-10-31")).toMatch(/finished/);
  });
});
