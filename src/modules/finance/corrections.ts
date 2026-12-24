/**
 * Editing a transaction. The books are append-only, so an edit is recorded as a
 * correction: the original is reversed (cancelled) and a new entry with the changes is
 * saved, linked to it (post-entry.ts → correctEntry). This file is the pure part: reading
 * what was typed, spotting "nothing changed" and describing what did. No database code.
 */
import type { EntryKind } from "@/generated/prisma/enums";
import { MoneyError, parseMoney } from "@/lib/money";
import type { LineDraft } from "./journal";

/** Entries that are edited elsewhere (or not at all) and so can't be edited here. */
export const notEditableKinds: readonly EntryKind[] = ["REVERSAL", "OPENING_BALANCE", "YEAR_END_CLOSE", "INVOICE", "BILL", "PAYMENT", "PAYROLL", "INVENTORY", "LOAN_PAYMENT", "SALES_TAX_PAYMENT", "DEPRECIATION", "ASSET_DISPOSAL", "ASSET_TRANSFER", "STOCK_TRANSFER", "ACH_RETURN"];

/** Why an entry can't be edited, or null when it can. */
export function whyNotEditable(entry: { kind: EntryKind; reversed: boolean; corrected: boolean }): string | null {
  if (entry.corrected) return "This transaction was edited: edit the newest version instead.";
  if (entry.reversed) return "This transaction was reversed, so there's nothing to edit.";
  switch (entry.kind) {
    case "REVERSAL":
      return "A reversal can't be edited. Edit the transaction it cancels instead.";
    case "OPENING_BALANCE":
      return "Change opening balances on the Opening balances page.";
    case "YEAR_END_CLOSE":
      return "A year-end close is undone by reopening the year.";
    case "INVOICE":
    case "BILL":
    case "PAYMENT":
      return "Change this from its invoice or bill.";
    case "PAYROLL":
      return "This records a pay run. To undo it, void the pay run (Payroll → Pay runs).";
    case "INVENTORY":
      return "This records an inventory count. To undo it, reopen the count (Inventory → Counts).";
    case "LOAN_PAYMENT":
      return "This records a loan payment. To undo it, use Undo on the loan (Finance → Loans).";
    case "DEPRECIATION":
      return "This records depreciation. To undo it, use Undo on Fixed assets (Finance → Fixed assets).";
    case "ASSET_DISPOSAL":
      return "This records selling or scrapping an asset. To undo it, use Undo on the asset (Finance → Fixed assets).";
    case "ASSET_TRANSFER":
      return "This records an asset moved between shops. To undo it, use Undo on the asset (Finance → Fixed assets).";
    case "STOCK_TRANSFER":
      return "This records stock moved between shops. To undo it, use Undo on Inventory → Waste & transfers.";
    case "SALES_TAX_PAYMENT":
      return "This records a sales tax payment. To undo it, use Undo on Sales tax (Finance → Sales tax).";
    case "ACH_RETURN":
      return "This records a payment the bank sent back. To undo it, use Undo on Bank → Returned payments.";
    default:
      return null;
  }
}

/** The simple kinds, edited with the same boxes they were recorded with. */
export type SimpleKind = "MONEY_IN" | "MONEY_OUT" | "TRANSFER";
export type SimpleValues = { accountA: string; accountB: string; amount: bigint; locationId: string | null };

/**
 * Reads a simple entry's two lines back into the form's boxes (see journal.ts):
 * money in = Dr deposited to (A) / Cr category (B); money out = Dr category (B) / Cr paid
 * from (A); transfer = Dr to (B) / Cr from (A). Null when the lines don't have that shape
 * (then the entry is edited line by line).
 */
export function simpleValues(kind: EntryKind, lines: readonly LineDraft[]): SimpleValues | null {
  if (kind !== "MONEY_IN" && kind !== "MONEY_OUT" && kind !== "TRANSFER") return null;
  if (lines.length !== 2) return null;
  const debit = lines.find((l) => l.debit > 0n);
  const credit = lines.find((l) => l.credit > 0n);
  if (!debit || !credit || debit.debit !== credit.credit || debit.locationId !== credit.locationId) return null;
  const amount = debit.debit;
  const locationId = debit.locationId;
  return kind === "MONEY_IN"
    ? { accountA: debit.accountId, accountB: credit.accountId, amount, locationId }
    : { accountA: credit.accountId, accountB: debit.accountId, amount, locationId };
}

/** One row of the line editor, as typed. */
export type LineRow = { accountId: string; locationId: string; debit: string; credit: string };

/**
 * Turns the line editor's rows into journal lines. Empty rows are skipped; each other row
 * needs an account and an amount in exactly one of debit or credit. Balance is checked
 * later by postEntry. Returns an error in plain words instead of throwing.
 */
export function readLineRows(rows: readonly LineRow[], currency: string): LineDraft[] | { error: string } {
  const lines: LineDraft[] = [];
  for (const [i, row] of rows.entries()) {
    const debitText = row.debit.trim();
    const creditText = row.credit.trim();
    if (!row.accountId && !debitText && !creditText) continue;
    const which = `Line ${i + 1}`;
    if (!row.accountId) return { error: `${which}: choose an account.` };
    let debit = 0n;
    let credit = 0n;
    try {
      if (debitText) debit = parseMoney(debitText, currency).amount;
      if (creditText) credit = parseMoney(creditText, currency).amount;
    } catch (error) {
      if (error instanceof MoneyError) return { error: `${which}: enter amounts as numbers, e.g. 1250.50.` };
      throw error;
    }
    if (debit < 0n || credit < 0n) return { error: `${which}: amounts can't be negative. Use the other column instead.` };
    if ((debit > 0n) === (credit > 0n)) return { error: `${which}: enter an amount in either debit or credit, not both.` };
    lines.push({ accountId: row.accountId, locationId: row.locationId || null, debit, credit });
  }
  if (lines.length < 2) return { error: "A transaction needs at least two lines." };
  return lines;
}

export type EntryVersion = { date: string; memo: string; lines: readonly LineDraft[] };

const lineKey = (l: LineDraft) => `${l.accountId}|${l.locationId ?? ""}|${l.debit}|${l.credit}`;

/** True when nothing that matters changed: same date, description and lines (in any order). */
export function sameEntry(a: EntryVersion, b: EntryVersion): boolean {
  const keys = (v: EntryVersion) => v.lines.map(lineKey).sort().join(";");
  return a.date === b.date && a.memo.trim().replace(/\s+/g, " ") === b.memo.trim().replace(/\s+/g, " ") && keys(a) === keys(b);
}

/**
 * What changed between two versions, in plain words, e.g. "Amount: $120.00 → $125.00".
 * `accountName` and `shopName` turn ids into names; `fmt` formats cents.
 */
export function describeChanges(
  before: EntryVersion,
  after: EntryVersion,
  names: { accountName: (id: string) => string; shopName: (id: string | null) => string; fmt: (cents: bigint) => string },
): string[] {
  const changes: string[] = [];
  if (before.date !== after.date) changes.push(`Date: ${before.date} → ${after.date}`);
  if (before.memo.trim() !== after.memo.trim()) changes.push(`Description: “${before.memo.trim()}” → “${after.memo.trim()}”`);

  // Two-line entries read best as one amount, two accounts and a shop.
  if (before.lines.length === 2 && after.lines.length === 2) {
    const side = (lines: readonly LineDraft[], debit: boolean) => lines.find((l) => (debit ? l.debit > 0n : l.credit > 0n));
    const [bd, bc, ad, ac] = [side(before.lines, true), side(before.lines, false), side(after.lines, true), side(after.lines, false)];
    if (bd && bc && ad && ac && bd.debit === bc.credit && ad.debit === ac.credit) {
      if (bd.debit !== ad.debit) changes.push(`Amount: ${names.fmt(bd.debit)} → ${names.fmt(ad.debit)}`);
      if (bd.accountId !== ad.accountId) changes.push(`Debit account: ${names.accountName(bd.accountId)} → ${names.accountName(ad.accountId)}`);
      if (bc.accountId !== ac.accountId) changes.push(`Credit account: ${names.accountName(bc.accountId)} → ${names.accountName(ac.accountId)}`);
      const shops = (d: LineDraft, c: LineDraft) => [...new Set([d.locationId, c.locationId])].map(names.shopName).join(", ");
      if (shops(bd, bc) !== shops(ad, ac)) changes.push(`Shop: ${shops(bd, bc)} → ${shops(ad, ac)}`);
      return changes;
    }
  }

  // Otherwise line by line: which lines went and which came.
  const describe = (l: LineDraft) =>
    `${names.accountName(l.accountId)}${l.locationId ? ` (${names.shopName(l.locationId)})` : ""} ${l.debit > 0n ? `debit ${names.fmt(l.debit)}` : `credit ${names.fmt(l.credit)}`}`;
  const remaining = after.lines.map(lineKey);
  const removed: LineDraft[] = [];
  for (const l of before.lines) {
    const at = remaining.indexOf(lineKey(l));
    if (at >= 0) remaining.splice(at, 1);
    else removed.push(l);
  }
  const kept = before.lines.map(lineKey);
  const added = after.lines.filter((l) => {
    const at = kept.indexOf(lineKey(l));
    if (at >= 0) {
      kept.splice(at, 1);
      return false;
    }
    return true;
  });
  for (const l of removed) changes.push(`Removed: ${describe(l)}`);
  for (const l of added) changes.push(`Added: ${describe(l)}`);
  return changes;
}
