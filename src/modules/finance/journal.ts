/**
 * Double-entry rules: turning simple everyday forms into balanced journal lines,
 * and checking that any set of lines balances. No database code, so it is easy to test.
 *
 * How the simple forms map to debits and credits:
 *
 *   Money in   ($500 card sales deposited)   Dr Bank 500   / Cr Sales 500
 *   Money out  ($2,000 rent from the bank)   Dr Rent 2,000 / Cr Bank 2,000
 *   Transfer   ($300 cash to the bank)       Dr Bank 300   / Cr Cash 300
 */
import type { AccountType } from "@/generated/prisma/enums";

export type LineDraft = {
  accountId: string;
  locationId: string | null;
  /** Minor units (cents). Exactly one of debit / credit is above zero. */
  debit: bigint;
  credit: bigint;
  memo?: string | null;
};

export type SimpleEntry = {
  /** Minor units (cents), above zero. */
  amount: bigint;
  locationId: string | null;
};

/** Money coming in: increases the account it lands in, recorded against a category. */
export function moneyInLines(
  e: SimpleEntry & { depositAccountId: string; categoryAccountId: string },
): LineDraft[] {
  return [
    { accountId: e.depositAccountId, locationId: e.locationId, debit: e.amount, credit: 0n },
    { accountId: e.categoryAccountId, locationId: e.locationId, debit: 0n, credit: e.amount },
  ];
}

/** Money going out: recorded against a category, paid from a bank, cash or card account. */
export function moneyOutLines(
  e: SimpleEntry & { paidFromAccountId: string; categoryAccountId: string },
): LineDraft[] {
  return [
    { accountId: e.categoryAccountId, locationId: e.locationId, debit: e.amount, credit: 0n },
    { accountId: e.paidFromAccountId, locationId: e.locationId, debit: 0n, credit: e.amount },
  ];
}

/** Money moved between two of the business's own accounts. */
export function transferLines(
  e: SimpleEntry & { fromAccountId: string; toAccountId: string },
): LineDraft[] {
  return [
    { accountId: e.toAccountId, locationId: e.locationId, debit: e.amount, credit: 0n },
    { accountId: e.fromAccountId, locationId: e.locationId, debit: 0n, credit: e.amount },
  ];
}

/** The exact opposite of a set of lines: used to reverse (cancel) an entry. */
export function reverseLines(lines: readonly LineDraft[]): LineDraft[] {
  return lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
}

export function totals(lines: readonly LineDraft[]): { debit: bigint; credit: bigint } {
  return lines.reduce(
    (t, l) => ({ debit: t.debit + l.debit, credit: t.credit + l.credit }),
    { debit: 0n, credit: 0n },
  );
}

/**
 * The golden rule: an entry needs at least two lines, every line is one-sided and
 * positive, and total debits equal total credits. Returns an error message, or null.
 */
export function checkBalanced(lines: readonly LineDraft[]): string | null {
  if (lines.length < 2) return "An entry needs at least two lines.";
  for (const [i, l] of lines.entries()) {
    if (l.debit < 0n || l.credit < 0n) return `Line ${i + 1} has a negative amount.`;
    if ((l.debit > 0n) === (l.credit > 0n)) {
      return `Line ${i + 1} must be either a debit or a credit.`;
    }
  }
  const t = totals(lines);
  if (t.debit !== t.credit) return "Debits and credits don't balance.";
  return null;
}

/**
 * The effect of a line on an account's balance, in the account's own direction:
 * positive means the account went up. Assets and expenses go up with debits;
 * liabilities, equity and income go up with credits.
 */
export function signedAmount(type: AccountType, line: { debit: bigint; credit: bigint }): bigint {
  const debitMinusCredit = line.debit - line.credit;
  return type === "ASSET" || type === "EXPENSE" ? debitMinusCredit : -debitMinusCredit;
}

/** "JE-0042" */
export function formatEntryNumber(n: number): string {
  return `JE-${String(n).padStart(4, "0")}`;
}

/** Reads "2026-11-30" as a calendar date (UTC midnight). Returns null if invalid. */
export function parseEntryDate(input: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date;
}

/** A calendar date as "2026-11-30". */
export function toDateInput(date: Date): string {
  return date.toISOString().slice(0, 10);
}
