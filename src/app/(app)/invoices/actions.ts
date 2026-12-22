"use server";

/**
 * Server actions for invoices AND bills (the form says which). Members and up can create,
 * record, void and take payments; viewers can only look.
 */
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { InvoiceKind } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { PostingError } from "@/modules/finance/post-entry";
import { readCheckNumber } from "@/modules/operations/checks";
import {
  billApprovalStep,
  deleteDraft,
  recordInvoice,
  SimilarBillError,
  recordPayment,
  saveDraft,
  undoPayment,
  voidInvoice,
  type DraftInput,
} from "@/modules/operations/invoice-posting";
import { kindWords, parsePrice, parseQuantity } from "@/modules/operations/invoices";

export type LineText = { description: string; quantity: string; price: string; accountId: string };
export type InvoiceFormText = {
  entityId: string;
  contactId: string;
  reference: string;
  issueDate: string;
  dueDate: string;
  locationId: string;
  memo: string;
  lines: LineText[];
};
export type InvoiceFormState = { error?: string; values?: InvoiceFormText };
export type ActionState = { error?: string; done?: string; similar?: boolean };

const kindOf = (form: FormData): InvoiceKind => (form.get("kind") === "BILL" ? "BILL" : "INVOICE");

function readForm(form: FormData): InvoiceFormText {
  const text = (k: string) => String(form.get(k) ?? "");
  const count = Math.min(Number(text("lineCount")) || 0, 50);
  const lines: LineText[] = [];
  for (let i = 0; i < count; i++) {
    lines.push({ description: text(`description_${i}`), quantity: text(`quantity_${i}`), price: text(`price_${i}`), accountId: text(`account_${i}`) });
  }
  return {
    entityId: text("entityId"),
    contactId: text("contactId"),
    reference: text("reference"),
    issueDate: text("issueDate"),
    dueDate: text("dueDate"),
    locationId: text("locationId"),
    memo: text("memo"),
    lines,
  };
}

/** Saves a draft, and with intent "record" also records it in the books. Then opens it. */
export async function saveInvoice(_prev: InvoiceFormState, form: FormData): Promise<InvoiceFormState> {
  const ctx = await requireRole("MEMBER");
  const kind = kindOf(form);
  const values = readForm(form);
  const fail = (error: string): InvoiceFormState => ({ error, values });
  const entity = await db.entity.findFirst({ where: { id: values.entityId, organizationId: ctx.organization.id } });
  if (!entity) return fail("Choose a company.");
  const issueDate = parseEntryDate(values.issueDate);
  const dueDate = parseEntryDate(values.dueDate);
  if (!issueDate) return fail("Enter the date.");
  if (!dueDate) return fail("Enter the due date.");
  if (values.memo.length > 1000) return fail("The note is too long (1,000 characters at most).");
  if (values.reference.length > 60) return fail("The reference is too long.");

  // Blank rows are skipped; a half-filled row is a mistake worth pointing out.
  const lines: DraftInput["lines"] = [];
  for (const [i, l] of values.lines.entries()) {
    const blank = !l.description.trim() && !l.price.trim() && !l.accountId;
    if (blank) continue;
    const row = `Line ${i + 1}`;
    if (!l.description.trim()) return fail(`${row}: add a description.`);
    const quantityMilli = parseQuantity(l.quantity || "1");
    if (quantityMilli === null) return fail(`${row}: the quantity must be a number above zero (up to 3 decimals).`);
    const unitPrice = parsePrice(l.price, entity.currency);
    if (unitPrice === null) return fail(`${row}: enter the price as a number, e.g. 12.50.`);
    if (!l.accountId) return fail(`${row}: choose an account.`);
    lines.push({ description: l.description, quantityMilli, unitPrice, accountId: l.accountId });
  }
  if (lines.length === 0) return fail("Add at least one line.");

  const record = form.get("intent") === "record";
  const invoiceId = String(form.get("invoiceId") ?? "") || undefined;
  let id: string;
  try {
    // The draft is saved first, so a refusal when recording never loses what was typed.
    id = await db.$transaction(async (tx) => {
      const saved = await saveDraft(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        invoiceId,
        draft: {
          kind,
          entityId: entity.id,
          contactId: values.contactId,
          reference: values.reference,
          issueDate,
          dueDate,
          locationId: values.locationId || null,
          memo: values.memo,
          lines,
        },
      });
      return saved.id;
    });
  } catch (e) {
    if (e instanceof PostingError) return fail(e.message);
    throw e;
  }
  let notice = "";
  if (record) {
    try {
      notice = await recordWithChecks(ctx, id, false);
    } catch (e) {
      if (!(e instanceof PostingError)) throw e;
      const q = new URLSearchParams({ error: e.message, ...(e instanceof SimilarBillError ? { similar: "1" } : {}) });
      redirect(`${kindWords[kind].path}/${id}?${q}`);
    }
  }
  redirect(`${kindWords[kind].path}/${id}${notice ? `?${new URLSearchParams({ done: notice })}` : ""}`);
}

/**
 * Records a draft, with the bill rules: bill approval (when on, the first press asks for
 * approval) and the duplicate check. Returns what to tell the person.
 */
async function recordWithChecks(ctx: Awaited<ReturnType<typeof requireRole>>, invoiceId: string, allowSimilar: boolean): Promise<string> {
  return db.$transaction(async (tx) => {
    const step = await billApprovalStep(tx, { organizationId: ctx.organization.id, invoiceId, actorId: ctx.user.id, role: ctx.role });
    if (step === "submitted") return "Sent for approval. An admin or owner other than you records it.";
    await recordInvoice(tx, { organizationId: ctx.organization.id, invoiceId, actorId: ctx.user.id, allowSimilar });
    return "Recorded in the books.";
  });
}

async function run(form: FormData, work: (ctx: Awaited<ReturnType<typeof requireRole>>, id: string) => Promise<string>): Promise<ActionState> {
  const ctx = await requireRole("MEMBER");
  try {
    const done = await work(ctx, String(form.get("id") ?? ""));
    refresh();
    return { done };
  } catch (e) {
    if (e instanceof SimilarBillError) return { error: e.message, similar: true };
    if (e instanceof PostingError) return { error: e.message };
    throw e;
  }
}

/** Records a draft in the books (or, with bill approval on, asks for approval). */
export async function recordAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  return run(form, (ctx, id) => recordWithChecks(ctx, id, form.get("allowSimilar") === "on"));
}

/** Voids a recorded, unpaid invoice or bill (its entry is reversed). */
export async function voidAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  if (form.get("confirm") !== "yes") return { error: "Tick the box to confirm." };
  return run(form, async (ctx, id) => {
    await db.$transaction((tx) => voidInvoice(tx, { organizationId: ctx.organization.id, invoiceId: id, actorId: ctx.user.id, date: new Date() }));
    return "Voided. Its entry was reversed.";
  });
}

/** Deletes a draft, then goes back to the list. */
export async function deleteDraftAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const kind = kindOf(form);
  await db.$transaction((tx) => deleteDraft(tx, { organizationId: ctx.organization.id, invoiceId: String(form.get("id") ?? ""), actorId: ctx.user.id }));
  redirect(`${kindWords[kind].path}?status=draft`);
}

/** Records a payment (all or part of what's owed). */
export async function paymentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  return run(form, async (ctx, id) => {
    const invoice = await db.invoice.findFirst({ where: { id, entity: { organizationId: ctx.organization.id } }, include: { entity: true } });
    if (!invoice) throw new PostingError("Not found.");
    const date = parseEntryDate(String(form.get("date") ?? ""));
    if (!date) throw new PostingError("Enter the date of the payment.");
    const amount = parsePrice(String(form.get("amount") ?? ""), invoice.entity.currency);
    if (amount === null || amount === 0n) throw new PostingError("Enter the amount paid, e.g. 250.00.");
    const check = readCheckNumber(String(form.get("checkNumber") ?? ""));
    if ("error" in check) throw new PostingError(check.error);
    await db.$transaction((tx) =>
      recordPayment(tx, { organizationId: ctx.organization.id, invoiceId: id, date, amount, accountId: String(form.get("accountId") ?? ""), actorId: ctx.user.id, checkNumber: check.number }),
    );
    return check.number !== null ? `Payment recorded. Print check #${check.number} from the Payments list.` : "Payment recorded.";
  });
}

/** Undoes a payment (its entry is reversed). */
export async function undoPaymentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  return run(form, async (ctx) => {
    await db.$transaction((tx) =>
      undoPayment(tx, { organizationId: ctx.organization.id, paymentId: String(form.get("paymentId") ?? ""), actorId: ctx.user.id, date: new Date() }),
    );
    return "Payment undone.";
  });
}
