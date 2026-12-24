import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { emailConfigured, sendEmail } from "@/lib/email";
import { invoiceEmail, readEmailAddress } from "@/lib/email-format";
import { formatMoney, money } from "@/lib/money";
import type { MemberContext } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { loadInvoicePdf } from "@/modules/operations/invoice-pdf-data";
import { balanceDue, formatInvoiceNumber } from "@/modules/operations/invoices";
import { makePayLink } from "@/modules/operations/pay-link-data";

/** Outbox kinds start with this, so the invoice page can say when it was last emailed. */
const kindPrefix = (invoiceId: string) => `invoice:${invoiceId}:`;

/**
 * Emails a recorded invoice to the customer's contact email with its PDF (members). An open invoice of a company
 * with online payments connected gets its pay link first, so the email and the PDF carry it. Replies go to the sender.
 */
export async function emailInvoice(ctx: MemberContext, invoiceId: string): Promise<{ error: string } | { sentTo: string; withPayLink: boolean }> {
  if (!emailConfigured()) return { error: "Email isn't set up (Settings → Email)." };
  const first = await db.invoice.findFirst({
    where: { id: invoiceId, kind: "INVOICE", entity: { organizationId: ctx.organization.id } },
    select: { id: true, status: true, payToken: true, contact: { select: { name: true, email: true } }, entity: { select: { invoicePaySettings: { select: { id: true } } } } },
  });
  if (!first) return { error: "Invoice not found." };
  if (first.status !== "OPEN" && first.status !== "PAID") return { error: "Only a recorded invoice can be emailed (record the draft first)." };
  const to = readEmailAddress(first.contact.email);
  if (!to) return { error: `Add an email for ${first.contact.name} on their contact page first.` };
  if (first.status === "OPEN" && !first.payToken && first.entity.invoicePaySettings) {
    const made = await makePayLink(ctx, first.id);
    if ("error" in made) return made;
  }
  const loaded = await loadInvoicePdf(ctx.organization.id, "INVOICE", first.id);
  if (!loaded) return { error: "Invoice not found." };
  const { invoice, bytes, filename } = loaded;
  const paid = invoice.status === "PAID";
  const payUrl = paid ? null : loaded.payUrl;
  const msg = invoiceEmail({
    number: formatInvoiceNumber("INVOICE", invoice.number),
    company: invoice.entity.legalName ?? invoice.entity.name,
    customerName: invoice.contact.name,
    balance: formatMoney(money(balanceDue(invoice), invoice.entity.currency)),
    dueDate: toDateInput(invoice.dueDate),
    paid,
    payUrl,
    sentBy: ctx.user.name,
    replyTo: ctx.user.email,
  });
  const r = await sendEmail({
    organizationId: ctx.organization.id,
    kind: `${kindPrefix(invoice.id)}${Date.now()}`,
    to: [to],
    ...msg,
    replyTo: ctx.user.email,
    attachments: [{ filename, content: bytes }],
  });
  if (!r.sent) return { error: r.error ?? "The email couldn't be sent." };
  await recordAudit(db, {
    organizationId: ctx.organization.id,
    actorId: ctx.user.id,
    action: "update",
    objectType: "Invoice",
    objectId: invoice.id,
    after: { emailedToCustomer: true, withPayLink: Boolean(payUrl) },
  });
  return { sentTo: to, withPayLink: Boolean(payUrl) };
}

/** When the invoice was last emailed, and to whom (sent emails only). */
export async function lastInvoiceEmail(organizationId: string, invoiceId: string) {
  return db.outboundEmail.findFirst({
    where: { organizationId, kind: { startsWith: kindPrefix(invoiceId) }, sentAt: { not: null } },
    orderBy: { sentAt: "desc" },
    select: { to: true, sentAt: true },
  });
}
