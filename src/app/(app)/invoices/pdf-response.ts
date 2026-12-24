import "server-only";
import type { InvoiceKind } from "@/generated/prisma/enums";
import { requireMember } from "@/lib/session";
import { loadInvoicePdf } from "@/modules/operations/invoice-pdf-data";

/** The PDF download for one invoice or bill, for members of its organization only. */
export async function invoicePdfResponse(kind: InvoiceKind, id: string): Promise<Response> {
  const { organization } = await requireMember();
  const loaded = await loadInvoicePdf(organization.id, kind, id);
  if (!loaded) return new Response("Not found", { status: 404 });
  return new Response(loaded.bytes.buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/pdf",
      // "inline" opens it in the browser's PDF viewer, which also offers Download and Print.
      "Content-Disposition": `inline; filename="${loaded.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
