import { describe, expect, test } from "vitest";
import {
  checkBalanced,
  formatEntryNumber,
  moneyInLines,
  moneyOutLines,
  parseEntryDate,
  reverseLines,
  signedAmount,
  totals,
  transferLines,
  type LineDraft,
} from "@/modules/finance/journal";

const shop = "shop-1";

describe("simple forms become balanced double-entry lines", () => {
  test("money in: debit where it lands, credit the category", () => {
    const lines = moneyInLines({
      amount: 50000n,
      locationId: shop,
      depositAccountId: "bank",
      categoryAccountId: "sales",
    });
    expect(lines).toEqual([
      { accountId: "bank", locationId: shop, debit: 50000n, credit: 0n },
      { accountId: "sales", locationId: shop, debit: 0n, credit: 50000n },
    ]);
    expect(checkBalanced(lines)).toBeNull();
  });

  test("money out: debit the category, credit where it was paid from", () => {
    const lines = moneyOutLines({
      amount: 200000n,
      locationId: null,
      paidFromAccountId: "bank",
      categoryAccountId: "rent",
    });
    expect(lines[0]).toMatchObject({ accountId: "rent", debit: 200000n });
    expect(lines[1]).toMatchObject({ accountId: "bank", credit: 200000n });
    expect(checkBalanced(lines)).toBeNull();
  });

  test("transfer: debit the destination, credit the source", () => {
    const lines = transferLines({ amount: 30000n, locationId: null, fromAccountId: "cash", toAccountId: "bank" });
    expect(lines[0]).toMatchObject({ accountId: "bank", debit: 30000n });
    expect(lines[1]).toMatchObject({ accountId: "cash", credit: 30000n });
  });

  test("reversing swaps every debit and credit and still balances", () => {
    const original = moneyOutLines({ amount: 1234n, locationId: shop, paidFromAccountId: "bank", categoryAccountId: "rent" });
    const reversed = reverseLines(original);
    expect(reversed[0]).toMatchObject({ accountId: "rent", debit: 0n, credit: 1234n });
    expect(checkBalanced(reversed)).toBeNull();
    // Together, an entry and its reversal cancel out to zero on every account.
    const net = new Map<string, bigint>();
    for (const l of [...original, ...reversed]) {
      net.set(l.accountId, (net.get(l.accountId) ?? 0n) + l.debit - l.credit);
    }
    expect([...net.values()].every((v) => v === 0n)).toBe(true);
  });
});

describe("checkBalanced (the golden rule)", () => {
  const line = (debit: bigint, credit: bigint): LineDraft => ({ accountId: "a", locationId: null, debit, credit });

  test("accepts multi-line entries that balance", () => {
    expect(checkBalanced([line(100n, 0n), line(50n, 0n), line(0n, 150n)])).toBeNull();
    expect(totals([line(100n, 0n), line(0n, 100n)])).toEqual({ debit: 100n, credit: 100n });
  });

  test("rejects entries that don't balance", () => {
    expect(checkBalanced([line(100n, 0n), line(0n, 99n)])).toBe("Debits and credits don't balance.");
  });

  test("rejects too few lines, two-sided, empty and negative lines", () => {
    expect(checkBalanced([line(100n, 0n)])).toMatch(/at least two/);
    expect(checkBalanced([line(100n, 100n), line(0n, 0n)])).toMatch(/either a debit or a credit/);
    expect(checkBalanced([line(0n, 0n), line(0n, 0n)])).toMatch(/either a debit or a credit/);
    expect(checkBalanced([line(-5n, 0n), line(0n, -5n)])).toMatch(/negative/);
  });
});

describe("signedAmount", () => {
  test("assets and expenses go up with debits; the rest with credits", () => {
    const debit100 = { debit: 100n, credit: 0n };
    expect(signedAmount("ASSET", debit100)).toBe(100n);
    expect(signedAmount("EXPENSE", debit100)).toBe(100n);
    expect(signedAmount("INCOME", debit100)).toBe(-100n);
    expect(signedAmount("LIABILITY", { debit: 0n, credit: 100n })).toBe(100n);
  });
});

describe("dates and numbers", () => {
  test("parses real calendar dates only", () => {
    expect(parseEntryDate("2026-11-30")?.toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(parseEntryDate("2026-02-30")).toBeNull();
    expect(parseEntryDate("11/30/2026")).toBeNull();
  });

  test("formats entry numbers", () => {
    expect(formatEntryNumber(7)).toBe("JE-0007");
    expect(formatEntryNumber(12345)).toBe("JE-12345");
  });
});
