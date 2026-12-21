"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { createLoan, matchLoanPayment, recordLoanPayment, setLoanArchived, undoLoanPayment, updateLoan, type LoanInput } from "@/modules/finance/loan-data";
import { PostingError } from "@/modules/finance/post-entry";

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

export async function archiveLoanAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const loanId = text(form, "loan");
  const archive = text(form, "archive") === "yes";
  const r = await setLoanArchived(ctx, loanId, archive);
  if ("error" in r) back(loanId, "error", r.error);
  back(loanId, "done", archive ? "Loan archived." : "Loan restored.");
}
