"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { PostingError } from "@/modules/finance/post-entry";
import { readCost, readQuantity } from "@/modules/inventory/inventory";
import { formatPoNumber } from "@/modules/purchasing/purchasing";
import { createOrder, ordersFromPar, receiveOrder, setOrderStatus, updateOrder, type OrderInput } from "@/modules/purchasing/purchasing-data";
import { emailOrder } from "@/modules/purchasing/po-email-data";

export type OrderFormState = { error?: string };
const text = (form: FormData, k: string) => String(form.get(k) ?? "");
const go = (path: string, key: "error" | "done", message: string): never => {
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query);
  params.set(key, message);
  redirect(`${base}?${params}`);
};
const today = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
};

function readOrder(form: FormData): OrderInput {
  const orderDate = parseEntryDate(text(form, "orderDate"));
  if (!orderDate) throw new PostingError("Enter the order date.");
  const expectedText = text(form, "expectedDate");
  const expectedDate = expectedText ? parseEntryDate(expectedText) : null;
  if (expectedText && !expectedDate) throw new PostingError("The expected date isn't a date.");
  const items = form.getAll("line_item").map(String);
  const descriptions = form.getAll("line_description").map(String);
  const quantities = form.getAll("line_quantity").map(String);
  const costs = form.getAll("line_cost").map(String);
  const accounts = form.getAll("line_account").map(String);
  const lines: OrderInput["lines"] = [];
  descriptions.forEach((description, i) => {
    if (!description.trim() && !items[i] && !quantities[i]?.trim()) return; // an empty row
    const q = readQuantity(quantities[i] ?? "");
    const c = readCost(costs[i] ?? "");
    if (q === null || q <= 0n) throw new PostingError(`Line ${i + 1}: enter a quantity.`);
    if (c === null) throw new PostingError(`Line ${i + 1}: enter the cost of one unit, e.g. 48.00.`);
    if (!accounts[i]) throw new PostingError(`Line ${i + 1}: choose an account.`);
    lines.push({ itemId: items[i] || null, description, quantityMilli: q, unitCost: c, accountId: accounts[i] });
  });
  return { entityId: text(form, "entityId"), contactId: text(form, "contactId"), locationId: text(form, "locationId") || null, orderDate, expectedDate, memo: text(form, "memo") || null, lines };
}

/** Saves a new order or changes to one (members and up); opens the order. */
export async function saveOrderAction(_prev: OrderFormState, form: FormData): Promise<OrderFormState> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  let target: string;
  try {
    const input = readOrder(form);
    if (id) {
      await updateOrder(ctx.organization.id, ctx.user.id, id, input);
      target = id;
    } else {
      target = (await createOrder(ctx.organization.id, ctx.user.id, input)).id;
    }
  } catch (e) {
    if (e instanceof PostingError) return { error: e.message };
    throw e;
  }
  go(`/purchasing/${target}`, "done", "Saved.");
  return {};
}

async function attempt(back: string, work: () => Promise<{ path: string; message: string }>) {
  let r: { path: string; message: string };
  try {
    r = await work();
  } catch (e) {
    if (e instanceof PostingError) go(back, "error", e.message);
    throw e;
  }
  go(r.path, "done", r.message);
}

export async function orderStatusAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  const asked = text(form, "to");
  const to = asked === "CANCELLED" ? "CANCELLED" : asked === "RECEIVED" ? "RECEIVED" : "SENT";
  await attempt(`/purchasing/${id}`, async () => {
    await setOrderStatus(ctx.organization.id, ctx.user.id, id, to);
    return { path: `/purchasing/${id}`, message: to === "SENT" ? "Marked as sent." : to === "RECEIVED" ? "Closed: nothing more is coming." : "Cancelled." };
  });
}

/** Emails the order to the vendor with its PDF (members; email must be set up). */
export async function emailOrderAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  await attempt(`/purchasing/${id}`, async () => {
    const r = await emailOrder({ organizationId: ctx.organization.id, actor: ctx.user, id });
    if (r.error) throw new PostingError(r.error);
    return { path: `/purchasing/${id}`, message: `Emailed to ${r.sentTo}. Their reply comes to you.` };
  });
}

export async function receiveAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  await attempt(`/purchasing/${id}`, async () => {
    const billDate = parseEntryDate(text(form, "billDate"));
    if (!billDate) throw new PostingError("Enter the bill's date.");
    const lines = await db.purchaseOrderLine.findMany({ where: { orderId: id, order: { entity: { organizationId: ctx.organization.id } } }, select: { id: true, description: true } });
    const received = new Map<string, { quantityMilli: bigint; unitCost: bigint }>();
    for (const l of lines) {
      const q = readQuantity(text(form, `got_${l.id}`) || "0");
      const c = readCost(text(form, `cost_${l.id}`));
      if (q === null) throw new PostingError(`${l.description}: enter what arrived (0 if nothing).`);
      if (c === null) throw new PostingError(`${l.description}: enter the cost of one unit.`);
      received.set(l.id, { quantityMilli: q, unitCost: c });
    }
    const r = await receiveOrder(ctx.organization.id, ctx.user.id, id, {
      received,
      reference: text(form, "reference") || null,
      billDate,
      record: form.get("record") === "on",
      updateCosts: form.get("updateCosts") === "on",
      finish: form.get("finish") === "on",
    });
    const costs = r.costChanges ? ` ${r.costChanges} item cost${r.costChanges === 1 ? "" : "s"} updated.` : "";
    return {
      path: `/purchasing/${id}`,
      message: `${r.status === "PARTIAL" ? "Part of the order is in; the rest stays open. " : ""}${r.recorded ? "Received, and the bill is recorded." : r.waitingApproval ? "Received. The bill is a draft: bills need approval." : "Received. The bill is a draft to check and record."}${costs}`,
    };
  });
}

export async function fromParAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entityId");
  await attempt(`/purchasing?entity=${entity}`, async () => {
    const r = await ordersFromPar(ctx.organization.id, ctx.user.id, entity, text(form, "locationId"), today());
    const skipped = [
      r.noVendor.length ? `No usual vendor: ${r.noVendor.join(", ")}.` : "",
      r.noAccount.length ? `No cost account: ${r.noAccount.join(", ")}.` : "",
    ].filter(Boolean).join(" ");
    if (r.made.length === 0) return { path: `/purchasing?entity=${entity}`, message: `Nothing is below par at the last count.${skipped ? ` ${skipped}` : ""}` };
    return {
      path: `/purchasing?entity=${entity}`,
      message: `Made ${r.made.map((m) => formatPoNumber(m.number)).join(", ")} as drafts.${skipped ? ` Left out: ${skipped}` : ""}`,
    };
  });
}
