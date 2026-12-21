import { recordAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { money, toDecimalString } from "@/lib/money";
import { requireMember } from "@/lib/session";
import { paymentListRows } from "@/modules/operations/bills";
import { openBills } from "@/modules/operations/bill-pay-data";
import { formatInvoiceNumber } from "@/modules/operations/invoices";

/** The unpaid bills of one company as a CSV payment list: ?entity=. Audited. */
export async function GET(request: Request) {
  const { organization, user } = await requireMember();
  const entityId = new URL(request.url).searchParams.get("entity") ?? "";
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: organization.id }, select: { id: true, name: true, currency: true } });
  if (!entity) return new Response("Not found", { status: 404 });
  const bills = await openBills(entity.id);
  const csv = toCsv(
    paymentListRows(
      bills,
      new Date(),
      (c) => toDecimalString(money(c, entity.currency)),
      (n) => formatInvoiceNumber("BILL", n),
    ),
  );
  await recordAudit(db, {
    organizationId: organization.id,
    actorId: user.id,
    action: "export",
    objectType: "BillPaymentList",
    objectId: entity.id,
    after: { bills: bills.length },
  });
  const today = new Date().toISOString().slice(0, 10);
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="Bills to pay ${today}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
