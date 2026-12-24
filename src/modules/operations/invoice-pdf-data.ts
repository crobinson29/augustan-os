import "server-only";
import type { InvoiceKind } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { toDateInput } from "@/modules/finance/journal";
import { invoicePdf } from "@/modules/operations/invoice-pdf";
import { formatInvoiceNumber } from "@/modules/operations/invoices";
import { siteOrigin } from "@/modules/scheduling/staff-auth-data";

/** One invoice or bill of the organization as a PDF (download and email share it). Null when it isn't theirs. */
export async function loadInvoicePdf(organizationId: string, kind: InvoiceKind, id: string) {
  const invoice = await db.invoice.findFirst({
    where: { id, kind, entity: { organizationId } },
    include: { entity: true, contact: true, location: true, lines: { orderBy: { position: "asc" } } },
  });
  if (!invoice) return null;
  const payUrl = invoice.payToken ? `${await siteOrigin()}/pay/${invoice.payToken}` : null;
  const bytes = invoicePdf({
    kind,
    number: invoice.number,
    status: invoice.status,
    currency: invoice.entity.currency,
    company: invoice.entity.legalName ?? invoice.entity.name,
    contact: { name: invoice.contact.name, address: invoice.contact.address, email: invoice.contact.email },
    issueDate: toDateInput(invoice.issueDate),
    dueDate: toDateInput(invoice.dueDate),
    reference: invoice.reference,
    location: invoice.location?.name ?? null,
    memo: invoice.memo,
    lines: invoice.lines,
    total: invoice.total,
    amountPaid: invoice.amountPaid,
    payUrl,
  });
  const name = `${formatInvoiceNumber(kind, invoice.number)} ${invoice.contact.name}`.replace(/[^\w .-]+/g, "").replace(/[. ]+$/, "").trim() || "document";
  return { invoice, bytes, filename: `${name}.pdf`, payUrl };
}
