/**
 * Saving ("posting") journal entries to the database. Every entry, whether typed in a
 * form, imported or created by the demo seed, goes through postEntry, so the rules
 * below apply to all of them.
 */
import type { Prisma } from "@/generated/prisma/client";
import type { EntryKind, EntrySource } from "@/generated/prisma/enums";
import { recordAudit } from "@/lib/audit";
import { sameEntry, whyNotEditable } from "./corrections";
import { checkBalanced, formatEntryNumber, reverseLines, type LineDraft } from "./journal";
import { openingLines, RETAINED_EARNINGS_CODE, type OpeningBalance } from "./opening-balances";
import { closingLines, isInClosedPeriod, yearEndDate } from "./year-end";
import { RECONCILED_MESSAGE } from "./reconcile";

export class PostingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PostingError";
  }
}

export type PostEntryInput = {
  organizationId: string;
  entityId: string;
  date: Date;
  memo: string;
  kind: EntryKind;
  source?: EntrySource;
  lines: readonly LineDraft[];
  actorId: string | null;
  reversesId?: string;
  /** Set on the new version of an edited entry: the entry it replaces. */
  correctsId?: string;
  /** Fingerprint of an imported row; an entry with the same one is never saved twice. */
  externalRef?: string;
  /** Only for undoing a year-end close: allowed inside a closed month (see month-close.ts). */
  ignoreMonthLock?: boolean;
};

/** Checks every rule, numbers the entry, saves it with its lines, and audits it. */
export async function postEntry(tx: Prisma.TransactionClient, input: PostEntryInput) {
  const memo = input.memo.trim().replace(/\s+/g, " ");
  if (memo.length < 2 || memo.length > 200) {
    throw new PostingError("The description must be between 2 and 200 characters.");
  }
  const balanceError = checkBalanced(input.lines);
  if (balanceError) throw new PostingError(balanceError);

  const entity = await tx.entity.findFirst({
    where: { id: input.entityId, organizationId: input.organizationId },
    select: { id: true, currency: true, booksClosedThrough: true, monthsClosedThrough: true },
  });
  if (!entity) throw new PostingError("Company not found.");
  if (isInClosedPeriod(input.date, entity.booksClosedThrough)) {
    const through = entity.booksClosedThrough!.toISOString().slice(0, 10);
    throw new PostingError(
      `The books are closed through ${through}. Use a later date, or reopen that year first (Chart of accounts → Year-end close).`,
    );
  }
  // A closed month locks everything up to its last day. A year-end close (which changes no
  // profit figure) may still be recorded or undone inside it.
  if (input.kind !== "YEAR_END_CLOSE" && !input.ignoreMonthLock && isInClosedPeriod(input.date, entity.monthsClosedThrough)) {
    const through = entity.monthsClosedThrough!.toISOString().slice(0, 10);
    throw new PostingError(
      `The books are closed through ${through}. Use a later date, or reopen that month first (Chart of accounts → Month-end close).`,
    );
  }

  // Every account and location must belong to this company and be in use.
  const accountIds = [...new Set(input.lines.map((l) => l.accountId))];
  const accounts = await tx.ledgerAccount.findMany({
    where: { id: { in: accountIds }, entityId: entity.id },
    select: { id: true, archivedAt: true },
  });
  if (accounts.length !== accountIds.length) throw new PostingError("Account not found.");
  if (input.kind !== "REVERSAL" && accounts.some((a) => a.archivedAt)) {
    throw new PostingError("One of the accounts is archived.");
  }
  const locationIds = [
    ...new Set(input.lines.map((l) => l.locationId).filter((id): id is string => id !== null)),
  ];
  if (locationIds.length > 0) {
    const locations = await tx.location.count({
      where: { id: { in: locationIds }, entityId: entity.id },
    });
    if (locations !== locationIds.length) throw new PostingError("Location not found.");
  }

  // Number entries 1, 2, 3… per company. The lock makes two people saving at the same
  // moment wait for each other instead of getting the same number.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${entity.id}))`;
  const last = await tx.journalEntry.aggregate({
    where: { entityId: entity.id },
    _max: { number: true },
  });
  const number = (last._max.number ?? 0) + 1;

  const entry = await tx.journalEntry.create({
    data: {
      entityId: entity.id,
      number,
      date: input.date,
      memo,
      kind: input.kind,
      source: input.source ?? "MANUAL",
      currency: entity.currency,
      reversesId: input.reversesId ?? null,
      correctsId: input.correctsId ?? null,
      externalRef: input.externalRef ?? null,
      createdById: input.actorId,
      lines: {
        create: input.lines.map((l, position) => ({
          accountId: l.accountId,
          locationId: l.locationId,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo ?? null,
          position,
        })),
      },
    },
  });

  await recordAudit(tx, {
    organizationId: input.organizationId,
    actorId: input.actorId,
    action: "create",
    objectType: "JournalEntry",
    objectId: entry.id,
    after: {
      number: formatEntryNumber(number),
      date: entry.date.toISOString().slice(0, 10),
      memo,
      kind: entry.kind,
      lines: input.lines.map((l) => ({
        accountId: l.accountId,
        locationId: l.locationId,
        debit: l.debit.toString(),
        credit: l.credit.toString(),
      })),
    },
  });

  return entry;
}

/**
 * Cancels an entry by posting its exact opposite. The original stays in the books, so
 * the history shows both what happened and that it was undone.
 */
export async function reverseEntry(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    entryId: string;
    date: Date;
    actorId: string | null;
    /** Opening balances are only replaced from their own page, never reversed alone. */
    allowOpening?: boolean;
    /** Year-end closes are only undone by reopening the year. */
    allowClose?: boolean;
    /** Invoice, bill and payment entries are only undone from the invoice or bill; payroll entries by voiding the pay run. */
    allowDocument?: boolean;
    /** The reversal is part of an edit (see correctEntry): said in its description. */
    forCorrection?: boolean;
  },
) {
  const original = await tx.journalEntry.findFirst({
    where: { id: input.entryId, entity: { organizationId: input.organizationId } },
    include: { lines: { orderBy: { position: "asc" } }, reversedBy: { select: { id: true } } },
  });
  if (!original) throw new PostingError("Entry not found.");
  if (original.kind === "REVERSAL") throw new PostingError("A reversal can't be reversed.");
  if (original.kind === "OPENING_BALANCE" && !input.allowOpening) {
    throw new PostingError("Change opening balances on the Opening balances page.");
  }
  if (original.kind === "YEAR_END_CLOSE" && !input.allowClose) {
    throw new PostingError("Undo a year-end close by reopening the year (Chart of accounts → Year-end close).");
  }
  if ((original.kind === "INVOICE" || original.kind === "BILL" || original.kind === "PAYMENT") && !input.allowDocument) {
    throw new PostingError("Change this from its invoice or bill (void it, or undo the payment).");
  }
  if (original.kind === "INVENTORY" && !input.allowDocument) {
    throw new PostingError("This records an inventory count. To undo it, reopen the count (Inventory → Counts).");
  }
  if (original.kind === "LOAN_PAYMENT" && !input.allowDocument) {
    throw new PostingError("This records a loan payment. To undo it, use Undo on the loan (Finance → Loans).");
  }
  if (original.kind === "DEPRECIATION" && !input.allowDocument) {
    throw new PostingError("This records depreciation. To undo it, use Undo on Fixed assets (Finance → Fixed assets).");
  }
  if (original.kind === "STOCK_TRANSFER" && !input.allowDocument) {
    throw new PostingError("This records stock moved between shops. To undo it, use Undo on Inventory → Waste & transfers.");
  }
  if (original.kind === "ASSET_DISPOSAL" && !input.allowDocument) {
    throw new PostingError("This records selling or scrapping an asset. To undo it, use Undo on the asset (Finance → Fixed assets).");
  }
  if (original.kind === "ASSET_TRANSFER" && !input.allowDocument) {
    throw new PostingError("This records an asset moved between shops. To undo it, use Undo on the asset (Finance → Fixed assets).");
  }
  if (original.kind === "SALES_TAX_PAYMENT" && !input.allowDocument) {
    throw new PostingError("This records a sales tax payment. To undo it, use Undo on Sales tax (Finance → Sales tax).");
  }
  if (original.kind === "ACH_RETURN" && !input.allowDocument) {
    throw new PostingError("This records a payment the bank sent back. To undo it, use Undo on Bank → Returned payments.");
  }
  if (original.kind === "PAYROLL" && !input.allowDocument) {
    throw new PostingError("This records a pay run. To undo it, void the pay run (Payroll → Pay runs).");
  }
  if (original.reversedBy) throw new PostingError("This entry has already been reversed.");
  // Lines matched to a finished bank statement stay as they are (edits reverse first, so this
  // covers editing too, and voiding pay runs or undoing payments).
  const cleared = await tx.reconciliationLine.findFirst({
    where: { journalLine: { entryId: original.id }, reconciliation: { status: "FINISHED" } },
    select: { journalLineId: true },
  });
  if (cleared) throw new PostingError(RECONCILED_MESSAGE);
  // A reversal can't be dated before the entry it cancels.
  const date = input.date < original.date ? original.date : input.date;

  return postEntry(tx, {
    organizationId: input.organizationId,
    entityId: original.entityId,
    date,
    memo: (input.forCorrection
      ? `Edit of ${formatEntryNumber(original.number)} (cancels the original): ${original.memo}`
      : `Reversal of ${formatEntryNumber(original.number)}: ${original.memo}`
    ).slice(0, 200),
    kind: "REVERSAL",
    source: original.source,
    lines: reverseLines(original.lines),
    actorId: input.actorId,
    reversesId: original.id,
    ignoreMonthLock: original.kind === "YEAR_END_CLOSE" && input.allowClose === true,
  });
}

/**
 * Edits an entry the only way append-only books allow: reverses the original on its own
 * date (so that period's reports show the corrected figures) and saves the new version,
 * linked to the original with correctsId. Both steps happen in the caller's transaction,
 * so either both are saved or neither. Refuses entries edited elsewhere (invoices,
 * opening balances, year-end closes), ones already reversed or edited, and edits that
 * change nothing. Closed periods are refused by postEntry.
 */
export async function correctEntry(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; entryId: string; date: Date; memo: string; lines: readonly LineDraft[]; actorId: string | null },
) {
  const original = await tx.journalEntry.findFirst({
    where: { id: input.entryId, entity: { organizationId: input.organizationId } },
    include: { lines: { orderBy: { position: "asc" } }, reversedBy: { select: { id: true } }, correctedBy: { select: { id: true } } },
  });
  if (!original) throw new PostingError("Entry not found.");
  const why = whyNotEditable({ kind: original.kind, reversed: original.reversedBy !== null, corrected: original.correctedBy !== null });
  if (why) throw new PostingError(why);
  const before = { date: original.date.toISOString().slice(0, 10), memo: original.memo, lines: original.lines };
  const after = { date: input.date.toISOString().slice(0, 10), memo: input.memo, lines: input.lines };
  if (sameEntry(before, after)) throw new PostingError("Nothing changed.");

  const reversal = await reverseEntry(tx, {
    organizationId: input.organizationId,
    entryId: original.id,
    date: original.date,
    actorId: input.actorId,
    forCorrection: true,
  });
  const replacement = await postEntry(tx, {
    organizationId: input.organizationId,
    entityId: original.entityId,
    date: input.date,
    memo: input.memo,
    kind: original.kind,
    source: "MANUAL", // a person typed this version; "Edited from" shows where it came from
    lines: input.lines,
    actorId: input.actorId,
    correctsId: original.id,
  });
  await recordAudit(tx, {
    organizationId: input.organizationId,
    actorId: input.actorId,
    action: "correct",
    objectType: "JournalEntry",
    objectId: original.id,
    before: { number: formatEntryNumber(original.number), date: before.date, memo: original.memo },
    after: {
      replacedBy: formatEntryNumber(replacement.number),
      cancelledBy: formatEntryNumber(reversal.number),
      date: after.date,
      memo: replacement.memo,
    },
  });
  return { reversal, replacement };
}

/**
 * Sets a company's opening balances. If it already has some, they are reversed and the
 * new ones recorded, so the history shows every change. Balances are company-wide (no shop).
 */
export async function saveOpeningBalances(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    entityId: string;
    asOf: Date;
    balances: readonly OpeningBalance[];
    actorId: string | null;
    source?: EntrySource;
  },
) {
  const retained = await tx.ledgerAccount.findFirst({
    where: { entityId: input.entityId, code: RETAINED_EARNINGS_CODE },
    select: { id: true },
  });
  if (!retained) throw new PostingError(`This company needs account ${RETAINED_EARNINGS_CODE} Retained earnings.`);
  const { lines } = openingLines(input.balances, retained.id);

  const current = await tx.journalEntry.findFirst({
    where: { entityId: input.entityId, kind: "OPENING_BALANCE", reversedBy: null },
    select: { id: true },
  });
  if (current) {
    await reverseEntry(tx, {
      organizationId: input.organizationId,
      entryId: current.id,
      date: input.asOf,
      actorId: input.actorId,
      allowOpening: true,
    });
  }
  if (lines.length === 0) return null;
  const asOfText = input.asOf.toISOString().slice(0, 10);
  return postEntry(tx, {
    organizationId: input.organizationId,
    entityId: input.entityId,
    date: input.asOf,
    memo: `Opening balances as of ${asOfText}`,
    kind: "OPENING_BALANCE",
    source: input.source ?? "MANUAL",
    lines,
    actorId: input.actorId,
  });
}

/**
 * Closes a calendar year: posts the closing entry (dated December 31) and locks the books
 * through that day. Everything not closed before is included, so balances are cumulative.
 */
export async function closeYear(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; entityId: string; year: number; actorId: string | null },
) {
  const entity = await tx.entity.findFirst({
    where: { id: input.entityId, organizationId: input.organizationId },
    select: { id: true, booksClosedThrough: true },
  });
  if (!entity) throw new PostingError("Company not found.");
  const through = yearEndDate(input.year);
  if (entity.booksClosedThrough && entity.booksClosedThrough >= through) {
    throw new PostingError(`${input.year} is already closed.`);
  }
  const retained = await tx.ledgerAccount.findFirst({
    where: { entityId: entity.id, code: RETAINED_EARNINGS_CODE },
    select: { id: true },
  });
  if (!retained) throw new PostingError(`This company needs account ${RETAINED_EARNINGS_CODE} Retained earnings.`);

  const sums = await tx.journalLine.groupBy({
    by: ["accountId"],
    where: {
      entry: { entityId: entity.id, date: { lte: through } },
      account: { type: { in: ["INCOME", "EXPENSE"] } },
    },
    _sum: { debit: true, credit: true },
  });
  const accounts = await tx.ledgerAccount.findMany({
    where: { id: { in: sums.map((s) => s.accountId) } },
    select: { id: true, type: true, code: true },
  });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const balances = sums
    .map((s) => ({ s, a: byId.get(s.accountId)! }))
    .sort((x, y) => x.a.code.localeCompare(y.a.code))
    .map(({ s, a }) => ({ accountId: a.id, type: a.type, debit: s._sum.debit ?? 0n, credit: s._sum.credit ?? 0n }));
  const { lines, profit } = closingLines(balances, retained.id);

  const entry =
    lines.length > 0
      ? await postEntry(tx, {
          organizationId: input.organizationId,
          entityId: entity.id,
          date: through,
          memo: `Year-end close for ${input.year}`,
          kind: "YEAR_END_CLOSE",
          lines,
          actorId: input.actorId,
        })
      : null;
  const close = await tx.yearEndClose.create({
    data: { entityId: entity.id, closedThrough: through, entryId: entry?.id ?? null, profit, closedById: input.actorId },
  });
  await tx.entity.update({ where: { id: entity.id }, data: { booksClosedThrough: through } });
  await recordAudit(tx, {
    organizationId: input.organizationId,
    actorId: input.actorId,
    action: "close",
    objectType: "YearEndClose",
    objectId: close.id,
    after: { year: input.year, closedThrough: through.toISOString().slice(0, 10), profit: profit.toString() },
  });
  return { close, entry, profit };
}

/** Reopens the most recent year-end close: reverses its entry and unlocks that year. */
export async function reopenLatestClose(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; entityId: string; actorId: string | null },
) {
  const closes = await tx.yearEndClose.findMany({
    where: { entityId: input.entityId, reopenedAt: null, entity: { organizationId: input.organizationId } },
    orderBy: { closedThrough: "desc" },
    take: 2,
  });
  const latest = closes[0];
  if (!latest) throw new PostingError("There is no year-end close to reopen.");
  // Unlock first, so the reversal (dated on the closing day) is allowed.
  await tx.entity.update({
    where: { id: input.entityId },
    data: { booksClosedThrough: closes[1]?.closedThrough ?? null },
  });
  if (latest.entryId) {
    await reverseEntry(tx, {
      organizationId: input.organizationId,
      entryId: latest.entryId,
      date: latest.closedThrough,
      actorId: input.actorId,
      allowClose: true,
    });
  }
  await tx.yearEndClose.update({
    where: { id: latest.id },
    data: { reopenedAt: new Date(), reopenedById: input.actorId },
  });
  await recordAudit(tx, {
    organizationId: input.organizationId,
    actorId: input.actorId,
    action: "reopen",
    objectType: "YearEndClose",
    objectId: latest.id,
    before: { closedThrough: latest.closedThrough.toISOString().slice(0, 10) },
  });
  return latest;
}
