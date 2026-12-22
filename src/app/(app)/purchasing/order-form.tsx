"use client";

import { useActionState, useState } from "react";
import { FormError, inputClass } from "@/components/form";
import { formatMoney, money } from "@/lib/money";
import { lineValue, readCost, readQuantity } from "@/modules/inventory/inventory";
import { saveOrderAction, type OrderFormState } from "./actions";

/** prices: each vendor's price-list price (vendor id → amount), used instead of cost when ordering from them. */
export type FormItem = { id: string; label: string; description: string; cost: string; accountId: string; vendorId: string | null; prices?: Record<string, string> };
export type OrderFormValues = {
  id: string;
  entityId: string;
  contactId: string;
  locationId: string;
  orderDate: string;
  expectedDate: string;
  memo: string;
  lines: { item: string; description: string; quantity: string; cost: string; account: string }[];
};

const blank = { item: "", description: "", quantity: "", cost: "", account: "" };

export function OrderForm({
  initial,
  vendors,
  shops,
  items,
  accounts,
  currency,
}: {
  currency: string;
  initial: OrderFormValues;
  vendors: { id: string; name: string; defaultAccountId: string | null }[];
  shops: { id: string; name: string }[];
  items: FormItem[];
  accounts: { id: string; label: string }[];
}) {
  const [state, action, pending] = useActionState<OrderFormState, FormData>(saveOrderAction, {});
  const [contactId, setContactId] = useState(initial.contactId);
  const [lines, setLines] = useState(initial.lines.length ? initial.lines : [blank]);
  const set = (i: number, change: Partial<typeof blank>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...change } : l)));
  const vendorDefault = vendors.find((v) => v.id === contactId)?.defaultAccountId ?? "";
  // The vendor's usual items first.
  const sorted = [...items].sort((a, b) => Number(b.vendorId === contactId) - Number(a.vendorId === contactId) || a.label.localeCompare(b.label));
  const total = lines.reduce((t, l) => {
    const q = readQuantity(l.quantity);
    const c = readCost(l.cost);
    return q !== null && c !== null ? t + lineValue(q, c) : t;
  }, 0n);

  return (
    <form action={action} className="flex flex-col gap-4 text-sm">
      <input type="hidden" name="id" value={initial.id} />
      <input type="hidden" name="entityId" value={initial.entityId} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label>
          <span className="font-medium">Vendor</span>
          <select name="contactId" required value={contactId} onChange={(e) => setContactId(e.target.value)} className={inputClass}>
            <option value="">Choose…</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label>
          <span className="font-medium">Deliver to</span>
          <select name="locationId" defaultValue={initial.locationId} className={inputClass}>
            <option value="">Whole company</option>
            {shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label>
          <span className="font-medium">Order date</span>
          <input type="date" name="orderDate" required defaultValue={initial.orderDate} className={inputClass} />
        </label>
        <label>
          <span className="font-medium">Expected (optional)</span>
          <input type="date" name="expectedDate" defaultValue={initial.expectedDate} className={inputClass} />
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-1 pr-2 text-left font-medium">Item</th>
              <th className="py-1 pr-2 text-left font-medium">Description</th>
              <th className="py-1 pr-2 text-left font-medium">Quantity</th>
              <th className="py-1 pr-2 text-left font-medium">Cost each</th>
              <th className="py-1 pr-2 text-left font-medium">Account</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="py-1 pr-2">
                  <select
                    name="line_item"
                    value={l.item}
                    aria-label={`Item ${i + 1}`}
                    onChange={(e) => {
                      const it = items.find((x) => x.id === e.target.value);
                      set(i, it ? { item: it.id, description: it.description, cost: it.prices?.[contactId] ?? it.cost, account: it.accountId || vendorDefault } : { item: "" });
                    }}
                    className={`${inputClass} mt-0 w-48`}
                  >
                    <option value="">Other (type it)</option>
                    {sorted.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  </select>
                </td>
                <td className="py-1 pr-2"><input name="line_description" value={l.description} onChange={(e) => set(i, { description: e.target.value })} aria-label={`Description ${i + 1}`} className={`${inputClass} mt-0 w-56`} /></td>
                <td className="py-1 pr-2"><input name="line_quantity" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} inputMode="decimal" aria-label={`Quantity ${i + 1}`} className={`${inputClass} mt-0 w-20`} /></td>
                <td className="py-1 pr-2"><input name="line_cost" value={l.cost} onChange={(e) => set(i, { cost: e.target.value })} inputMode="decimal" aria-label={`Cost ${i + 1}`} className={`${inputClass} mt-0 w-24`} /></td>
                <td className="py-1 pr-2">
                  <select name="line_account" value={l.account || (l.description ? vendorDefault : "")} onChange={(e) => set(i, { account: e.target.value })} aria-label={`Account ${i + 1}`} className={`${inputClass} mt-0 w-48`}>
                    <option value="">Choose…</option>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                  </select>
                </td>
                <td className="py-1"><button type="button" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="text-zinc-500 underline">Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => setLines((ls) => [...ls, blank])} className="underline">+ Add a line</button>
        <span className="font-medium tabular-nums">Total {formatMoney(money(total, currency))}</span>
      </div>
      <label>
        <span className="font-medium">Note for the vendor (optional)</span>
        <input name="memo" defaultValue={initial.memo} className={inputClass} placeholder="e.g. Deliver before 10am, back door" />
      </label>
      <FormError message={state.error} />
      <div><button disabled={pending} className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:opacity-90 disabled:opacity-40">{pending ? "Saving…" : "Save order"}</button></div>
    </form>
  );
}
