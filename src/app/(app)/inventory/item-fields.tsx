import { inputClass } from "@/components/form";

export type ItemFieldValues = { name: string; category: string; baseUnit: string; countUnit: string; size: string; unitCost: string; par: string; accountId: string; vendorId: string };

/** The item boxes, shared by the add form and the item page. */
export function ItemFields({ v, accounts, vendors }: { v: ItemFieldValues; accounts: { id: string; code: string; name: string }[]; vendors: { id: string; name: string }[] }) {
  return (
    <>
      <label className="sm:col-span-2">
        <span className="font-medium">Name</span>
        <input name="name" required defaultValue={v.name} className={inputClass} placeholder="e.g. Vanilla ice cream mix" />
      </label>
      <label>
        <span className="font-medium">Category (optional)</span>
        <input name="category" defaultValue={v.category} className={inputClass} placeholder="e.g. Dairy" />
      </label>
      <label>
        <span className="font-medium">Cost account</span>
        <select name="accountId" defaultValue={v.accountId} className={inputClass}>
          <option value="">None</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
        </select>
      </label>
      <label>
        <span className="font-medium">Usual vendor (optional)</span>
        <select name="vendorId" defaultValue={v.vendorId} className={inputClass}>
          <option value="">None</option>
          {vendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <label>
        <span className="font-medium">Counted and bought by the</span>
        <input name="countUnit" required defaultValue={v.countUnit} className={inputClass} placeholder="case" />
      </label>
      <label>
        <span className="font-medium">Recipes use</span>
        <input name="baseUnit" required defaultValue={v.baseUnit} className={inputClass} placeholder="oz" />
      </label>
      <label>
        <span className="font-medium">Recipe units in one count unit</span>
        <input name="size" inputMode="decimal" defaultValue={v.size} className={inputClass} placeholder="e.g. 384 (oz in a case)" />
      </label>
      <label>
        <span className="font-medium">Cost of one count unit</span>
        <input name="unitCost" required inputMode="decimal" defaultValue={v.unitCost} className={inputClass} placeholder="48.00" />
      </label>
      <label>
        <span className="font-medium">Par (optional)</span>
        <input name="par" inputMode="decimal" defaultValue={v.par} className={inputClass} placeholder="How many to keep" />
      </label>
    </>
  );
}
