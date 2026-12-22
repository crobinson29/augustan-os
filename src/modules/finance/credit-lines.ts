/**
 * Lines of credit (Loans → Lines of credit): draws add to what's owed, repayments take from it,
 * interest from the lender's statement is paid from the bank or added to the balance. Pure rules;
 * the database side is in credit-line-data.ts. Amounts in cents.
 */
import { monthInterest } from "./loans";

export type CreditKind = "DRAW" | "REPAYMENT" | "INTEREST";
export type CreditActivity = { kind: CreditKind; amount: bigint; toBalance: boolean };

/** What's owed: the balance when tracking started, plus draws and interest added, less repayments. */
export function creditBalance(start: bigint, activity: readonly CreditActivity[]): bigint {
  return activity.reduce((b, a) => (a.kind === "DRAW" || (a.kind === "INTEREST" && a.toBalance) ? b + a.amount : a.kind === "REPAYMENT" ? b - a.amount : b), start);
}

/** Why a draw, repayment or interest line can't be recorded; null when it can. */
export function activityProblem(p: { kind: CreditKind; amount: bigint; balance: bigint; limit: bigint; date: string; startDate: string; today: string; toBalance: boolean }): string | null {
  if (p.amount <= 0n) return "Enter the amount.";
  if (p.date > p.today) return "The date can't be in the future.";
  if (p.date < p.startDate) return `Tracking of this line starts ${p.startDate}; date it on or after that.`;
  if (p.kind === "DRAW" && p.balance + p.amount > p.limit) return "That draw would go over the credit limit.";
  if (p.kind === "REPAYMENT" && p.amount > p.balance) return "That's more than is owed on the line.";
  if (p.kind === "INTEREST" && p.toBalance && p.balance + p.amount > p.limit) return "Adding that interest would go over the credit limit.";
  return null;
}

export type CreditAccounts = { line: string; interest: string; bank: string };

/** The entry for one line of activity. */
export function activityLines(kind: CreditKind, amount: bigint, toBalance: boolean, a: CreditAccounts, memo: string) {
  const dr = (accountId: string) => ({ accountId, debit: amount, credit: 0n, memo, locationId: null });
  const cr = (accountId: string) => ({ accountId, debit: 0n, credit: amount, memo, locationId: null });
  if (kind === "DRAW") return [dr(a.bank), cr(a.line)];
  if (kind === "REPAYMENT") return [dr(a.line), cr(a.bank)];
  return [dr(a.interest), cr(toBalance ? a.line : a.bank)];
}

/** About a month's interest at this balance (null without a rate). */
export function interestEstimate(balance: bigint, rateMilli: number | null): bigint | null {
  if (rateMilli === null || balance <= 0n) return rateMilli === null ? null : 0n;
  return monthInterest(balance, rateMilli);
}

/** What can still be drawn. */
export function available(limit: bigint, balance: bigint): bigint {
  return limit > balance ? limit - balance : 0n;
}
