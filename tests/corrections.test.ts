import { describe, expect, test } from "vitest";
import { describeChanges, readLineRows, sameEntry, simpleValues, whyNotEditable } from "@/modules/finance/corrections";
import { moneyInLines, moneyOutLines, transferLines, type LineDraft } from "@/modules/finance/journal";

const fmt = (cents: bigint) => `$${(Number(cents) / 100).toFixed(2)}`;
const names = {
  accountName: (id: string) => ({ bank: "1010 Bank", rent: "6200 Rent", repairs: "6400 Repairs", sales: "4000 Sales", cash: "1000 Cash" })[id] ?? id,
  shopName: (id: string | null) => (id ? ({ s1: "Downtown", s2: "Riverside" })[id] ?? id : "Whole company"),
  fmt,
};

describe("which transactions can be edited", () => {
  test("everyday entries can", () => {
    for (const kind of ["MONEY_IN", "MONEY_OUT", "TRANSFER", "JOURNAL"] as const) {
      expect(whyNotEditable({ kind, reversed: false, corrected: false })).toBeNull();
    }
  });

  test("entries changed elsewhere, reversed or already edited can't, with the reason", () => {
    expect(whyNotEditable({ kind: "INVOICE", reversed: false, corrected: false })).toBe("Change this from its invoice or bill.");
    expect(whyNotEditable({ kind: "OPENING_BALANCE", reversed: false, corrected: false })).toContain("Opening balances page");
    expect(whyNotEditable({ kind: "YEAR_END_CLOSE", reversed: false, corrected: false })).toContain("reopening the year");
    expect(whyNotEditable({ kind: "REVERSAL", reversed: false, corrected: false })).toContain("can't be edited");
    expect(whyNotEditable({ kind: "MONEY_OUT", reversed: true, corrected: false })).toContain("was reversed");
    // An edited entry is also reversed; it points at the newest version.
    expect(whyNotEditable({ kind: "MONEY_OUT", reversed: true, corrected: true })).toContain("edit the newest version");
  });
});

describe("reading a simple entry back into its boxes", () => {
  test("money in, money out and transfers", () => {
    const base = { amount: 12_500n, locationId: "s1" };
    expect(simpleValues("MONEY_IN", moneyInLines({ ...base, depositAccountId: "bank", categoryAccountId: "sales" }))).toEqual({
      accountA: "bank",
      accountB: "sales",
      ...base,
    });
    expect(simpleValues("MONEY_OUT", moneyOutLines({ ...base, paidFromAccountId: "bank", categoryAccountId: "rent" }))).toEqual({
      accountA: "bank",
      accountB: "rent",
      ...base,
    });
    expect(simpleValues("TRANSFER", transferLines({ ...base, fromAccountId: "cash", toAccountId: "bank" }))).toEqual({
      accountA: "cash",
      accountB: "bank",
      ...base,
    });
  });

  test("anything else is edited line by line", () => {
    const three: LineDraft[] = [
      { accountId: "rent", locationId: "s1", debit: 100n, credit: 0n },
      { accountId: "rent", locationId: "s2", debit: 100n, credit: 0n },
      { accountId: "bank", locationId: null, debit: 0n, credit: 200n },
    ];
    expect(simpleValues("MONEY_OUT", three)).toBeNull();
    expect(simpleValues("JOURNAL", moneyOutLines({ amount: 100n, locationId: null, paidFromAccountId: "bank", categoryAccountId: "rent" }))).toBeNull();
    // Two lines but different shops: the simple form has one shop box.
    expect(simpleValues("MONEY_OUT", [three[0], { accountId: "bank", locationId: null, debit: 0n, credit: 100n }])).toBeNull();
  });
});

describe("reading the line editor", () => {
  const row = (accountId: string, debit: string, credit: string, locationId = "") => ({ accountId, locationId, debit, credit });

  test("turns rows into lines, skipping empty ones", () => {
    expect(readLineRows([row("rent", "1,200.50", ""), row("", "", ""), row("bank", "", "1200.5", "s1")], "USD")).toEqual([
      { accountId: "rent", locationId: null, debit: 120_050n, credit: 0n },
      { accountId: "bank", locationId: "s1", debit: 0n, credit: 120_050n },
    ]);
  });

  test("says what's wrong in plain words", () => {
    expect(readLineRows([row("", "10", ""), row("bank", "", "10")], "USD")).toEqual({ error: "Line 1: choose an account." });
    expect(readLineRows([row("rent", "10", "10"), row("bank", "", "10")], "USD")).toEqual({ error: "Line 1: enter an amount in either debit or credit, not both." });
    expect(readLineRows([row("rent", "", ""), row("bank", "", "10")], "USD")).toMatchObject({ error: expect.stringContaining("Line 1") });
    expect(readLineRows([row("rent", "ten", ""), row("bank", "", "10")], "USD")).toEqual({ error: "Line 1: enter amounts as numbers, e.g. 1250.50." });
    expect(readLineRows([row("rent", "10", "")], "USD")).toEqual({ error: "A transaction needs at least two lines." });
  });
});

describe("what changed", () => {
  const rent = (amount: bigint, shop: string | null = "s1", category = "rent") =>
    moneyOutLines({ amount, locationId: shop, paidFromAccountId: "bank", categoryAccountId: category });
  const v = (lines: LineDraft[], date = "2026-07-01", memo = "July rent") => ({ date, memo, lines });

  test("nothing changed: same date, description (spacing aside) and lines in any order", () => {
    expect(sameEntry(v(rent(100n)), v([...rent(100n)].reverse(), "2026-07-01", " July  rent "))).toBe(true);
    expect(sameEntry(v(rent(100n)), v(rent(101n)))).toBe(false);
    expect(sameEntry(v(rent(100n)), v(rent(100n), "2026-07-02"))).toBe(false);
  });

  test("a simple entry's changes read as amount, accounts and shop", () => {
    expect(describeChanges(v(rent(12_000n)), v(rent(12_500n, "s2", "repairs"), "2026-07-02", "July repairs"), names)).toEqual([
      "Date: 2026-07-01 → 2026-07-02",
      "Description: “July rent” → “July repairs”",
      "Amount: $120.00 → $125.00",
      "Debit account: 6200 Rent → 6400 Repairs",
      "Shop: Downtown → Riverside",
    ]);
  });

  test("other entries' changes read line by line", () => {
    const split: LineDraft[] = [
      { accountId: "rent", locationId: "s1", debit: 6_000n, credit: 0n },
      { accountId: "rent", locationId: "s2", debit: 6_000n, credit: 0n },
      { accountId: "bank", locationId: "s1", debit: 0n, credit: 12_000n },
    ];
    expect(describeChanges(v(rent(12_000n)), v(split), names)).toEqual([
      "Removed: 6200 Rent (Downtown) debit $120.00",
      "Added: 6200 Rent (Downtown) debit $60.00",
      "Added: 6200 Rent (Riverside) debit $60.00",
    ]);
  });
});
