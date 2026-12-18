/**
 * Year-end close: at the end of a year, the year's profit (income minus expenses) moves
 * into 3900 Retained earnings, and every income and expense account starts the new year
 * at zero. The closed year is then locked: nothing dated in it can be recorded until the
 * close is reopened.
 *
 * Years are calendar years (January to December).
 *
 * Profit & loss reports leave closing entries out, so a closed year still shows the
 * sales and costs it really had. The balance sheet includes them, which is how its
 * "profit not yet closed" line only counts the years not closed yet.
 */
import type { AccountType } from "@/generated/prisma/enums";
import type { LineDraft } from "./journal";

/** An income or expense account's total debits and credits up to the closing day. */
export type ClosingBalance = { accountId: string; type: AccountType; debit: bigint; credit: bigint };

/**
 * The closing entry's lines: each income and expense account's balance reversed, and the
 * difference (the profit) credited to retained earnings, or debited for a loss.
 */
export function closingLines(
  balances: readonly ClosingBalance[],
  retainedEarningsId: string,
): { lines: LineDraft[]; profit: bigint } {
  const lines: LineDraft[] = [];
  let profit = 0n;
  for (const b of balances) {
    if (b.type !== "INCOME" && b.type !== "EXPENSE") continue;
    const debitMinusCredit = b.debit - b.credit;
    if (debitMinusCredit === 0n) continue;
    // Income is normally a credit balance and adds to profit; expenses are debits and take away.
    profit -= debitMinusCredit;
    lines.push(
      debitMinusCredit > 0n
        ? { accountId: b.accountId, locationId: null, debit: 0n, credit: debitMinusCredit, memo: "Year-end close" }
        : { accountId: b.accountId, locationId: null, debit: -debitMinusCredit, credit: 0n, memo: "Year-end close" },
    );
  }
  if (profit !== 0n) {
    lines.push(
      profit > 0n
        ? { accountId: retainedEarningsId, locationId: null, debit: 0n, credit: profit, memo: "Profit for the year" }
        : { accountId: retainedEarningsId, locationId: null, debit: -profit, credit: 0n, memo: "Loss for the year" },
    );
  }
  return { lines, profit };
}

/** Last day of a calendar year, as stored in the database (midnight UTC). */
export function yearEndDate(year: number): Date {
  return new Date(Date.UTC(year, 11, 31));
}

/**
 * The next year that can be closed: the one after the last close (or the first year with
 * entries), and only once it has fully ended. Null when there is nothing to close yet.
 */
export function nextYearToClose(input: {
  closedThrough: Date | null;
  firstEntryDate: Date | null;
  today: Date;
}): number | null {
  const start = input.closedThrough
    ? input.closedThrough.getUTCFullYear() + 1
    : input.firstEntryDate
      ? input.firstEntryDate.getUTCFullYear()
      : null;
  if (start === null) return null;
  return yearEndDate(start) < startOfDay(input.today) ? start : null;
}

/** Whether an entry on this date would fall in a closed year. */
export function isInClosedPeriod(date: Date, closedThrough: Date | null): boolean {
  return closedThrough !== null && date.getTime() <= closedThrough.getTime();
}

function startOfDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Database filter for profit & loss figures: leaves out closing entries and the reversals
 * made when a close is reopened, so sales and costs show as they happened.
 */
export const notClosingEntry = {
  NOT: [{ kind: "YEAR_END_CLOSE" as const }, { reverses: { is: { kind: "YEAR_END_CLOSE" as const } } }],
};
