import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { poPdf } from "@/modules/purchasing/po-pdf";
import { formatPoNumber } from "@/modules/purchasing/purchasing";

/** The purchase order as a PDF, for members of its organization only. */
export async function GET(_request: Request, ctx: RouteContext<"/purchasing/[id]/pdf">) {
  const { organization } = await requireMember();
  const { id } = await ctx.params;
  const order = await db.purchaseOrder.findFirst({
    where: { id, entity: { organizationId: organization.id } },
    include: { entity: true, contact: true, location: true, lines: { orderBy: { position: "asc" } } },
  });
  if (!order) return new Response("Not found", { status: 404 });
  const bytes = poPdf({
    number: order.number,
    status: order.status,
    currency: order.entity.currency,
    company: order.entity.legalName ?? order.entity.name,
    shop: order.location ? { name: order.location.name, address: null } : null,
    vendor: { name: order.contact.name, address: order.contact.address, email: order.contact.email },
    orderDate: toDateInput(order.orderDate),
    expectedDate: order.expectedDate ? toDateInput(order.expectedDate) : null,
    memo: order.memo,
    lines: order.lines,
  });
  const name = `${formatPoNumber(order.number)} ${order.contact.name}`.replace(/[^\w .-]+/g, "").trim() || "order";
  return new Response(bytes.buffer as ArrayBuffer, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}.pdf"`, "Cache-Control": "private, no-store" },
  });
}
