/**
 * Bank reconciliation: ticking off a bank or card account's lines against a statement until
 * the books agree with the statement's ending balance. Pure (no database), tested in
 * tests/reconcile.test.ts; the pages are under /bank/reconcile.
 *
 * Amounts are as people read them (see naturalBalance): money in a bank account, or what is
 * owed on a card. A line's amount is what it adds to that.
 */
import { parseMoney } from "@/lib/money";
import { naturalBalance, type BankAccountKind } from "./bank";

export type RecLine = {
  id: string;
  date: string;
  debit: bigint;
  credit: bigint;
  /** The entry's source and ref, to tick lines that came from this account's statement file. */
  source?: string;
  externalRef?: string | null;
};

/** What one line adds to the balance as people read it. */
export function recAmount(kind: BankAccountKind, line: Pick<RecLine, "debit" | "credit">): bigint {
  return naturalBalance(kind, line.debit - line.credit);
}

export type RecTotals = {
  /** The last finished statement's ending balance (0 for the first reconciliation). */
  beginning: bigint;
  /** Ticked lines that add to the balance (deposits; card charges). */
  clearedIn: bigint;
  /** Ticked lines that take away from it (payments; card payments), as a positive amount. */
  clearedOut: bigint;
  /** beginning + ticked lines. */
  cleared: bigint;
  statement: bigint;
  /** statement − cleared: must be zero to finish. */
  difference: bigint;
  ticked: number;
  notTicked: number;
};

export function recTotals(input: {
  kind: BankAccountKind;
  beginning: bigint;
  statement: bigint;
  lines: Pick<RecLine, "id" | "debit" | "credit">[];
  ticked: ReadonlySet<string>;
}): RecTotals {
  let clearedIn = 0n;
  let clearedOut = 0n;
  let ticked = 0;
  for (const l of input.lines) {
    if (!input.ticked.has(l.id)) continue;
    ticked += 1;
    const a = recAmount(input.kind, l);
    if (a >= 0n) clearedIn += a;
    else clearedOut -= a;
  }
  const cleared = input.beginning + clearedIn - clearedOut;
  return {
    beginning: input.beginning,
    clearedIn,
    clearedOut,
    cleared,
    statement: input.statement,
    difference: input.statement - cleared,
    ticked,
    notTicked: input.lines.length - ticked,
  };
}

/**
 * Lines to tick for you when a reconciliation starts: those imported from this account's own
 * statement file (bank CSV / OFX refs are saved as "<accountId>:…"), dated on or before the
 * statement date. Everything else is ticked by hand.
 */
export function autoTicked(lines: RecLine[], accountId: string, statementDate: string): Set<string> {
  return new Set(
    lines
      .filter((l) => l.source === "BANK_IMPORT" && l.externalRef?.startsWith(`${accountId}:`) && l.date <= statementDate)
      .map((l) => l.id),
  );
}

/**
 * The statement typed in to start a reconciliation: its last day and ending balance.
 * `lastFinished` is the previous finished statement's date (the new one must be later),
 * `today` the latest allowed date.
 */
export function readStatement(
  text: { date: string; balance: string },
  context: { lastFinished: string | null; today: string; currency: string },
): { date: string; balance: bigint } | { error: string } {
  const date = text.date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    return { error: "Choose the statement's last day." };
  }
  if (date > context.today) return { error: "The statement's last day can't be in the future." };
  if (context.lastFinished && date <= context.lastFinished) {
    return { error: `This account is reconciled through ${context.lastFinished}: choose a later statement.` };
  }
  const raw = text.balance.trim().replace(/^\$/, "").replace(/^\((.*)\)$/, "-$1");
  if (raw === "") return { error: "Type the statement's ending balance." };
  try {
    return { date, balance: parseMoney(raw, context.currency).amount };
  } catch {
    return { error: `"${text.balance}" isn't an amount, e.g. 12,345.67.` };
  }
}

/** Why a reconciliation can't be finished, or null. */
export function whyNotFinish(totals: RecTotals): string | null {
  if (totals.difference !== 0n) return "The books and the statement don't agree yet: the difference must be $0.00.";
  return null;
}

/** Only the newest finished reconciliation of an account can be undone (later ones build on it). */
export function whyNotUndo(rec: { status: string; statementDate: string }, newestFinished: string | null): string | null {
  if (rec.status !== "FINISHED") return "Only a finished reconciliation can be undone.";
  if (newestFinished && rec.statementDate < newestFinished) {
    return `Undo the newer reconciliation (${newestFinished}) first.`;
  }
  return null;
}

/** For the transaction pages: a line in a finished reconciliation can't be edited or reversed. */
export const RECONCILED_MESSAGE =
  "This transaction is in a finished bank reconciliation. Undo that reconciliation first (Bank → Reconcile), then change it.";
