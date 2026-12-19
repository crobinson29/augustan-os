"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { parseImportAmount } from "@/modules/finance/imports";
import { parseEntryDate } from "@/modules/finance/journal";
import {
  balanceSheetTypes,
  matchTrialBalanceRow,
  parseTrialBalance,
  RETAINED_EARNINGS_CODE,
  type OpeningBalance,
} from "@/modules/finance/opening-balances";
import { PostingError, saveOpeningBalances } from "@/modules/finance/post-entry";

export type SaveState = { error?: string; saved?: string };

/** Saves the typed-in balances as the company's opening balances. Admins and owners. */
export async function saveOpening(_prev: SaveState, form: FormData): Promise<SaveState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id },
    include: {
      accounts: { where: { type: { in: balanceSheetTypes } }, select: { id: true, code: true, name: true, type: true } },
    },
  });
  if (!entity) return { error: "Company not found." };
  const asOf = parseEntryDate(String(form.get("asOf") ?? ""));
  if (!asOf) return { error: "Enter the date the balances are from." };

  const balances: OpeningBalance[] = [];
  for (const account of entity.accounts) {
    if (account.code === RETAINED_EARNINGS_CODE) continue;
    const text = String(form.get(`amount_${account.id}`) ?? "");
    const amount = parseImportAmount(text, entity.currency);
    if (amount === null) return { error: `${account.code} ${account.name}: enter the amount as a number, e.g. 1250.50.` };
    if (amount !== 0n) balances.push({ accountId: account.id, type: account.type, amount });
  }

  try {
    const entry = await db.$transaction((tx) =>
      saveOpeningBalances(tx, {
        organizationId: ctx.organization.id,
        entityId: entity.id,
        asOf,
        balances,
        actorId: ctx.user.id,
      }),
    );
    refresh();
    return {
      saved: entry
        ? `Saved opening balances as of ${String(form.get("asOf"))}.`
        : "Cleared the opening balances.",
    };
  } catch (error) {
    if (error instanceof PostingError) return { error: error.message };
    throw error;
  }
}

export type TrialBalanceState = {
  error?: string;
  problems?: string[];
  asOf?: string | null;
  /** Account id → amount in the account's natural direction, as text. */
  values?: Record<string, string>;
  /** Rows that matched an Augustan account, for showing what was filled in. */
  matched?: { name: string; account: string }[];
  /** Rows with no matching account: debit minus credit, as text (cents). */
  unmatched?: { name: string; debitMinusCredit: string }[];
  /** Profit or loss in the file's income and expense rows (folded into retained earnings). */
  profitInFile?: string;
};

/** Reads a QuickBooks trial balance and works out the amount for each Augustan account. */
export async function readTrialBalance(_prev: TrialBalanceState, form: FormData): Promise<TrialBalanceState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id },
    include: { accounts: { select: { id: true, code: true, name: true, type: true } } },
  });
  if (!entity) return { error: "Company not found." };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose the trial balance CSV file." };
  if (file.size > 900_000) return { error: "That file is too big for a trial balance." };

  const parsed = parseTrialBalance(await file.text(), entity.currency);
  if ("error" in parsed) return { error: parsed.error };

  const totals = new Map<string, bigint>();
  const matched: TrialBalanceState["matched"] = [];
  const unmatched: TrialBalanceState["unmatched"] = [];
  let profit = 0n;
  for (const row of parsed.rows) {
    const account = matchTrialBalanceRow(row, entity.accounts);
    if (!account) {
      unmatched.push({ name: row.name, debitMinusCredit: row.debitMinusCredit.toString() });
      continue;
    }
    if (account.type === "INCOME" || account.type === "EXPENSE") {
      profit -= row.debitMinusCredit;
      continue;
    }
    if (account.code === RETAINED_EARNINGS_CODE) continue; // worked out, not copied
    const natural = account.type === "ASSET" ? row.debitMinusCredit : -row.debitMinusCredit;
    totals.set(account.id, (totals.get(account.id) ?? 0n) + natural);
    matched.push({ name: row.name, account: `${account.code} ${account.name}` });
  }
  return {
    asOf: parsed.asOf,
    problems: parsed.problems,
    values: Object.fromEntries([...totals].map(([id, v]) => [id, v.toString()])),
    matched,
    unmatched,
    profitInFile: profit.toString(),
  };
}
