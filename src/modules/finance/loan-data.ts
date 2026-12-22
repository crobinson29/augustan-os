import { randomUUID } from "node:crypto";
import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import {
  balanceAfter,
  extraPaymentProblem,
  undoExtraProblem,
  rateChangeProblem,
  removeRateProblem,
  interestMoveLines,
  loanSchedule,
  nextToRecord,
  paymentLines,
  paymentMatches,
  principalDue,
  readLoan,
  MATCH_DAYS,
  type BookedEntry,
  type LoanForm,
  type LoanTerms,
  type ScheduleRow,
} from "./loans";
import { PostingError, postEntry, reverseEntry } from "./post-entry";

// The database side of loans (rules in loans.ts). Every function takes the organization and
// checks the loan, accounts and entries belong to it.

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: string, n: number) => dayText(new Date(day(d).getTime() + n * 86_400_000));

type LoanRow = Prisma.LoanGetPayload<object>;

export function termsOf(loan: LoanRow): LoanTerms {
  return {
    kind: loan.kind,
    principal: loan.principal,
    rateMilli: loan.rateMilli,
    firstPaymentDate: dayText(loan.firstPaymentDate),
    termMonths: loan.termMonths,
    payment: loan.payment,
  };
}

type Extras = { extraPayments?: { date: Date; amount: bigint }[]; rateChanges?: { fromDate: Date; rateMilli: number }[] };

/** The schedule of a saved loan (its terms were checked when saved), with its extra payments and rate changes. */
export function scheduleOf(loan: LoanRow & Extras): ScheduleRow[] {
  const s = loanSchedule(
    termsOf(loan),
    (loan.extraPayments ?? []).map((e) => ({ date: dayText(e.date), amount: e.amount })),
    (loan.rateChanges ?? []).map((c) => ({ fromDate: dayText(c.fromDate), rateMilli: c.rateMilli })),
  );
  return "error" in s ? [] : s.rows;
}

/** Extra principal paid on a loan, in total. */
export function extraPaidOf(loan: Extras): bigint {
  return (loan.extraPayments ?? []).reduce((t, e) => t + e.amount, 0n);
}

const extrasSelect = { extraPayments: { select: { date: true, amount: true } }, rateChanges: { select: { fromDate: true, rateMilli: true } } } as const;

/** Accounts a loan can use, for the form: liabilities, expenses (interest) and bank/cash accounts. */
export async function loanAccountChoices(entityId: string) {
  const accounts = await db.ledgerAccount.findMany({
    where: { entityId, archivedAt: null, type: { in: ["LIABILITY", "EXPENSE", "ASSET"] } },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, type: true },
  });
  const bank = accounts.filter((a) => a.type === "ASSET" && a.code >= "1000" && a.code <= "1099");
  const liabilities = accounts.filter((a) => a.type === "LIABILITY");
  const expenses = accounts.filter((a) => a.type === "EXPENSE");
  return {
    liabilities,
    expenses,
    bank,
    defaults: {
      loan: (liabilities.find((a) => /loan/i.test(a.name)) ?? liabilities.find((a) => a.code === "2700"))?.id ?? "",
      interest: expenses.find((a) => /interest/i.test(a.name))?.id ?? "",
      paidFrom: bank[0]?.id ?? "",
    },
  };
}

export type LoanInput = LoanForm & { lender: string; note: string; loanAccountId: string; interestAccountId: string; paidFromAccountId: string };

async function checkAccounts(entityId: string, input: Pick<LoanInput, "loanAccountId" | "interestAccountId" | "paidFromAccountId">): Promise<string | null> {
  const choices = await loanAccountChoices(entityId);
  if (!choices.liabilities.some((a) => a.id === input.loanAccountId)) return "Choose the liability account the loan is on (e.g. Loans payable).";
  if (!choices.expenses.some((a) => a.id === input.interestAccountId)) return "Choose the expense account for interest.";
  if (!choices.bank.some((a) => a.id === input.paidFromAccountId)) return "Choose the bank account payments come from.";
  return null;
}

/** Adds a loan (admins and owners). */
export async function createLoan(ctx: MemberContext, entityId: string, input: LoanInput): Promise<{ error: string } | { id: string }> {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id }, select: { id: true, currency: true } });
  if (!entity) return { error: "Choose a company." };
  const read = readLoan(input, entity.currency);
  if ("error" in read) return read;
  const bad = await checkAccounts(entity.id, input);
  if (bad) return { error: bad };
  const loan = await db.$transaction(async (tx) => {
    const created = await tx.loan.create({
      data: {
        entityId: entity.id,
        name: read.name,
        lender: input.lender.trim().slice(0, 80),
        note: input.note.trim().slice(0, 500),
        kind: read.terms.kind,
        principal: read.terms.principal,
        rateMilli: read.terms.rateMilli,
        firstPaymentDate: day(read.terms.firstPaymentDate),
        termMonths: read.terms.termMonths,
        payment: read.terms.payment,
        loanAccountId: input.loanAccountId,
        interestAccountId: input.interestAccountId,
        paidFromAccountId: input.paidFromAccountId,
      },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "Loan",
      objectId: created.id,
      after: { name: read.name, principal: read.terms.principal.toString(), rateMilli: read.terms.rateMilli, kind: read.terms.kind, payments: read.rows.length },
    });
    return created;
  });
  return { id: loan.id };
}

/**
 * Changes a loan. Its terms (amount, rate, dates, payment) can only change while no payment is in
 * the books, since recorded payments came from the schedule; name, lender, note and the
 * account payments come from can always change.
 */
export async function updateLoan(ctx: MemberContext, loanId: string, input: LoanInput): Promise<{ error: string } | { id: string }> {
  const loan = await db.loan.findFirst({
    where: { id: loanId, entity: { organizationId: ctx.organization.id } },
    include: { entity: { select: { currency: true } }, _count: { select: { payments: true } } },
  });
  if (!loan) return { error: "That loan wasn't found." };
  const read = readLoan(input, loan.entity.currency);
  if ("error" in read) return read;
  const bad = await checkAccounts(loan.entityId, input);
  if (bad) return { error: bad };
  const before = termsOf(loan);
  const same = JSON.stringify(before, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) === JSON.stringify(read.terms, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  const accountsSame = loan.loanAccountId === input.loanAccountId && loan.interestAccountId === input.interestAccountId;
  if (loan._count.payments > 0 && (!same || !accountsSame)) {
    return { error: "Payments are already in the books, so the amount, rate, dates, payment and accounts can't change. Undo the payments first, or add the loan again." };
  }
  await db.$transaction(async (tx) => {
    await tx.loan.update({
      where: { id: loan.id },
      data: {
        name: read.name,
        lender: input.lender.trim().slice(0, 80),
        note: input.note.trim().slice(0, 500),
        kind: read.terms.kind,
        principal: read.terms.principal,
        rateMilli: read.terms.rateMilli,
        firstPaymentDate: day(read.terms.firstPaymentDate),
        termMonths: read.terms.termMonths,
        payment: read.terms.payment,
        loanAccountId: input.loanAccountId,
        interestAccountId: input.interestAccountId,
        paidFromAccountId: input.paidFromAccountId,
      },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "Loan",
      objectId: loan.id,
      before: { name: loan.name, principal: loan.principal.toString(), rateMilli: loan.rateMilli },
      after: { name: read.name, principal: read.terms.principal.toString(), rateMilli: read.terms.rateMilli },
    });
  });
  return { id: loan.id };
}

/** Archives (paid off, refinanced) or restores a loan. */
export async function setLoanArchived(ctx: MemberContext, loanId: string, archive: boolean): Promise<{ error: string } | { done: true }> {
  const loan = await db.loan.findFirst({ where: { id: loanId, entity: { organizationId: ctx.organization.id } }, select: { id: true, name: true } });
  if (!loan) return { error: "That loan wasn't found." };
  await db.$transaction(async (tx) => {
    await tx.loan.update({ where: { id: loan.id }, data: { archivedAt: archive ? new Date() : null } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: archive ? "archive" : "restore", objectType: "Loan", objectId: loan.id, after: { name: loan.name } });
  });
  return { done: true };
}

/** What the books say is owed on an account on `date`: credits less debits. */
async function booksBalance(entityId: string, accountId: string, date: string): Promise<bigint> {
  const sum = await db.journalLine.aggregate({
    where: { accountId, entry: { entityId, date: { lte: day(date) } } },
    _sum: { debit: true, credit: true },
  });
  return (sum._sum.credit ?? 0n) - (sum._sum.debit ?? 0n);
}

/** Entries near `row` that move money onto the loan account and aren't another payment yet. */
async function bookedNear(loan: LoanRow, row: ScheduleRow): Promise<(BookedEntry & { number: number; memo: string })[]> {
  const entries = await db.journalEntry.findMany({
    where: {
      entityId: loan.entityId,
      date: { gte: day(addDays(row.date, -MATCH_DAYS)), lte: day(addDays(row.date, MATCH_DAYS)) },
      reversedBy: null,
      reversesId: null,
      kind: { not: "YEAR_END_CLOSE" },
      loanPayment: null,
      loanInterestMove: null,
      lines: { some: { accountId: loan.loanAccountId } },
    },
    select: { id: true, number: true, date: true, memo: true, lines: { select: { accountId: true, debit: true, credit: true } } },
    orderBy: { date: "asc" },
  });
  return entries.map((e) => {
    const net = (account: string) => e.lines.filter((l) => l.accountId === account).reduce((s, l) => s + l.debit - l.credit, 0n);
    return { id: e.id, number: e.number, memo: e.memo, date: dayText(e.date), loanDebit: net(loan.loanAccountId), interestDebit: net(loan.interestAccountId) };
  });
}

/** A company's loans with what's owed per the schedule and per the books. */
export async function loanList(organizationId: string, entityId: string, today: string) {
  const loans = await db.loan.findMany({
    where: { entityId, entity: { organizationId } },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
    include: { payments: { select: { number: true } }, ...extrasSelect, loanAccount: { select: { id: true, code: true, name: true } } },
  });
  return loans.map((loan) => {
    const rows = scheduleOf(loan);
    const paid = new Set(loan.payments.map((p) => p.number));
    const next = nextToRecord(rows, paid);
    const late = rows.filter((r) => !paid.has(r.number) && r.date < today).length;
    return { loan, rows, paid, owed: balanceAfter(loan.principal, rows, paid, extraPaidOf(loan)), next, late };
  });
}

/** Everything the loan page shows. */
export async function loadLoan(organizationId: string, loanId: string, today: string) {
  const loan = await db.loan.findFirst({
    where: { id: loanId, entity: { organizationId } },
    include: {
      entity: { select: { id: true, name: true, currency: true } },
      loanAccount: { select: { id: true, code: true, name: true } },
      interestAccount: { select: { id: true, code: true, name: true } },
      paidFromAccount: { select: { id: true, code: true, name: true } },
      payments: {
        orderBy: { number: "asc" },
        include: { entry: { select: { id: true, number: true } }, interestMoveEntry: { select: { id: true, number: true } } },
      },
      extraPayments: { orderBy: { date: "asc" }, include: { entry: { select: { id: true, number: true } } } },
      rateChanges: { orderBy: { fromDate: "asc" } },
    },
  });
  if (!loan) return null;
  const rows = scheduleOf(loan);
  const paid = new Set(loan.payments.map((p) => p.number));
  const next = nextToRecord(rows, paid);
  const near = next ? await bookedNear(loan, next) : [];
  const booked = new Map(near.map((e) => [e.id, e]));
  const matches = next ? paymentMatches(next, near) : [];
  // Other loans on the same account: the books' balance covers all of them.
  const sameAccount = await db.loan.findMany({
    where: { entityId: loan.entityId, loanAccountId: loan.loanAccountId, archivedAt: null, NOT: { id: loan.id } },
    include: { payments: { select: { number: true } }, ...extrasSelect },
  });
  const othersOwed = sameAccount.reduce((s, l) => s + balanceAfter(l.principal, scheduleOf(l), new Set(l.payments.map((p) => p.number)), extraPaidOf(l)), 0n);
  return {
    loan,
    rows,
    paid,
    next,
    matches: matches.map((m) => ({ ...m, entryNumber: booked.get(m.id)!.number, memo: booked.get(m.id)!.memo })),
    owed: balanceAfter(loan.principal, rows, paid, extraPaidOf(loan)),
    othersOwed,
    othersCount: sameAccount.length,
    books: await booksBalance(loan.entityId, loan.loanAccountId, today),
  };
}

async function loanFor(tx: Prisma.TransactionClient, organizationId: string, loanId: string) {
  // One change to a loan's payments at a time.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`loan:${loanId}`}))`;
  const loan = await tx.loan.findFirst({ where: { id: loanId, entity: { organizationId } }, include: { payments: { select: { number: true } }, ...extrasSelect } });
  if (!loan) throw new PostingError("That loan wasn't found.");
  if (loan.archivedAt) throw new PostingError("This loan is archived. Restore it first.");
  return loan;
}

/** The payment to record next must be `number` (payments go in in order). */
function checkNext(rows: ScheduleRow[], paid: Set<number>, number: number): ScheduleRow {
  const next = nextToRecord(rows, paid);
  if (!next) throw new PostingError("Every payment of this loan is already in the books.");
  if (next.number !== number) throw new PostingError(`Payments go in in order: the next one is #${next.number}. Reload the page.`);
  return next;
}

/** Records the next payment: principal off the loan, interest to expense, from a bank account. */
export async function recordLoanPayment(ctx: MemberContext, loanId: string, number: number, date: string, paidFromAccountId: string) {
  return db.$transaction(async (tx) => {
    const loan = await loanFor(tx, ctx.organization.id, loanId);
    const row = checkNext(scheduleOf(loan), new Set(loan.payments.map((p) => p.number)), number);
    const bank = await tx.ledgerAccount.findFirst({ where: { id: paidFromAccountId, entityId: loan.entityId, archivedAt: null, type: "ASSET" }, select: { id: true } });
    if (!bank) throw new PostingError("Choose the bank account the payment came from.");
    const lines = paymentLines(row, { loan: loan.loanAccountId, interest: loan.interestAccountId, paidFrom: bank.id }).map((l) => ({ ...l, locationId: null }));
    const entry = await postEntry(tx, {
      organizationId: ctx.organization.id,
      entityId: loan.entityId,
      date: day(date),
      memo: `${loan.name} payment #${row.number}`,
      kind: "LOAN_PAYMENT",
      lines,
      actorId: ctx.user.id,
      externalRef: `loan:${loan.id}:${row.number}`,
    });
    await tx.loanPayment.create({ data: { loanId: loan.id, number: row.number, date: day(date), entryId: entry.id, recordedHere: true, createdById: ctx.user.id } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "LoanPayment",
      objectId: loan.id,
      after: { number: row.number, entry: entry.id, principal: row.principal.toString(), interest: row.interest.toString() },
    });
    return { number: row.number, entryNumber: entry.number };
  });
}

/**
 * Marks the next payment as one already in the books (e.g. from the bank import). With
 * `moveInterest`, also records an entry moving the payment's interest from the loan account to
 * interest expense (for a payment booked as one amount on the loan account).
 */
export async function matchLoanPayment(ctx: MemberContext, loanId: string, number: number, entryId: string, moveInterest: boolean) {
  return db.$transaction(async (tx) => {
    const loan = await loanFor(tx, ctx.organization.id, loanId);
    const row = checkNext(scheduleOf(loan), new Set(loan.payments.map((p) => p.number)), number);
    const entry = await tx.journalEntry.findFirst({
      where: { id: entryId, entityId: loan.entityId, reversedBy: null, reversesId: null, loanPayment: null, loanInterestMove: null, loanExtraPayment: null, lines: { some: { accountId: loan.loanAccountId } } },
      select: { id: true, number: true, date: true },
    });
    if (!entry) throw new PostingError("That transaction can't be this payment (it isn't on the loan's account, was reversed, or is already a payment).");
    let moveId: string | null = null;
    if (moveInterest) {
      const lines = interestMoveLines(row, { loan: loan.loanAccountId, interest: loan.interestAccountId }).map((l) => ({ ...l, locationId: null }));
      if (lines.length) {
        const moved = await postEntry(tx, {
          organizationId: ctx.organization.id,
          entityId: loan.entityId,
          date: entry.date,
          memo: `${loan.name} payment #${row.number}: interest part`,
          kind: "LOAN_PAYMENT",
          lines,
          actorId: ctx.user.id,
          externalRef: `loan-interest:${loan.id}:${row.number}`,
        });
        moveId = moved.id;
      }
    }
    await tx.loanPayment.create({
      data: { loanId: loan.id, number: row.number, date: entry.date, entryId: entry.id, recordedHere: false, interestMoveEntryId: moveId, createdById: ctx.user.id },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "LoanPayment",
      objectId: loan.id,
      after: { number: row.number, matched: entry.id, interestMoved: moveId },
    });
    return { number: row.number, entryNumber: entry.number };
  });
}

/** Undoes the newest payment: reverses what was recorded here (dated today, or later), unlinks a matched one. */
export async function undoLoanPayment(ctx: MemberContext, loanId: string, today: string) {
  return db.$transaction(async (tx) => {
    const loan = await loanFor(tx, ctx.organization.id, loanId);
    const last = await tx.loanPayment.findFirst({ where: { loanId: loan.id }, orderBy: { number: "desc" } });
    if (!last) throw new PostingError("No payment of this loan is in the books.");
    const reversed: string[] = [];
    await tx.loanPayment.delete({ where: { id: last.id } });
    for (const id of [last.recordedHere ? last.entryId : null, last.interestMoveEntryId]) {
      if (!id) continue;
      const r = await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: id, date: day(today), actorId: ctx.user.id, allowDocument: true });
      reversed.push(r.id);
    }
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "reopen",
      objectType: "LoanPayment",
      objectId: loan.id,
      after: { number: last.number, reversed, unlinked: last.recordedHere ? null : last.entryId },
    });
    return { number: last.number };
  });
}

/** Principal of scheduled payments not yet in the books, from `from` to `to`, across a company's loans (cash forecast). */
export async function loanPrincipalDue(entityId: string, from: string, to: string): Promise<{ due: string; amount: bigint }[]> {
  const loans = await db.loan.findMany({ where: { entityId, archivedAt: null }, include: { payments: { select: { number: true } }, ...extrasSelect } });
  return loans.flatMap((l) => principalDue(scheduleOf(l), new Set(l.payments.map((p) => p.number)), from, to));
}

/** Records extra principal paid: Dr the loan account, Cr the bank. Later payments are worked out again. */
export async function recordExtraPayment(ctx: MemberContext, loanId: string, date: string, amount: bigint, paidFromAccountId: string, today: string) {
  return db.$transaction(async (tx) => {
    const loan = await loanFor(tx, ctx.organization.id, loanId);
    const rows = scheduleOf(loan);
    const paid = new Set(loan.payments.map((p) => p.number));
    const lastPaid = [...rows].reverse().find((r) => paid.has(r.number));
    const problem = extraPaymentProblem({ amount, date, owed: balanceAfter(loan.principal, rows, paid, extraPaidOf(loan)), lastPaidDate: lastPaid?.date ?? null, today });
    if (problem) throw new PostingError(problem);
    const bank = await tx.ledgerAccount.findFirst({ where: { id: paidFromAccountId, entityId: loan.entityId, archivedAt: null, type: "ASSET" }, select: { id: true } });
    if (!bank) throw new PostingError("Choose the bank account the payment came from.");
    const memo = `${loan.name}: extra principal payment`;
    const entry = await postEntry(tx, {
      organizationId: ctx.organization.id,
      entityId: loan.entityId,
      date: day(date),
      memo,
      kind: "LOAN_PAYMENT",
      lines: [
        { accountId: loan.loanAccountId, debit: amount, credit: 0n, memo, locationId: null },
        { accountId: bank.id, debit: 0n, credit: amount, memo, locationId: null },
      ],
      actorId: ctx.user.id,
      externalRef: `loan-extra:${loan.id}:${date}:${randomUUID().slice(0, 8)}`,
    });
    const saved = await tx.loanExtraPayment.create({ data: { loanId: loan.id, date: day(date), amount, entryId: entry.id, createdById: ctx.user.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "LoanExtraPayment", objectId: saved.id, after: { loan: loan.id, date, amount: amount.toString(), entry: entry.id } });
    return { entryNumber: entry.number };
  });
}

/** Undoes an extra payment (none of the loan's later scheduled payments may be in the books yet). */
export async function undoExtraPayment(ctx: MemberContext, loanId: string, extraId: string, today: string) {
  return db.$transaction(async (tx) => {
    const loan = await loanFor(tx, ctx.organization.id, loanId);
    const extra = await tx.loanExtraPayment.findFirst({ where: { id: extraId, loanId: loan.id } });
    if (!extra) throw new PostingError("That extra payment wasn't found.");
    const problem = undoExtraProblem(dayText(extra.date), scheduleOf(loan), new Set(loan.payments.map((p) => p.number)));
    if (problem) throw new PostingError(problem);
    await tx.loanExtraPayment.delete({ where: { id: extra.id } });
    const r = await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: extra.entryId, date: day(dayText(extra.date) > today ? dayText(extra.date) : today), actorId: ctx.user.id, allowDocument: true });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "void", objectType: "LoanExtraPayment", objectId: extra.id, after: { reversal: r.id } });
  });
}

/** Adds a variable-rate change from a date. Only payments not yet in the books change; nothing is posted. */
export async function addRateChange(ctx: MemberContext, loanId: string, fromDate: string, rateMilli: number, note: string | null) {
  return db.$transaction(async (tx) => {
    const loan = await loanFor(tx, ctx.organization.id, loanId);
    const changes = await tx.loanRateChange.findMany({ where: { loanId: loan.id }, select: { fromDate: true, rateMilli: true } });
    const rows = scheduleOf({ ...loan, rateChanges: changes });
    const paid = new Set(loan.payments.map((p) => p.number));
    const lastPaid = [...rows].reverse().find((r) => paid.has(r.number));
    const problem = rateChangeProblem({ fromDate, rateMilli, lastPaidDate: lastPaid?.date ?? null, existing: changes.map((c) => ({ fromDate: dayText(c.fromDate), rateMilli: c.rateMilli })) });
    if (problem) throw new PostingError(problem);
    const after = loanSchedule(termsOf(loan), (loan.extraPayments ?? []).map((e) => ({ date: dayText(e.date), amount: e.amount })), [...changes.map((c) => ({ fromDate: dayText(c.fromDate), rateMilli: c.rateMilli })), { fromDate, rateMilli }]);
    if ("error" in after) throw new PostingError(after.error);
    const saved = await tx.loanRateChange.create({ data: { loanId: loan.id, fromDate: day(fromDate), rateMilli, note, createdById: ctx.user.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "LoanRateChange", objectId: saved.id, after: { loan: loan.id, fromDate, rateMilli, note } });
  });
}

/** Removes a rate change no recorded payment has used yet. */
export async function removeRateChange(ctx: MemberContext, loanId: string, changeId: string) {
  return db.$transaction(async (tx) => {
    const loan = await loanFor(tx, ctx.organization.id, loanId);
    const change = await tx.loanRateChange.findFirst({ where: { id: changeId, loanId: loan.id } });
    if (!change) throw new PostingError("That rate change wasn't found.");
    const problem = removeRateProblem(dayText(change.fromDate), scheduleOf(loan), new Set(loan.payments.map((p) => p.number)));
    if (problem) throw new PostingError(problem);
    await tx.loanRateChange.delete({ where: { id: change.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "delete", objectType: "LoanRateChange", objectId: change.id, before: { loan: loan.id, fromDate: dayText(change.fromDate), rateMilli: change.rateMilli } });
  });
}
