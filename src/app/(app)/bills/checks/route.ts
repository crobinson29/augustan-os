import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { checksPdf } from "@/modules/operations/check-pdf";
import { checksFrom } from "@/modules/operations/checks";
import { formatInvoiceNumber } from "@/modules/operations/invoices";

/** Bill payments made by check, as checks to print (?payments=<id>,<id>). Members of the organization only. */
export async function GET(request: Request) {
  const { organization, user } = await requireMember();
  const ids = (new URL(request.url).searchParams.get("payments") ?? "").split(",").filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 200);
  if (!ids.length) return new Response("Choose payments to print.", { status: 400 });
  const payments = await db.invoicePayment.findMany({
    where: { id: { in: ids }, checkNumber: { not: null }, undoEntryId: null, invoice: { kind: "BILL", entity: { organizationId: organization.id } } },
    include: { invoice: { select: { number: true, reference: true, entityId: true, entity: true, contact: { select: { name: true, address: true } } } } },
  });
  if (!payments.length) return new Response("Not found", { status: 404 });
  const entity = payments[0].invoice.entity;
  if (payments.some((p) => p.invoice.entityId !== entity.id)) return new Response("Print one company's checks at a time.", { status: 400 });
  const checks = checksFrom(
    payments.map((p) => ({
      id: p.id,
      checkNumber: p.checkNumber!,
      accountId: p.accountId,
      date: toDateInput(p.date),
      amount: p.amount,
      payee: p.invoice.contact.name,
      payeeAddress: p.invoice.contact.address,
      bill: formatInvoiceNumber("BILL", p.invoice.number),
      reference: p.invoice.reference,
    })),
  );
  const settings = await db.payrollSettings.findUnique({ where: { entityId: entity.id }, select: { employerAddress: true } });
  const bytes = checksPdf({ company: entity.legalName ?? entity.name, companyAddress: settings?.employerAddress ?? null, currency: entity.currency, checks });
  await recordAudit(db, {
    organizationId: organization.id,
    actorId: user.id,
    action: "export",
    objectType: "BillChecks",
    objectId: entity.id,
    after: { checks: checks.map((c) => c.checkNumber), payments: payments.length },
  });
  const name = checks.length === 1 ? `Check ${checks[0].checkNumber}` : `Checks ${checks[0].checkNumber}-${checks[checks.length - 1].checkNumber}`;
  return new Response(bytes.buffer as ArrayBuffer, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}.pdf"`, "Cache-Control": "private, no-store" },
  });
}
