"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { emailInvoice } from "@/modules/operations/invoice-email-data";
import { checkInvoicePayments, makePayLink } from "@/modules/operations/pay-link-data";

const back = (id: string, key: "error" | "done", message: string): never => redirect(`/invoices/${id}?${new URLSearchParams({ [key]: message })}`);

/** Makes the invoice's "Pay online" link (members). */
export async function makePayLinkAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const id = String(form.get("id") ?? "");
  const r = await makePayLink(ctx, id);
  if ("error" in r) return back(id, "error", r.error);
  back(id, "done", "Pay link made. Copy it into your email to the customer, or send the PDF, which shows it.");
}

/** Emails the invoice PDF (and its pay link, when online payments are connected) to the customer (members). */
export async function emailInvoiceAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const id = String(form.get("id") ?? "");
  const r = await emailInvoice(ctx, id);
  if ("error" in r) return back(id, "error", r.error);
  back(id, "done", `Emailed to ${r.sentTo}${r.withPayLink ? ", with the pay link" : ""}. Replies come to you.`);
}

/** Asks Stripe about the invoice's payment pages and records anything paid (members). */
export async function checkPaymentsAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const id = String(form.get("id") ?? "");
  const r = await checkInvoicePayments(ctx, id);
  if ("error" in r) return back(id, "error", r.error);
  const recorded = r.outcomes.filter((o) => o === "recorded").length;
  const review = r.outcomes.filter((o) => o === "review").length;
  if (review) back(id, "error", `A payment on Stripe couldn't be recorded by itself: see Online payment below.`);
  back(id, "done", recorded ? `Recorded ${recorded} online payment${recorded === 1 ? "" : "s"}.` : r.outcomes.length ? "Nothing paid yet." : "No payment pages are waiting.");
}
