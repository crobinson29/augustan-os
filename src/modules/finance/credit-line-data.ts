import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { activityLines, activityProblem, creditBalance, type CreditKind } from "./credit-lines";
import { loanAccountChoices } from "./loan-data";
import { PostingError, postEntry, reverseEntry } from "./post-entry";

// The database side of lines of credit (rules in credit-lines.ts). Every function checks the line
// and its accounts belong to the signed-in organization.

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);
const kindWords: Record<CreditKind, string> = { DRAW: "draw", REPAYMENT: "repayment", INTEREST: "interest" };

export type CreditLineInput = {
  name: string;
  lender: string;
  note: string;
  creditLimit: bigint;
  rateMilli: number | null;
  startBalance: bigint;
  startDate: string;
  accountId: string;
  interestAccountId: string;
  bankAccountId: string;
};

async function checkLine(entityId: string, input: CreditLineInput): Promise<string | null> {
  if (!input.name.trim()) return "Give the line of credit a name.";
  if (input.creditLimit <= 0n) return "Enter the credit limit.";
  if (input.startBalance < 0n) return "The starting balance can't be negative.";
  if (input.startBalance > input.creditLimit) return "The starting balance is over the credit limit.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) return "Give the day tracking starts.";
  const choices = await loanAccountChoices(entityId);
  if (!choices.liabilities.some((a) => a.id === input.accountId)) return "Choose the liability account the line is on (e.g. Line of credit).";
  if (!choices.expenses.some((a) => a.id === input.interestAccountId)) return "Choose the expense account for interest.";
  if (!choices.bank.some((a) => a.id === input.bankAccountId)) return "Choose the bank account draws go to.";
  return null;
}

/** Adds a line of credit (admins and owners). No entry: its starting balance is already in the books. */
export async function createCreditLine(ctx: MemberContext, entityId: string, input: CreditLineInput): Promise<{ error: string } | { id: string }> {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id, archivedAt: null }, select: { id: true } });
  if (!entity) return { error: "Choose a company." };
  const bad = await checkLine(entity.id, input);
  if (bad) return { error: bad };
  const line = await db.$transaction(async (tx) => {
    const created = await tx.creditLine.create({
      data: {
        entityId: entity.id,
        name: input.name.trim().slice(0, 80),
        lender: input.lender.trim().slice(0, 80),
        note: input.note.trim().slice(0, 500),
        creditLimit: input.creditLimit,
        rateMilli: input.rateMilli,
        startBalance: input.startBalance,
        startDate: day(input.startDate),
        accountId: input.accountId,
        interestAccountId: input.interestAccountId,
        bankAccountId: input.bankAccountId,
      },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "CreditLine",
      objectId: created.id,
      after: { name: created.name, limit: created.creditLimit.toString(), start: created.startBalance.toString() },
    });
    return created;
  });
  return { id: line.id };
}

/** Changes name, lender, note, limit and rate (admins). The start and accounts lock once anything is recorded. */
export async function updateCreditLine(ctx: MemberContext, lineId: string, input: CreditLineInput): Promise<{ error: string } | { id: string }> {
  const line = await db.creditLine.findFirst({ where: { id: lineId, entity: { organizationId: ctx.organization.id } }, include: { activity: { select: { kind: true, amount: true, toBalance: true } } } });
  if (!line) return { error: "That line of credit wasn't found." };
  const locked = line.activity.length > 0;
  const merged: CreditLineInput = locked
    ? { ...input, startBalance: line.startBalance, startDate: dayText(line.startDate), accountId: line.accountId, interestAccountId: line.interestAccountId, bankAccountId: line.bankAccountId }
    : input;
  const bad = await checkLine(line.entityId, merged);
  if (bad) return { error: bad };
  if (merged.creditLimit < creditBalance(merged.startBalance, line.activity)) return { error: "The limit can't be below what's owed now." };
  await db.$transaction(async (tx) => {
    await tx.creditLine.update({
      where: { id: line.id },
      data: {
        name: merged.name.trim().slice(0, 80),
        lender: merged.lender.trim().slice(0, 80),
        note: merged.note.trim().slice(0, 500),
        creditLimit: merged.creditLimit,
        rateMilli: merged.rateMilli,
        startBalance: merged.startBalance,
        startDate: day(merged.startDate),
        accountId: merged.accountId,
        interestAccountId: merged.interestAccountId,
        bankAccountId: merged.bankAccountId,
      },
    });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "CreditLine", objectId: line.id, after: { limit: merged.creditLimit.toString(), rateMilli: merged.rateMilli } });
  });
  return { id: line.id };
}

export async function setCreditLineArchived(ctx: MemberContext, lineId: string, archive: boolean) {
  const line = await db.creditLine.findFirst({ where: { id: lineId, entity: { organizationId: ctx.organization.id } }, select: { id: true } });
  if (!line) throw new PostingError("That line of credit wasn't found.");
  await db.$transaction(async (tx) => {
    await tx.creditLine.update({ where: { id: line.id }, data: { archivedAt: archive ? new Date() : null } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: archive ? "archive" : "restore", objectType: "CreditLine", objectId: line.id });
  });
}

async function lineFor(tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], organizationId: string, lineId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credit:${lineId}`}))`;
  const line = await tx.creditLine.findFirst({ where: { id: lineId, entity: { organizationId } }, include: { activity: { orderBy: [{ date: "asc" }, { createdAt: "asc" }] } } });
  if (!line) throw new PostingError("That line of credit wasn't found.");
  if (line.archivedAt) throw new PostingError("This line of credit is archived. Restore it first.");
  return line;
}

/** Records a draw, repayment or interest charge with its entry (members). */
export async function recordCreditActivity(
  ctx: MemberContext,
  lineId: string,
  input: { kind: CreditKind; date: string; amount: bigint; toBalance: boolean; bankAccountId: string },
  today: string,
) {
  return db.$transaction(async (tx) => {
    const line = await lineFor(tx, ctx.organization.id, lineId);
    const balance = creditBalance(line.startBalance, line.activity);
    const toBalance = input.kind === "INTEREST" && input.toBalance;
    const problem = activityProblem({ kind: input.kind, amount: input.amount, balance, limit: line.creditLimit, date: input.date, startDate: dayText(line.startDate), today, toBalance });
    if (problem) throw new PostingError(problem);
    const bank = await tx.ledgerAccount.findFirst({ where: { id: input.bankAccountId, entityId: line.entityId, archivedAt: null, type: "ASSET" }, select: { id: true } });
    if (!bank) throw new PostingError("Choose the bank account.");
    const memo = `${line.name}: ${kindWords[input.kind]}${toBalance ? " added to the balance" : ""}`;
    const entry = await postEntry(tx, {
      organizationId: ctx.organization.id,
      entityId: line.entityId,
      date: day(input.date),
      memo,
      kind: "LOAN_PAYMENT",
      lines: activityLines(input.kind, input.amount, toBalance, { line: line.accountId, interest: line.interestAccountId, bank: bank.id }, memo),
      actorId: ctx.user.id,
    });
    const saved = await tx.creditLineActivity.create({
      data: { lineId: line.id, kind: input.kind, date: day(input.date), amount: input.amount, toBalance, entryId: entry.id, createdById: ctx.user.id },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "CreditLineActivity",
      objectId: saved.id,
      after: { line: line.id, kind: input.kind, amount: input.amount.toString(), date: input.date, entry: entry.id },
    });
    return { entryNumber: entry.number };
  });
}

/** Undoes the newest line of activity (admins): its entry is reversed (today, or its date if later). */
export async function undoCreditActivity(ctx: MemberContext, lineId: string, today: string) {
  return db.$transaction(async (tx) => {
    const line = await lineFor(tx, ctx.organization.id, lineId);
    const last = await tx.creditLineActivity.findFirst({ where: { lineId: line.id }, orderBy: [{ createdAt: "desc" }] });
    if (!last) throw new PostingError("Nothing is recorded on this line yet.");
    await tx.creditLineActivity.delete({ where: { id: last.id } });
    const date = dayText(last.date) > today ? dayText(last.date) : today;
    const r = await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: last.entryId, date: day(date), actorId: ctx.user.id, allowDocument: true });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "void", objectType: "CreditLineActivity", objectId: last.id, after: { reversal: r.id } });
    return { kind: last.kind };
  });
}

/** A company's lines with what's owed on each. */
export async function creditLineList(organizationId: string, entityId: string) {
  const lines = await db.creditLine.findMany({
    where: { entityId, entity: { organizationId } },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
    include: { activity: { select: { kind: true, amount: true, toBalance: true } } },
  });
  return lines.map((line) => ({ line, owed: creditBalance(line.startBalance, line.activity) }));
}

/** Everything the line's page shows. */
export async function loadCreditLine(organizationId: string, lineId: string, today: string) {
  const line = await db.creditLine.findFirst({
    where: { id: lineId, entity: { organizationId } },
    include: {
      entity: { select: { id: true, name: true, currency: true } },
      account: { select: { id: true, code: true, name: true } },
      interestAccount: { select: { id: true, code: true, name: true } },
      bankAccount: { select: { id: true, code: true, name: true } },
      activity: { orderBy: [{ date: "desc" }, { createdAt: "desc" }], include: { entry: { select: { id: true, number: true } } } },
    },
  });
  if (!line) return null;
  const sum = await db.journalLine.aggregate({ where: { accountId: line.accountId, entry: { entityId: line.entityId, date: { lte: day(today) } } }, _sum: { debit: true, credit: true } });
  const books = (sum._sum.credit ?? 0n) - (sum._sum.debit ?? 0n);
  return { line, owed: creditBalance(line.startBalance, line.activity), books };
}
