/**
 * Opening balances: what each account held on the day before Augustan takes over the books,
 * e.g. the last day in QuickBooks. They become one balanced entry; whatever is needed to
 * balance it goes to retained earnings (the profit the business built up before).
 * Pure functions, tested in tests/opening-balances.test.ts.
 */
import type { AccountType } from "@/generated/prisma/enums";
import { findColumn, parseCsv } from "@/lib/csv";
import { parseImportAmount } from "./imports";
import type { LineDraft } from "./journal";

export const RETAINED_EARNINGS_CODE = "3900";

/** Account kinds that carry a balance from one year to the next. */
export const balanceSheetTypes: AccountType[] = ["ASSET", "LIABILITY", "EQUITY"];

export type OpeningBalance = {
  accountId: string;
  type: AccountType;
  /** In the account's natural direction: what an asset holds, what a liability owes. */
  amount: bigint;
};

/**
 * One line per non-zero balance, plus the balancing line on retained earnings.
 * A negative amount (e.g. accumulated depreciation, an overdrawn bank) flips the side.
 * Returns the lines and the retained earnings figure (positive = past profits).
 */
export function openingLines(
  balances: readonly OpeningBalance[],
  retainedEarningsId: string,
): { lines: LineDraft[]; retainedEarnings: bigint } {
  const lines: LineDraft[] = [];
  for (const b of balances) {
    if (b.amount === 0n || b.accountId === retainedEarningsId) continue;
    // Assets go up with a debit; liabilities and equity with a credit.
    const debitSide = b.type === "ASSET" ? b.amount > 0n : b.amount < 0n;
    const value = b.amount < 0n ? -b.amount : b.amount;
    lines.push({
      accountId: b.accountId,
      locationId: null,
      debit: debitSide ? value : 0n,
      credit: debitSide ? 0n : value,
    });
  }
  const debits = lines.reduce((t, l) => t + l.debit, 0n);
  const credits = lines.reduce((t, l) => t + l.credit, 0n);
  // More owned than owed: the difference is profit kept in the business (a credit).
  const retainedEarnings = debits - credits;
  if (retainedEarnings !== 0n) {
    lines.push({
      accountId: retainedEarningsId,
      locationId: null,
      debit: retainedEarnings < 0n ? -retainedEarnings : 0n,
      credit: retainedEarnings > 0n ? retainedEarnings : 0n,
    });
  }
  return { lines, retainedEarnings };
}

// ─── QuickBooks trial balance ───────────────────────────────────────────────

export type TrialBalanceRow = {
  line: number;
  /** The account as QuickBooks wrote it, e.g. "1010 Checking" or "Bank Accounts:Checking". */
  name: string;
  /** Account number at the start of the name, if any. */
  code: string | null;
  /** Debit minus credit, in cents. */
  debitMinusCredit: bigint;
};

const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Finds "As of December 31, 2025" (or 12/31/2025) in the report's title rows. */
function findAsOf(cells: string[]): string | null {
  for (const cell of cells) {
    const words = /as of\s+([a-z]+)\s+(\d{1,2}),?\s+(\d{4})/i.exec(cell);
    if (words) {
      const m = months.indexOf(words[1].toLowerCase());
      if (m >= 0) return new Date(Date.UTC(Number(words[3]), m, Number(words[2]))).toISOString().slice(0, 10);
    }
    const slashes = /as of\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(cell);
    if (slashes) {
      return new Date(Date.UTC(Number(slashes[3]), Number(slashes[1]) - 1, Number(slashes[2]))).toISOString().slice(0, 10);
    }
  }
  return null;
}

/**
 * Reads a Trial Balance exported from QuickBooks as CSV (Reports → Trial Balance →
 * Export). It has a few title rows, a header with Debit and Credit, one row per account
 * and a TOTAL row. Returns the accounts and the "as of" date if the title has one.
 */
export function parseTrialBalance(
  text: string,
  currency: string,
): { rows: TrialBalanceRow[]; asOf: string | null; problems: string[] } | { error: string } {
  const table = parseCsv(text);
  const headerIndex = table.findIndex((r) => findColumn(r, ["debit"]) >= 0 && findColumn(r, ["credit"]) >= 0);
  if (headerIndex < 0) {
    return { error: "This doesn't look like a trial balance: no Debit and Credit columns were found." };
  }
  const header = table[headerIndex];
  const debitCol = findColumn(header, ["debit"]);
  const creditCol = findColumn(header, ["credit"]);
  const nameCol = header.findIndex((_, i) => i !== debitCol && i !== creditCol);
  // Title rows were split at commas ("October 31, 2026"), so join each back up.
  const asOf = findAsOf(table.slice(0, headerIndex).map((r) => r.join(", ")));

  const rows: TrialBalanceRow[] = [];
  const problems: string[] = [];
  table.slice(headerIndex + 1).forEach((cells, i) => {
    const line = headerIndex + i + 2;
    const name = (cells[nameCol] ?? "").replace(/\s+/g, " ").trim();
    if (!name || /^total\b/i.test(name)) return;
    const debit = parseImportAmount(cells[debitCol] ?? "", currency);
    const credit = parseImportAmount(cells[creditCol] ?? "", currency);
    if (debit === null || credit === null) {
      problems.push(`Row ${line} (${name}): couldn't read the amount.`);
      return;
    }
    // Title-only rows (a group heading with no amounts) and footers like "Accrual basis…".
    if (debit === 0n && credit === 0n) return;
    const code = /^(\d{4,6})\b/.exec(name)?.[1] ?? null;
    rows.push({ line, name, code, debitMinusCredit: debit - credit });
  });
  if (rows.length === 0) return { error: "No account balances were found in the file." };
  return { rows, asOf, problems };
}

/** The account name without its number or QuickBooks parent ("Bank Accounts:Checking" → "checking"). */
export function plainName(name: string): string {
  const last = name.split(":").pop() ?? name;
  return last
    .replace(/^\d{4,6}\s*[-·.]?\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Finds the Augustan account for a trial balance row: by number first, then by name. */
export function matchTrialBalanceRow<T extends { id: string; code: string; name: string }>(
  row: TrialBalanceRow,
  accounts: readonly T[],
): T | undefined {
  if (row.code) {
    const byCode = accounts.find((a) => a.code === row.code);
    if (byCode) return byCode;
  }
  const name = plainName(row.name);
  return accounts.find((a) => plainName(a.name) === name);
}
