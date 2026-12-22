import { inputClass } from "@/components/form";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { loadPriceList } from "@/modules/purchasing/vendor-price-data";
import { savePriceListAction } from "../price-actions";

/** A vendor's prices for the inventory items: new purchase orders to them use these. */
export async function PriceList({ organizationId, contactId, canEdit }: { organizationId: string; contactId: string; canEdit: boolean }) {
  const rows = await loadPriceList(organizationId, contactId);
  if (!rows) return null;
  return (
    <section id="prices" className="rounded-[10px] border border-line bg-panel p-5">
      <h2 className="text-sm font-semibold">Price list</h2>
      <p className="mb-3 text-xs text-muted">
        Their price per count unit for each inventory item. Purchase orders to this vendor (typed in or made from par) start at these prices
        instead of the item&apos;s last cost. Leave a price blank if they don&apos;t sell it.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">No inventory items yet (Inventory &amp; purchasing → Items).</p>
      ) : (
        <form action={savePriceListAction} className="flex flex-col gap-3">
          <input type="hidden" name="contactId" value={contactId} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-1 pr-3 font-medium">Item</th>
                  <th className="py-1 pr-3 text-right font-medium">Last cost</th>
                  <th className="py-1 pr-3 font-medium">Their price</th>
                  <th className="py-1 pr-3 font-medium">Their item no.</th>
                  <th className="py-1 font-medium" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const fmt = (c: bigint) => formatMoney(money(c, r.currency));
                  return (
                    <tr key={r.id} className="border-t border-line/60">
                      <td className="py-1.5 pr-3">
                        <input type="hidden" name="item" value={r.id} />
                        {r.name} <span className="text-xs text-muted">per {r.countUnit}{r.usual ? " · usual vendor" : ""}</span>
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums text-muted">{fmt(r.itemCost)}</td>
                      <td className="py-1.5 pr-3">
                        <input name={`price_${r.id}`} defaultValue={r.price === null ? "" : toDecimalString(money(r.price, r.currency))} inputMode="decimal" disabled={!canEdit} className={`${inputClass} mt-0 w-24 text-right`} aria-label={`Price for ${r.name}`} />
                      </td>
                      <td className="py-1.5 pr-3">
                        <input name={`code_${r.id}`} defaultValue={r.code ?? ""} maxLength={40} disabled={!canEdit} className={`${inputClass} mt-0 w-28`} aria-label={`Their item number for ${r.name}`} />
                      </td>
                      <td className="py-1.5 text-xs">{r.cheaper ? <span className="text-warn">Cheaper at {r.cheaper.name}: {fmt(r.cheaper.unitCost)}</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {canEdit ? (
            <div>
              <button className="rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-page">Save price list</button>
            </div>
          ) : null}
        </form>
      )}
    </section>
  );
}
