import Link from "next/link";
import { billItemCostsAction } from "@/app/(app)/invoices/item-cost-actions";
import { inputClass } from "@/components/form";
import { formatMoney, money } from "@/lib/money";
import { toDateInput } from "@/modules/finance/journal";
import { loadBillItemCosts } from "@/modules/inventory/bill-costs-data";
import { formatQuantity } from "@/modules/operations/invoices";

/** On a bill: match its lines to inventory items and add the bill's prices to their cost history. */
export async function BillItemCosts({ organizationId, billId, currency, canEdit }: { organizationId: string; billId: string; currency: string; canEdit: boolean }) {
  const data = await loadBillItemCosts(organizationId, billId);
  if (!data || data.items.length === 0 || data.bill.status === "VOID") return null;
  const fmt = (n: bigint) => formatMoney(money(n, currency));
  const { bill, items, lines } = data;
  return (
    <section className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h3 className="mb-1 font-semibold">Inventory item costs</h3>
      <p className="mb-3 text-sm text-zinc-500">
        Pick the <Link href="/inventory" className="underline">inventory item</Link> each line is for (guessed from the description) to add the bill&apos;s
        prices to the items&apos; cost history, dated {toDateInput(bill.issueDate)}. Quantities on the bill should be in each item&apos;s count unit (case, tub).
        Nothing in the books changes.
      </p>
      {bill.itemCosts.length ? (
        <ul className="mb-3 text-sm">
          {bill.itemCosts.map((c) => (
            <li key={c.id}>
              Taken from this bill: {c.item.name} {fmt(c.unitCost)} a {c.item.countUnit}
            </li>
          ))}
        </ul>
      ) : null}
      {canEdit ? (
        <form action={billItemCostsAction} className="flex flex-col gap-3">
          <input type="hidden" name="billId" value={bill.id} />
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-zinc-500">
                <th className="py-1 pr-3 font-medium">Line</th>
                <th className="py-1 pr-3 text-right font-medium">Qty</th>
                <th className="py-1 pr-3 text-right font-medium">Price each</th>
                <th className="py-1 font-medium">Item</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className="py-1.5 pr-3">{l.description}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatQuantity(l.quantityMilli)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{fmt(l.unitPrice)}</td>
                  <td className="py-1.5">
                    <select name={`line_${l.id}`} defaultValue={l.guess ?? ""} className={inputClass} aria-label={`Item for ${l.description}`}>
                      <option value="">Not an inventory item</option>
                      {items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} (now {fmt(i.unitCost)} a {i.countUnit})
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <button className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900">
              Update item costs
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
