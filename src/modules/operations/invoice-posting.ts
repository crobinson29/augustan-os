/**
 * Saving invoices and bills, and recording them and their payments in the books.
 * Every change goes through postEntry / reverseEntry, so the books' rules (balanced,
 * append-only, closed years locked) apply here too. Every change is audited.
 */
import type { Prisma } from "@/generated/prisma/client";
import type { AccountType, EntrySource, InvoiceKind } from "@/generated/prisma/enums";
import { recordAudit } from "@/lib/audit";
import { PostingError, postEntry, reverseEntry } from "@/modules/finance/post-entry";
import { isCashAccount } from "@/modules/finance/reports";
import {
  afterPayment,
  balanceDue,
  formatInvoiceNumber,
  kindWords,
  lineAmount,
  PAYABLE_CODE,
  paymentLines,
  RECEIVABLE_CODE,
  recordingLines,
} from "./invoices";
import { billDuplicates, whyNotApproveBill } from "./bills";
import { checkNumberProblem } from "./checks";

/** A recorded bill from the same vendor has the same total within a few days: needs "record anyway". */
export class SimilarBillError extends PostingError {}

type Tx = Prisma.TransactionClient;

/** Which accounts an invoice or bill line may go to. */
export const lineAccountTypes: Record<InvoiceKind, AccountType[]> = {
  // Income, plus liabilities for things like sales tax collected.
  INVOICE: ["INCOME", "LIABILITY"],
  // Costs, plus assets for things like equipment or stock bought on account.
  BILL: ["EXPENSE", "ASSET"],
};

export type DraftInput = {
  kind: InvoiceKind;
  entityId: string;
  contactId: string;
  reference: string | null;
  issueDate: Date;
  dueDate: Date;
  locationId: string | null;
  memo: string | null;
  lines: { description: string; quantityMilli: number; unitPrice: bigint; accountId: string }[];
};

/** Creates a draft, or replaces a draft's contents. Nothing goes in the books yet. */
export async function saveDraft(
  tx: Tx,
  input: { organizationId: string; actorId: string | null; invoiceId?: string; draft: DraftInput },
) {
  const d = input.draft;
  const words = kindWords[d.kind];
  const entity = await tx.entity.findFirst({ where: { id: d.entityId, organizationId: input.organizationId }, select: { id: true } });
  if (!entity) throw new PostingError("Company not found.");
  const contact = await tx.contact.findFirst({
    where: { id: d.contactId, organizationId: input.organizationId, archivedAt: null },
  });
  if (!contact) throw new PostingError(`Choose a ${words.contact.toLowerCase()}.`);
  if (d.kind === "INVOICE" ? !contact.isCustomer : !contact.isVendor) {
    throw new PostingError(`${contact.name} isn't marked as a ${words.contact.toLowerCase()}. Change that on their page first.`);
  }
  if (d.locationId) {
    const loc = await tx.location.count({ where: { id: d.locationId, entityId: entity.id } });
    if (!loc) throw new PostingError("Shop not found.");
  }
  if (d.dueDate < d.issueDate) throw new PostingError("The due date can't be before the date.");
  if (d.lines.length === 0) throw new PostingError("Add at least one line.");
  if (d.lines.length > 50) throw new PostingError("Up to 50 lines.");
  const accountIds = [...new Set(d.lines.map((l) => l.accountId))];
  const accounts = await tx.ledgerAccount.findMany({
    where: { id: { in: accountIds }, entityId: entity.id, archivedAt: null, type: { in: lineAccountTypes[d.kind] } },
    select: { id: true, code: true },
  });
  if (accounts.length !== accountIds.length || accounts.some((a) => a.code === RECEIVABLE_CODE || a.code === PAYABLE_CODE)) {
    throw new PostingError("Choose an account for every line.");
  }
  const lines = d.lines.map((l, position) => {
    const description = l.description.trim().replace(/\s+/g, " ");
    if (description.length < 1 || description.length > 200) throw new PostingError("Every line needs a description (up to 200 characters).");
    return { position, description, quantityMilli: l.quantityMilli, unitPrice: l.unitPrice, amount: lineAmount(l.quantityMilli, l.unitPrice), accountId: l.accountId };
  });
  const total = lines.reduce((t, l) => t + l.amount, 0n);
  const data = {
    contactId: contact.id,
    reference: d.reference?.trim() || null,
    issueDate: d.issueDate,
    dueDate: d.dueDate,
    locationId: d.locationId,
    memo: d.memo?.trim() || null,
    total,
  };

  if (input.invoiceId) {
    const existing = await tx.invoice.findFirst({
      where: { id: input.invoiceId, kind: d.kind, entity: { organizationId: input.organizationId } },
    });
    if (!existing) throw new PostingError(`${words.title} not found.`);
    if (existing.status !== "DRAFT") throw new PostingError(`This ${words.one} is already recorded; void it instead of changing it.`);
    await tx.invoiceLine.deleteMany({ where: { invoiceId: existing.id } });
    // A changed draft needs approving again.
    const updated = await tx.invoice.update({
      where: { id: existing.id },
      data: { ...data, submittedById: null, submittedAt: null, lines: { create: lines } },
    });
    await audit(tx, input, "update", updated.id, { kind: d.kind, total: total.toString(), contact: contact.name });
    return updated;
  }
  const created = await tx.invoice.create({
    data: { ...data, entityId: entity.id, kind: d.kind, createdById: input.actorId, lines: { create: lines } },
  });
  await audit(tx, input, "create", created.id, { kind: d.kind, total: total.toString(), contact: contact.name });
  return created;
}

/** Records a draft in the books: it gets its number and can then be paid. */
export async function recordInvoice(
  tx: Tx,
  input: { organizationId: string; invoiceId: string; actorId: string | null; source?: EntrySource; allowSimilar?: boolean },
) {
  const invoice = await lockInvoice(tx, input.organizationId, input.invoiceId);
  const words = kindWords[invoice.kind];
  if (invoice.status !== "DRAFT") throw new PostingError(`This ${words.one} is already recorded.`);
  if (invoice.total <= 0n) throw new PostingError(`This ${words.one} has nothing to charge yet.`);
  if (invoice.kind === "BILL") await checkDuplicates(tx, invoice, input.allowSimilar === true);
  const control = await controlAccount(tx, invoice.entityId, invoice.kind);

  // Numbers 1, 2, 3… per company and kind; the lock stops two people getting the same one.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${invoice.entityId + invoice.kind}))`;
  const last = await tx.invoice.aggregate({ where: { entityId: invoice.entityId, kind: invoice.kind }, _max: { number: true } });
  const number = (last._max.number ?? 0) + 1;
  const label = `${formatInvoiceNumber(invoice.kind, number)} · ${invoice.contact.name}`;

  const entry = await postEntry(tx, {
    organizationId: input.organizationId,
    entityId: invoice.entityId,
    date: invoice.issueDate,
    memo: invoice.kind === "BILL" && invoice.reference ? `${label} (their ref ${invoice.reference})` : label,
    kind: invoice.kind,
    source: input.source,
    lines: recordingLines(invoice.kind, invoice.lines, control.id, invoice.locationId, label),
    actorId: input.actorId,
  });
  const updated = await tx.invoice.update({ where: { id: invoice.id }, data: { status: "OPEN", number, entryId: entry.id } });
  await audit(tx, input, "update", invoice.id, { status: "OPEN", number: formatInvoiceNumber(invoice.kind, number) });
  return updated;
}

/** Refuses a bill whose vendor invoice number is already recorded; asks about look-alikes. */
async function checkDuplicates(
  tx: Tx,
  bill: { id: string; entityId: string; contactId: string; reference: string | null; total: bigint; issueDate: Date; status: string; contact: { name: string } },
  allowSimilar: boolean,
) {
  const others = await tx.invoice.findMany({
    where: { entityId: bill.entityId, kind: "BILL", contactId: bill.contactId, status: { in: ["OPEN", "PAID"] } },
    select: { id: true, number: true, contactId: true, reference: true, total: true, issueDate: true, status: true },
  });
  const found = billDuplicates(bill, others);
  if (found.exact) {
    throw new PostingError(
      `${bill.contact.name}'s invoice ${bill.reference} is already recorded as ${formatInvoiceNumber("BILL", found.exact.number)}. Delete this draft, or fix the invoice number.`,
    );
  }
  if (found.similar.length > 0 && !allowSimilar) {
    const list = found.similar.map((o) => `${formatInvoiceNumber("BILL", o.number)} (${o.issueDate.toISOString().slice(0, 10)})`).join(", ");
    throw new SimilarBillError(
      `${bill.contact.name} already has a bill for the same amount a few days apart: ${list}. If this is a different bill, tick "Record anyway".`,
    );
  }
}

/**
 * With bill approval on: the first person asks for the bill to be recorded (it stays a
 * draft); an admin or owner other than them then records it. Returns "submitted" when it
 * now waits, or "record" when this person may record it now.
 */
export async function billApprovalStep(
  tx: Tx,
  input: { organizationId: string; invoiceId: string; actorId: string; role: string },
): Promise<"submitted" | "record"> {
  const bill = await lockInvoice(tx, input.organizationId, input.invoiceId);
  if (bill.kind !== "BILL") return "record";
  const entity = await tx.entity.findUniqueOrThrow({ where: { id: bill.entityId }, select: { billApprovalRequired: true } });
  if (!entity.billApprovalRequired) return "record";
  if (bill.status !== "DRAFT") throw new PostingError("This bill is already recorded.");
  if (!bill.submittedById) {
    await tx.invoice.update({ where: { id: bill.id }, data: { submittedById: input.actorId, submittedAt: new Date() } });
    await audit(tx, { organizationId: input.organizationId, actorId: input.actorId }, "update", bill.id, { submittedForApproval: true });
    return "submitted";
  }
  const why = whyNotApproveBill(bill, input.actorId, input.role);
  if (why) throw new PostingError(why);
  await audit(tx, { organizationId: input.organizationId, actorId: input.actorId }, "approve", bill.id, { submittedById: bill.submittedById });
  return "record";
}

/** Deletes a draft (it was never in the books). */
export async function deleteDraft(tx: Tx, input: { organizationId: string; invoiceId: string; actorId: string | null }) {
  const invoice = await lockInvoice(tx, input.organizationId, input.invoiceId);
  if (invoice.status !== "DRAFT") throw new PostingError("Only drafts can be deleted; void a recorded one instead.");
  await tx.invoice.delete({ where: { id: invoice.id } });
  await audit(tx, input, "delete", invoice.id, { kind: invoice.kind, total: invoice.total.toString() });
}

/** Cancels a recorded invoice or bill by reversing its entry. Payments must be undone first. */
export async function voidInvoice(tx: Tx, input: { organizationId: string; invoiceId: string; actorId: string | null; date: Date }) {
  const invoice = await lockInvoice(tx, input.organizationId, input.invoiceId);
  const words = kindWords[invoice.kind];
  if (invoice.status === "OPEN" && !invoice.entryId && invoice.openingSource) {
    throw new PostingError(`This ${words.one} came over from QuickBooks with its balance already in the books, so it can't be voided here. Record the payment, or write the balance off with a journal entry.`);
  }
  if (invoice.status !== "OPEN" || !invoice.entryId) throw new PostingError(`Only an unpaid, recorded ${words.one} can be voided.`);
  if (invoice.amountPaid > 0n) throw new PostingError(`Undo the payments on this ${words.one} first.`);
  const reversal = await reverseEntry(tx, {
    organizationId: input.organizationId,
    entryId: invoice.entryId,
    date: input.date,
    actorId: input.actorId,
    allowDocument: true,
  });
  const updated = await tx.invoice.update({ where: { id: invoice.id }, data: { status: "VOID", voidEntryId: reversal.id } });
  await audit(tx, input, "void", invoice.id, { status: "VOID" });
  return updated;
}

/** Records money received for an invoice, or paid for a bill (all of it or part). */
export async function recordPayment(
  tx: Tx,
  input: {
    organizationId: string;
    invoiceId: string;
    date: Date;
    amount: bigint;
    accountId: string;
    actorId: string | null;
    source?: EntrySource;
    /** Bills only: the paper check it was paid with. */
    checkNumber?: number | null;
  },
) {
  const invoice = await lockInvoice(tx, input.organizationId, input.invoiceId);
  const words = kindWords[invoice.kind];
  if (invoice.status !== "OPEN") throw new PostingError(`Only a recorded, unpaid ${words.one} can take a payment.`);
  if (input.date < invoice.issueDate) throw new PostingError(`The payment can't be dated before the ${words.one}.`);
  if (input.amount <= 0n) throw new PostingError("Enter the amount paid.");
  if (input.amount > balanceDue(invoice)) throw new PostingError("That's more than what is still owed.");
  const cash = await tx.ledgerAccount.findFirst({
    where: { id: input.accountId, entityId: invoice.entityId, archivedAt: null },
    select: { id: true, code: true, type: true },
  });
  if (!cash || !isCashAccount(cash.code, cash.type)) throw new PostingError("Choose the bank or cash account the money went through.");
  const checkNumber = invoice.kind === "BILL" ? (input.checkNumber ?? null) : null;
  if (checkNumber !== null) {
    const used = await tx.invoicePayment.findMany({
      where: { accountId: cash.id, checkNumber, undoEntryId: null },
      select: { checkNumber: true, invoice: { select: { contactId: true } } },
    });
    const problem = checkNumberProblem(checkNumber, invoice.contactId, used.map((u) => ({ checkNumber: u.checkNumber!, contactId: u.invoice.contactId })));
    if (problem) throw new PostingError(problem);
  }
  const control = await controlAccount(tx, invoice.entityId, invoice.kind);
  const label = `Payment for ${formatInvoiceNumber(invoice.kind, invoice.number)} · ${invoice.contact.name}`;

  const entry = await postEntry(tx, {
    organizationId: input.organizationId,
    entityId: invoice.entityId,
    date: input.date,
    memo: label,
    kind: "PAYMENT",
    source: input.source,
    lines: paymentLines(invoice.kind, input.amount, cash.id, control.id, invoice.locationId, label),
    actorId: input.actorId,
  });
  const payment = await tx.invoicePayment.create({
    data: { invoiceId: invoice.id, date: input.date, amount: input.amount, accountId: cash.id, entryId: entry.id, createdById: input.actorId, checkNumber },
  });
  const next = afterPayment(invoice, input.amount);
  await tx.invoice.update({ where: { id: invoice.id }, data: next });
  await audit(tx, input, "create", payment.id, { invoice: invoice.id, amount: input.amount.toString(), status: next.status, ...(checkNumber !== null ? { checkNumber } : {}) }, "InvoicePayment");
  return payment;
}

/** Undoes a payment (e.g. recorded by mistake, or a bounced check) by reversing its entry. */
export async function undoPayment(tx: Tx, input: { organizationId: string; paymentId: string; actorId: string | null; date: Date }) {
  const payment = await tx.invoicePayment.findFirst({
    where: { id: input.paymentId, invoice: { entity: { organizationId: input.organizationId } } },
  });
  if (!payment) throw new PostingError("Payment not found.");
  if (payment.undoEntryId) throw new PostingError("This payment has already been undone.");
  const invoice = await lockInvoice(tx, input.organizationId, payment.invoiceId);
  const reversal = await reverseEntry(tx, {
    organizationId: input.organizationId,
    entryId: payment.entryId,
    date: input.date,
    actorId: input.actorId,
    allowDocument: true,
  });
  await tx.invoicePayment.update({ where: { id: payment.id }, data: { undoEntryId: reversal.id } });
  const next = afterPayment(invoice, -payment.amount);
  await tx.invoice.update({ where: { id: invoice.id }, data: next });
  await audit(tx, input, "update", payment.id, { undone: true, status: next.status }, "InvoicePayment");
}

/** Reads an invoice with its lines and contact, locking its row until the transaction ends. */
async function lockInvoice(tx: Tx, organizationId: string, invoiceId: string) {
  const found = await tx.invoice.findFirst({
    where: { id: invoiceId, entity: { organizationId } },
    select: { id: true },
  });
  if (!found) throw new PostingError("Not found.");
  await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${found.id}::uuid FOR UPDATE`;
  return tx.invoice.findUniqueOrThrow({
    where: { id: found.id },
    include: { lines: { orderBy: { position: "asc" } }, contact: { select: { name: true } } },
  });
}

async function controlAccount(tx: Tx, entityId: string, kind: InvoiceKind) {
  const code = kind === "INVOICE" ? RECEIVABLE_CODE : PAYABLE_CODE;
  const account = await tx.ledgerAccount.findFirst({ where: { entityId, code }, select: { id: true } });
  if (!account) {
    throw new PostingError(
      kind === "INVOICE" ? `This company needs account ${code} Accounts receivable.` : `This company needs account ${code} Accounts payable.`,
    );
  }
  return account;
}

function audit(
  tx: Tx,
  input: { organizationId: string; actorId: string | null },
  action: "create" | "update" | "delete" | "void" | "approve",
  objectId: string,
  after: Prisma.InputJsonValue,
  objectType = "Invoice",
) {
  return recordAudit(tx, { organizationId: input.organizationId, actorId: input.actorId, action, objectType, objectId, after });
}
