/**
 * Bank reconciliation, database side (the rules are in reconcile.ts). Every function takes the
 * organization and only touches its own companies. Ticks are kept in reconciliation_lines;
 * the transactions themselves are never changed.
 */
import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { bankAccountKind, naturalBalance, type BankAccountKind } from "./bank";
import { autoTicked, readStatement, recTotals, whyNotFinish, whyNotUndo, type RecLine, type RecTotals } from "./reconcile";

const day = (d: Date) => d.toISOString().slice(0, 10);
const dayValue = (s: string) => new Date(`${s}T00:00:00Z`);

/** Bank, cash and card accounts of one company, with where each one's reconciling stands. */
export async function reconcilableAccounts(organizationId: string, entityId: string) {
  const accounts = await db.ledgerAccount.findMany({
    where: { entityId, entity: { organizationId }, archivedAt: null },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, type: true },
  });
  const usable = accounts.flatMap((a) => {
    const kind = bankAccountKind(a);
    return kind ? [{ ...a, kind }] : [];
  });
  const recs = await db.bankReconciliation.findMany({
    where: { accountId: { in: usable.map((a) => a.id) } },
    orderBy: { statementDate: "desc" },
    select: { id: true, accountId: true, statementDate: true, statementBalance: true, status: true, finishedAt: true },
  });
  return usable.map((a) => {
    const mine = recs.filter((r) => r.accountId === a.id);
    const finished = mine.filter((r) => r.status === "FINISHED");
    return {
      ...a,
      lastFinished: finished[0] ? { id: finished[0].id, date: day(finished[0].statementDate), balance: finished[0].statementBalance } : null,
      inProgress: mine.find((r) => r.status === "IN_PROGRESS") ?? null,
      history: finished.map((r) => ({ id: r.id, date: day(r.statementDate), balance: r.statementBalance, finishedAt: r.finishedAt })),
    };
  });
}

type Actor = { organizationId: string; userId: string; currency: string; today: string };

/** Starts a reconciliation for one account and statement, ticking lines that came from its statement file. */
export async function startReconciliation(
  actor: Actor,
  input: { accountId: string; date: string; balance: string },
): Promise<{ id: string } | { error: string }> {
  const account = await db.ledgerAccount.findFirst({
    where: { id: input.accountId, entity: { organizationId: actor.organizationId }, archivedAt: null },
    select: { id: true, entityId: true, code: true, type: true, name: true },
  });
  if (!account || !bankAccountKind(account)) return { error: "Choose a bank, cash or card account." };
  const open = await db.bankReconciliation.findFirst({ where: { accountId: account.id, status: "IN_PROGRESS" }, select: { id: true } });
  if (open) return { error: "This account already has a reconciliation in progress: carry on with that one, or discard it." };
  const last = await db.bankReconciliation.findFirst({
    where: { accountId: account.id, status: "FINISHED" },
    orderBy: { statementDate: "desc" },
    select: { statementDate: true },
  });
  const read = readStatement(
    { date: input.date, balance: input.balance },
    { lastFinished: last ? day(last.statementDate) : null, today: actor.today, currency: actor.currency },
  );
  if ("error" in read) return read;
  const lines = await openLines(account.id, read.date, null);
  const ticked = autoTicked(lines, account.id, read.date);
  const rec = await db.$transaction(async (tx) => {
    const created = await tx.bankReconciliation.create({
      data: {
        entityId: account.entityId,
        accountId: account.id,
        statementDate: dayValue(read.date),
        statementBalance: read.balance,
        startedById: actor.userId,
        lines: { create: [...ticked].map((journalLineId) => ({ journalLineId })) },
      },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.userId,
      action: "create",
      objectType: "BankReconciliation",
      objectId: created.id,
      after: { account: `${account.code} ${account.name}`, statementDate: read.date, statementBalance: read.balance.toString(), autoTicked: ticked.size },
    });
    return created;
  });
  return { id: rec.id };
}

/**
 * The lines that can be ticked in a reconciliation: on this account, dated on or before the
 * statement, and not ticked in any other reconciliation (`recId`'s own ticks are included).
 */
async function openLines(accountId: string, statementDate: string, recId: string | null) {
  const rows = await db.journalLine.findMany({
    where: {
      accountId,
      entry: { date: { lte: dayValue(statementDate) } },
      OR: [{ reconciled: null }, ...(recId ? [{ reconciled: { reconciliationId: recId } }] : [])],
    },
    orderBy: [{ entry: { date: "asc" } }, { entry: { number: "asc" } }, { position: "asc" }],
    select: {
      id: true,
      debit: true,
      credit: true,
      memo: true,
      entry: { select: { id: true, number: true, date: true, memo: true, source: true, externalRef: true } },
    },
  });
  return rows.map(
    (r): RecLine & { entryId: string; number: number; memo: string } => ({
      id: r.id,
      date: day(r.entry.date),
      debit: r.debit,
      credit: r.credit,
      source: r.entry.source,
      externalRef: r.entry.externalRef,
      entryId: r.entry.id,
      number: r.entry.number,
      memo: r.memo || r.entry.memo,
    }),
  );
}

/** One reconciliation with its lines and totals, or null when it isn't this organization's. */
export async function loadReconciliation(organizationId: string, id: string) {
  const rec = await db.bankReconciliation.findFirst({
    where: { id, entity: { organizationId } },
    include: {
      account: { select: { id: true, code: true, name: true, type: true } },
      entity: { select: { id: true, name: true, currency: true } },
      lines: { select: { journalLineId: true } },
    },
  });
  if (!rec) return null;
  const kind = bankAccountKind(rec.account) as BankAccountKind;
  const statementDate = day(rec.statementDate);
  const previous = await db.bankReconciliation.findFirst({
    where: { accountId: rec.accountId, status: "FINISHED", statementDate: { lt: rec.statementDate } },
    orderBy: { statementDate: "desc" },
    select: { statementDate: true, statementBalance: true },
  });
  const newest = await db.bankReconciliation.findFirst({
    where: { accountId: rec.accountId, status: "FINISHED" },
    orderBy: { statementDate: "desc" },
    select: { statementDate: true },
  });
  // A finished one shows exactly what it ticked; one in progress, everything still open too.
  const lines =
    rec.status === "FINISHED"
      ? (await openLines(rec.accountId, statementDate, rec.id)).filter((l) => rec.lines.some((t) => t.journalLineId === l.id))
      : await openLines(rec.accountId, statementDate, rec.id);
  const ticked = new Set(rec.lines.map((l) => l.journalLineId));
  const beginning = previous?.statementBalance ?? 0n;
  const totals: RecTotals = recTotals({ kind, beginning, statement: rec.statementBalance, lines, ticked });
  // The books' own balance on the statement date, for comparison.
  const sums = await db.journalLine.aggregate({
    where: { accountId: rec.accountId, entry: { date: { lte: rec.statementDate } } },
    _sum: { debit: true, credit: true },
  });
  const booksBalance = naturalBalance(kind, (sums._sum.debit ?? 0n) - (sums._sum.credit ?? 0n));
  return {
    rec: { ...rec, statementDate },
    kind,
    previousDate: previous ? day(previous.statementDate) : null,
    newestFinished: newest ? day(newest.statementDate) : null,
    lines,
    ticked,
    totals,
    booksBalance,
  };
}

/** Saves which lines are ticked (an in-progress reconciliation only). */
export async function saveTicks(actor: Actor, id: string, tickedIds: string[]): Promise<{ totals: RecTotals } | { error: string }> {
  const loaded = await loadReconciliation(actor.organizationId, id);
  if (!loaded) return { error: "Reconciliation not found." };
  if (loaded.rec.status !== "IN_PROGRESS") return { error: "This reconciliation is finished. Undo it to change it." };
  const allowed = new Set(loaded.lines.map((l) => l.id));
  const wanted = new Set(tickedIds.filter((t) => allowed.has(t)));
  await db.$transaction(async (tx) => {
    await tx.reconciliationLine.deleteMany({ where: { reconciliationId: id } });
    if (wanted.size) await tx.reconciliationLine.createMany({ data: [...wanted].map((journalLineId) => ({ reconciliationId: id, journalLineId })) });
  });
  return { totals: recTotals({ kind: loaded.kind, beginning: loaded.totals.beginning, statement: loaded.rec.statementBalance, lines: loaded.lines, ticked: wanted }) };
}

/** Saves the ticks and finishes, when the books agree with the statement to the cent. */
export async function finishReconciliation(actor: Actor, id: string, tickedIds: string[]): Promise<{ done: true } | { error: string }> {
  const saved = await saveTicks(actor, id, tickedIds);
  if ("error" in saved) return saved;
  const why = whyNotFinish(saved.totals);
  if (why) return { error: why };
  await db.$transaction(async (tx) => {
    const updated = await tx.bankReconciliation.updateMany({
      where: { id, status: "IN_PROGRESS" },
      data: { status: "FINISHED", finishedById: actor.userId, finishedAt: new Date() },
    });
    if (updated.count !== 1) throw new Error("Reconciliation changed meanwhile.");
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.userId,
      action: "close",
      objectType: "BankReconciliation",
      objectId: id,
      after: { ticked: saved.totals.ticked, cleared: saved.totals.cleared.toString() },
    });
  });
  return { done: true };
}

/** Undoes the newest finished reconciliation of an account (it goes back to in progress). */
export async function undoReconciliation(actor: Actor, id: string): Promise<{ done: true } | { error: string }> {
  const loaded = await loadReconciliation(actor.organizationId, id);
  if (!loaded) return { error: "Reconciliation not found." };
  const why = whyNotUndo({ status: loaded.rec.status, statementDate: loaded.rec.statementDate }, loaded.newestFinished);
  if (why) return { error: why };
  const open = await db.bankReconciliation.findFirst({
    where: { accountId: loaded.rec.accountId, status: "IN_PROGRESS" },
    select: { id: true },
  });
  if (open) return { error: "Discard the reconciliation in progress on this account first." };
  await db.$transaction(async (tx) => {
    await tx.bankReconciliation.update({ where: { id }, data: { status: "IN_PROGRESS", finishedById: null, finishedAt: null } });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.userId,
      action: "reopen",
      objectType: "BankReconciliation",
      objectId: id,
      before: { status: "FINISHED", statementDate: loaded.rec.statementDate },
    });
  });
  return { done: true };
}

/** Throws away a reconciliation in progress (its ticks go; the transactions are untouched). */
export async function discardReconciliation(actor: Actor, id: string): Promise<{ done: true } | { error: string }> {
  const rec = await db.bankReconciliation.findFirst({
    where: { id, entity: { organizationId: actor.organizationId } },
    select: { id: true, status: true, statementDate: true, accountId: true },
  });
  if (!rec) return { error: "Reconciliation not found." };
  if (rec.status !== "IN_PROGRESS") return { error: "A finished reconciliation is undone, not discarded." };
  await db.$transaction(async (tx) => {
    await tx.bankReconciliation.delete({ where: { id } });
    await recordAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.userId,
      action: "delete",
      objectType: "BankReconciliation",
      objectId: id,
      before: { statementDate: day(rec.statementDate), accountId: rec.accountId },
    });
  });
  return { done: true };
}
