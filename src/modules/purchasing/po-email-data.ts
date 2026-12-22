import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { emailConfigured, sendEmail } from "@/lib/email";
import { purchaseOrderEmail, readEmailAddress } from "@/lib/email-format";
import { toDateInput } from "@/modules/finance/journal";
import { poPdf } from "./po-pdf";
import { formatPoNumber } from "./purchasing";
import { setOrderStatus } from "./purchasing-data";

/** An order of the organization and its PDF (null when it isn't theirs). */
export async function loadOrderPdf(organizationId: string, id: string) {
  const order = await db.purchaseOrder.findFirst({
    where: { id, entity: { organizationId } },
    include: { entity: true, contact: true, location: true, lines: { orderBy: { position: "asc" } } },
  });
  if (!order) return null;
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
  const filename = `${formatPoNumber(order.number)} ${order.contact.name}`.replace(/[^\w .-]+/g, "").trim() || "order";
  return { order, bytes, filename: `${filename}.pdf` };
}

/**
 * Emails a draft or sent order to the vendor's email (on their contact page) with the PDF, replies
 * going to the person who sent it. A draft becomes "sent". Outbox kind "purchase-order:<id>".
 */
export async function emailOrder(p: { organizationId: string; actor: { id: string; name: string; email: string }; id: string }): Promise<{ sentTo?: string; error?: string }> {
  if (!emailConfigured()) return { error: "Email isn't set up (Settings → Email)." };
  const loaded = await loadOrderPdf(p.organizationId, p.id);
  if (!loaded) return { error: "Order not found." };
  const { order, bytes, filename } = loaded;
  if (order.status !== "DRAFT" && order.status !== "SENT") return { error: "Only an order that hasn't arrived can be emailed." };
  if (order.lines.length === 0) return { error: "The order has no lines." };
  const to = readEmailAddress(order.contact.email);
  if (!to) return { error: `Add an email for ${order.contact.name} on their contact page first.` };
  const company = order.entity.legalName ?? order.entity.name;
  const msg = purchaseOrderEmail({
    number: formatPoNumber(order.number),
    company,
    vendorName: order.contact.name,
    shop: order.location?.name ?? null,
    expectedDate: order.expectedDate ? toDateInput(order.expectedDate) : null,
    sentBy: p.actor.name,
    replyTo: p.actor.email,
  });
  const r = await sendEmail({ organizationId: p.organizationId, kind: `purchase-order:${order.id}`, to: [to], ...msg, replyTo: p.actor.email, attachments: [{ filename, content: bytes }] });
  if (!r.sent) return { error: r.error ?? "The email couldn't be sent." };
  if (order.status === "DRAFT") await setOrderStatus(p.organizationId, p.actor.id, order.id, "SENT");
  await recordAudit(db, { organizationId: p.organizationId, actorId: p.actor.id, action: "update", objectType: "PurchaseOrder", objectId: order.id, after: { emailedToVendor: true } });
  return { sentTo: to };
}
