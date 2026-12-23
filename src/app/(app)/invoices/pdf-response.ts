import "server-only";
import type { InvoiceKind } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { invoicePdf } from "@/modules/operations/invoice-pdf";
import { formatInvoiceNumber } from "@/modules/operations/invoices";
import { siteOrigin } from "@/modules/scheduling/staff-auth-data";

/** The PDF download for one invoice or bill, for members of its organization only. */
export async function invoicePdfResponse(kind: InvoiceKind, id: string): Promise<Response> {
  const { organization } = await requireMember();
  const invoice = await db.invoice.findFirst({
    where: { id, kind, entity: { organizationId: organization.id } },
    include: { entity: true, contact: true, location: true, lines: { orderBy: { position: "asc" } } },
  });
  if (!invoice) return new Response("Not found", { status: 404 });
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
    payUrl: invoice.payToken ? `${await siteOrigin()}/pay/${invoice.payToken}` : null,
  });
  const name = `${formatInvoiceNumber(kind, invoice.number)} ${invoice.contact.name}`.replace(/[^\w .-]+/g, "").trim() || "document";
  return new Response(bytes.buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      // "inline" opens it in the browser's PDF viewer, which also offers Download and Print.
      "Content-Disposition": `inline; filename="${name}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
