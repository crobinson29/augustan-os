import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { lineValue, showQuantity } from "@/modules/inventory/inventory";
import { formatInvoiceNumber } from "@/modules/operations/invoices";
import { orderFormData } from "@/modules/purchasing/order-data";
import { formatPoNumber, poTotal, stillToCome } from "@/modules/purchasing/purchasing";
import { card, Notices, one, primary } from "../../inventory/shared";
import { emailConfigured } from "@/lib/email";
import { emailOrderAction, orderStatusAction, receiveAction } from "../actions";
import { OrderForm } from "../order-form";

const statusWords = { DRAFT: "Draft", SENT: "Sent to the vendor", PARTIAL: "Partly received", RECEIVED: "Received", CANCELLED: "Cancelled" } as const;

export default function Page({ params, searchParams }: PageProps<"/purchasing/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <Order params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Order({ params, searchParams }: { params: PageProps<"/purchasing/[id]">["params"]; searchParams: PageProps<"/purchasing/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const order = await db.purchaseOrder.findFirst({
    where: { id, entity: { organizationId: organization.id } },
    include: {
      lines: { orderBy: { position: "asc" }, include: { receiptLines: { select: { quantityMilli: true, unitCost: true } } } },
      contact: { select: { id: true, name: true, email: true } },
      location: { select: { name: true } },
      entity: { select: { id: true, currency: true, billApprovalRequired: true } },
      receipts: {
        orderBy: { receivedAt: "asc" },
        include: { bill: { select: { id: true, number: true, status: true, total: true } }, lines: { select: { quantityMilli: true } } },
      },
    },
  });
  if (!order) notFound();
  const fmt = (c: bigint) => formatMoney(money(c, order.entity.currency));
  const dec = (c: bigint) => toDecimalString(money(c, order.entity.currency));
  const canEdit = hasRole(role, "MEMBER");
  const open = order.status === "DRAFT" || order.status === "SENT";
  const receivable = open || order.status === "PARTIAL";
  const arrived = order.status === "PARTIAL" || order.status === "RECEIVED";
  // What the deliveries billed for a line, each at its own cost.
  const billed = (l: { receiptLines: { quantityMilli: bigint; unitCost: bigint }[] }) => l.receiptLines.reduce((t, r) => t + lineValue(r.quantityMilli, r.unitCost), 0n);
  const number = formatPoNumber(order.number);
  const data = canEdit && open ? await orderFormData(organization.id, order.entityId, order.entity.currency) : null;

  return (
    <>
      <PageHeader title={`${number} · ${order.contact.name}`} description={`${statusWords[order.status]} · ${fmt(poTotal(order.lines))}${order.location ? ` · for ${order.location.name}` : ""}`} />
      <div className="mt-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Link href={`/purchasing?entity=${order.entityId}`} className="underline">‹ Purchasing</Link>
          <a href={`/purchasing/${order.id}/pdf`} className="underline">PDF to send</a>
          {canEdit && open && emailConfigured() ? (
            <form action={emailOrderAction}>
              <input type="hidden" name="id" value={order.id} />
              <button className="underline" title={order.contact.email ? `To ${order.contact.email}` : "Add the vendor's email on their contact page first"}>
                Email to {order.contact.name}
              </button>
            </form>
          ) : null}
          {canEdit && order.status === "DRAFT" ? (
            <form action={orderStatusAction}><input type="hidden" name="id" value={order.id} /><input type="hidden" name="to" value="SENT" /><button className="underline">Mark as sent</button></form>
          ) : null}
          {canEdit && open ? (
            <form action={orderStatusAction}><input type="hidden" name="id" value={order.id} /><input type="hidden" name="to" value="CANCELLED" /><button className="text-bad underline">Cancel order</button></form>
          ) : null}
          {canEdit && order.status === "PARTIAL" ? (
            <form action={orderStatusAction}><input type="hidden" name="id" value={order.id} /><input type="hidden" name="to" value="RECEIVED" /><button className="underline">Nothing more is coming</button></form>
          ) : null}
        </div>
        <Notices error={one(query.error)} done={one(query.done)} />

        {order.receipts.length > 0 ? (
          <section className={`p-4 ${card}`}>
            <h2 className="mb-2 font-semibold">Deliveries</h2>
            <ul className="text-sm">
              {order.receipts.map((r, i) => (
                <li key={r.id} className="flex flex-wrap justify-between gap-3 border-t border-zinc-100 py-1.5 first:border-0 dark:border-zinc-900">
                  <span>
                    {i + 1}. Received {toDateInput(r.receivedAt)} · {r.lines.length} line{r.lines.length === 1 ? "" : "s"}
                    {r.reference ? <span className="text-zinc-500"> · vendor invoice {r.reference}</span> : null}
                  </span>
                  {r.bill ? (
                    <Link href={`/bills/${r.bill.id}`} className="underline">
                      Bill {formatInvoiceNumber("BILL", r.bill.number)} · {fmt(r.bill.total)} ({r.bill.status.toLowerCase()})
                    </Link>
                  ) : <span className="text-zinc-500">bill deleted</span>}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {receivable && canEdit && order.lines.length > 0 ? (
          <section className={`p-4 ${card}`}>
            <h2 className="mb-2 font-semibold">{order.status === "PARTIAL" ? "Receive the next delivery" : "Receive"}</h2>
            <form action={receiveAction} className="flex flex-col gap-3 text-sm">
              <input type="hidden" name="id" value={order.id} />
              <table className="w-full">
                <thead className="text-xs text-zinc-500">
                  <tr>
                    <th className="py-1 pr-3 text-left font-medium">Line</th>
                    <th className="py-1 pr-3 text-right font-medium">Ordered</th>
                    {order.status === "PARTIAL" ? <th className="py-1 pr-3 text-right font-medium">Still to come</th> : null}
                    <th className="py-1 pr-3 text-left font-medium">Arrived{order.status === "PARTIAL" ? " this time" : ""}</th>
                    <th className="py-1 pr-3 text-left font-medium">Cost each (from the vendor&apos;s invoice)</th>
                  </tr>
                </thead>
                <tbody>
                  {order.lines.map((l) => (
                    <tr key={l.id} className="border-t border-zinc-100 dark:border-zinc-900">
                      <td className="py-1.5 pr-3">{l.description}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{showQuantity(l.quantityMilli)} × {fmt(l.unitCost)}</td>
                      {order.status === "PARTIAL" ? <td className="py-1.5 pr-3 text-right tabular-nums">{showQuantity(stillToCome(l.quantityMilli, l.receivedMilli))}</td> : null}
                      <td className="py-1.5 pr-3"><input name={`got_${l.id}`} defaultValue={showQuantity(stillToCome(l.quantityMilli, l.receivedMilli))} inputMode="decimal" aria-label={`${l.description} arrived`} className={`${inputClass} mt-0 w-24`} /></td>
                      <td className="py-1.5 pr-3"><input name={`cost_${l.id}`} defaultValue={dec(l.receivedCost ?? l.unitCost)} inputMode="decimal" aria-label={`${l.description} cost`} className={`${inputClass} mt-0 w-28`} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap items-end gap-3">
                <label>
                  <span className="font-medium">Vendor&apos;s invoice number</span>
                  <input name="reference" className={inputClass} placeholder="e.g. INV-10421" />
                </label>
                <label>
                  <span className="font-medium">Bill date</span>
                  <input type="date" name="billDate" required defaultValue={toDateInput(new Date())} className={inputClass} />
                </label>
                <label className="flex items-center gap-2"><input type="checkbox" name="record" defaultChecked={!order.entity.billApprovalRequired} disabled={order.entity.billApprovalRequired} /> Record the bill now</label>
                <label className="flex items-center gap-2"><input type="checkbox" name="updateCosts" defaultChecked /> Update item costs from these prices</label>
                <label className="flex items-center gap-2"><input type="checkbox" name="finish" /> Nothing more is coming after this</label>
                <button className={primary}>Receive and make the bill</button>
              </div>
              <p className="text-xs text-zinc-500">
                The bill has one line per line that arrived, at the cost typed here. If less arrived than ordered, the order stays open as partly received for the next delivery, unless you tick “Nothing more is coming”. {order.entity.billApprovalRequired ? "Bills need approval, so it starts as a draft." : "Untick “Record the bill now” to check it first as a draft."}
              </p>
            </form>
          </section>
        ) : null}

        {data ? (
          <section className={`p-4 ${card}`}>
            <h2 className="mb-2 font-semibold">Change the order</h2>
            <OrderForm
              currency={order.entity.currency}
              initial={{
                id: order.id,
                entityId: order.entityId,
                contactId: order.contact.id,
                locationId: order.locationId ?? "",
                orderDate: toDateInput(order.orderDate),
                expectedDate: order.expectedDate ? toDateInput(order.expectedDate) : "",
                memo: order.memo ?? "",
                lines: order.lines.map((l) => ({ item: l.itemId ?? "", description: l.description, quantity: showQuantity(l.quantityMilli), cost: dec(l.unitCost), account: l.accountId })),
              }}
              {...data}
            />
          </section>
        ) : (
          <section className={`overflow-x-auto ${card}`}>
            <table className="w-full text-sm">
              <thead className="text-xs text-zinc-500">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Line</th>
                  <th className="py-2 pr-4 text-right font-medium">Ordered</th>
                  <th className="py-2 pr-4 text-right font-medium">Amount</th>
                  {arrived ? <th className="py-2 pr-4 text-right font-medium">Arrived</th> : null}
                  {arrived ? <th className="py-2 pr-4 text-right font-medium">Billed</th> : null}
                </tr>
              </thead>
              <tbody>
                {order.lines.map((l) => {
                  const differs = arrived && (l.receivedMilli !== l.quantityMilli || l.receivedCost !== l.unitCost);
                  return (
                    <tr key={l.id} className="border-t border-zinc-100 dark:border-zinc-900">
                      <td className="px-4 py-2">{l.description}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{showQuantity(l.quantityMilli)} × {fmt(l.unitCost)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{fmt(lineValue(l.quantityMilli, l.unitCost))}</td>
                      {arrived ? <td className={`py-2 pr-4 text-right tabular-nums ${differs ? "text-warn" : ""}`}>{showQuantity(l.receivedMilli ?? 0n)} × {fmt(l.receivedCost ?? l.unitCost)}</td> : null}
                      {arrived ? <td className="py-2 pr-4 text-right tabular-nums">{fmt(billed(l))}</td> : null}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-200 font-medium dark:border-zinc-800">
                  <td className="px-4 py-2">Total</td>
                  <td />
                  <td className="py-2 pr-4 text-right tabular-nums">{fmt(poTotal(order.lines))}</td>
                  {arrived ? <td /> : null}
                  {arrived ? <td className="py-2 pr-4 text-right tabular-nums">{fmt(order.lines.reduce((t, l) => t + billed(l), 0n))}</td> : null}
                </tr>
              </tfoot>
            </table>
            {order.memo ? <p className="px-4 pb-3 text-sm text-zinc-600 dark:text-zinc-400">Note: {order.memo}</p> : null}
          </section>
        )}
      </div>
    </>
  );
}
