"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { addRateChange, createLoan, matchLoanPayment, removeRateChange, recordExtraPayment, recordLoanPayment, setLoanArchived, undoExtraPayment, undoLoanPayment, updateLoan, type LoanInput } from "@/modules/finance/loan-data";
import { db } from "@/lib/db";
import { parseMoney } from "@/lib/money";
import { PostingError } from "@/modules/finance/post-entry";
import { formatRateMilli, readRate } from "@/modules/finance/loans";

// Loans: admins and owners set them up and undo payments; members and above record payments
// (like any other transaction).

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

export type LoanFormState = { error?: string; values?: Record<string, string> };

function inputFrom(form: FormData): LoanInput {
  return {
    name: text(form, "name"),
    lender: text(form, "lender"),
    note: text(form, "note"),
    kind: text(form, "kind"),
    principal: text(form, "principal"),
    rate: text(form, "rate"),
    firstPaymentDate: text(form, "firstPaymentDate"),
    termMonths: text(form, "termMonths"),
    payment: text(form, "payment"),
    loanAccountId: text(form, "loanAccountId"),
    interestAccountId: text(form, "interestAccountId"),
    paidFromAccountId: text(form, "paidFromAccountId"),
  };
}

export async function saveLoanAction(_prev: LoanFormState, form: FormData): Promise<LoanFormState> {
  const ctx = await requireRole("ADMIN");
  const input = inputFrom(form);
  const id = text(form, "id");
  const result = id ? await updateLoan(ctx, id, input) : await createLoan(ctx, text(form, "entity"), input);
  if ("error" in result) return { error: result.error, values: { ...input, entity: text(form, "entity") } };
  redirect(`/loans/${result.id}?done=${encodeURIComponent(id ? "Loan saved." : "Loan added. Its payments are below.")}`);
}

function back(loanId: string, key: "error" | "done", message: string): never {
  redirect(`/loans/${loanId}?${new URLSearchParams({ [key]: message })}`);
}

async function attempt<T>(loanId: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof PostingError) back(loanId, "error", e.message);
    throw e;
  }
}

export async function recordPaymentAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const loanId = text(form, "loan");
  const date = text(form, "date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) back(loanId, "error", "Give the date the payment was made.");
  const r = await attempt(loanId, () => recordLoanPayment(ctx, loanId, Number(text(form, "number")), date, text(form, "paidFrom")));
  back(loanId, "done", `Payment #${r.number} recorded as JE-${String(r.entryNumber).padStart(4, "0")}.`);
}

export async function matchPaymentAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const loanId = text(form, "loan");
  const r = await attempt(loanId, () => matchLoanPayment(ctx, loanId, Number(text(form, "number")), text(form, "entry"), text(form, "moveInterest") === "yes"));
  back(loanId, "done", `Payment #${r.number} matched to JE-${String(r.entryNumber).padStart(4, "0")}.`);
}

export async function undoPaymentAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const loanId = text(form, "loan");
  const today = new Date().toISOString().slice(0, 10);
  const r = await attempt(loanId, () => undoLoanPayment(ctx, loanId, today));
  back(loanId, "done", `Payment #${r.number} undone.`);
}

/** Extra principal paid on a loan (members): the schedule after it is worked out again. */
export async function extraPaymentAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const loanId = text(form, "loan");
  const date = text(form, "date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) back(loanId, "error", "Give the date the extra payment was made.");
  const loan = await db.loan.findFirst({ where: { id: loanId, entity: { organizationId: ctx.organization.id } }, select: { entity: { select: { currency: true } } } });
  if (!loan) back(loanId, "error", "That loan wasn't found.");
  let amount: bigint;
  try {
    amount = parseMoney(text(form, "amount"), loan!.entity.currency).amount;
  } catch {
    return back(loanId, "error", "Enter the extra amount paid, e.g. 2500.00.");
  }
  const today = new Date().toISOString().slice(0, 10);
  const r = await attempt(loanId, () => recordExtraPayment(ctx, loanId, date, amount, text(form, "paidFrom"), today));
  back(loanId, "done", `Extra payment recorded as JE-${String(r.entryNumber).padStart(4, "0")}. The payments after it are worked out again.`);
}

/** Undoes an extra payment (admins). */
export async function undoExtraPaymentAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const loanId = text(form, "loan");
  const today = new Date().toISOString().slice(0, 10);
  await attempt(loanId, () => undoExtraPayment(ctx, loanId, text(form, "extra"), today));
  back(loanId, "done", "Extra payment undone.");
}

/** A variable-rate loan's new rate from a date (members): later payments are worked out again; nothing is posted. */
export async function addRateChangeAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const loanId = text(form, "loan");
  const fromDate = text(form, "fromDate");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) back(loanId, "error", "Give the date the new rate starts.");
  const rateMilli = readRate(text(form, "rate"));
  if (rateMilli === null) back(loanId, "error", "Give the yearly interest rate, like 8.25 (up to 3 decimals, at most 40%).");
  const note = text(form, "note").trim().slice(0, 200) || null;
  await attempt(loanId, () => addRateChange(ctx, loanId, fromDate, rateMilli!, note));
  back(loanId, "done", `New rate ${formatRateMilli(rateMilli!)} from ${fromDate}. The payments from then on are worked out again.`);
}

/** Removes a rate change no recorded payment used (admins). */
export async function removeRateChangeAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const loanId = text(form, "loan");
  await attempt(loanId, () => removeRateChange(ctx, loanId, text(form, "change")));
  back(loanId, "done", "Rate change removed.");
}

export async function archiveLoanAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const loanId = text(form, "loan");
  const archive = text(form, "archive") === "yes";
  const r = await setLoanArchived(ctx, loanId, archive);
  if ("error" in r) back(loanId, "error", r.error);
  back(loanId, "done", archive ? "Loan archived." : "Loan restored.");
}
