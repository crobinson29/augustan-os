"use client";

// Adding or changing a fixed asset. What was typed stays in the boxes when something needs fixing.
import { useActionState } from "react";
import { inputClass } from "@/components/form";
import { saveAssetAction, type AssetFormState } from "./actions";

type Account = { id: string; code: string; name: string };

export type AssetFormProps = {
  entityId: string;
  assetId?: string;
  values: Record<string, string>;
  accounts: { fixed: Account[]; expenses: Account[] };
  shops: { id: string; name: string }[];
  /** Depreciation is recorded: only name, note (and the shop of an asset with none recorded) may change. */
  locked: boolean;
};

const label = "flex flex-col gap-1 text-sm";
const terms = ["cost", "salvage", "lifeYears", "lifeMonths", "inService", "start", "before", "assetAccountId", "accumAccountId", "expenseAccountId", "location", "method"];

export function AssetForm({ entityId, assetId, values, accounts, shops, locked }: AssetFormProps) {
  const [state, action, pending] = useActionState<AssetFormState, FormData>(saveAssetAction, {});
  const v = { ...values, ...(state.values ?? {}) };
  const pick = (name: string, list: Account[]) => (
    <select name={name} defaultValue={v[name] ?? ""} required className={inputClass}>
      <option value="" disabled>
        Choose…
      </option>
      {list.map((a) => (
        <option key={a.id} value={a.id}>
          {a.code} {a.name}
        </option>
      ))}
    </select>
  );

  return (
    <form action={action} key={JSON.stringify(state.values ?? {})} className="flex max-w-3xl flex-col gap-4">
      <input type="hidden" name="entity" value={entityId} />
      {assetId && <input type="hidden" name="id" value={assetId} />}
      {state.error && (
        <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
          {state.error}
        </p>
      )}
      <label className={label}>
        Name
        <input name="name" defaultValue={v.name} required maxLength={80} placeholder="Walk-in freezer" className={inputClass} />
      </label>

      <fieldset className="grid gap-4 rounded-lg border border-line p-4 sm:grid-cols-2" disabled={locked}>
        <legend className="px-1 text-sm font-medium">Cost and life {locked && "(depreciation is recorded, so these can't change)"}</legend>
        <label className={label}>
          Shop
          <select name="location" defaultValue={v.location ?? ""} className={inputClass}>
            <option value="">Whole company</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Cost
          <input name="cost" defaultValue={v.cost} inputMode="decimal" placeholder="12,000.00" className={inputClass} />
        </label>
        <label className={label}>
          Salvage value (optional)
          <input name="salvage" defaultValue={v.salvage} inputMode="decimal" placeholder="0.00" className={inputClass} />
          <span className="text-xs text-muted">What it should be worth at the end. Never depreciated.</span>
        </label>
        <div className={label}>
          Useful life
          <div className="flex gap-2">
            <input name="lifeYears" defaultValue={v.lifeYears} inputMode="numeric" placeholder="7" aria-label="Years" className={`${inputClass} w-20`} />
            <span className="self-center text-sm">years</span>
            <input name="lifeMonths" defaultValue={v.lifeMonths} inputMode="numeric" placeholder="0" aria-label="Months" className={`${inputClass} w-20`} />
            <span className="self-center text-sm">months</span>
          </div>
          <span className="text-xs text-muted">Your accountant can tell you what they use (equipment is often 5 or 7 years).</span>
        </div>
        <label className={label}>
          Method
          <select name="method" defaultValue={v.method || "SL"} className={inputClass}>
            <option value="SL">Straight line (the same each month)</option>
            <option value="DB200">Double declining balance (more in the early years)</option>
            <option value="DB150">150% declining balance</option>
          </select>
          <span className="text-xs text-muted">Declining balance switches to straight line once that is bigger and stops at salvage.</span>
        </label>
        <label className={label}>
          Placed in service
          <input name="inService" type="month" defaultValue={v.inService} className={inputClass} />
        </label>
        <label className={label}>
          Depreciate here from (optional)
          <input name="start" type="month" defaultValue={v.start} className={inputClass} />
          <span className="text-xs text-muted">Only for an older asset that was already depreciated elsewhere.</span>
        </label>
        <label className={label}>
          Depreciation already taken (optional)
          <input name="before" defaultValue={v.before} inputMode="decimal" placeholder="0.00" className={inputClass} />
          <span className="text-xs text-muted">From the accountant&apos;s records, up to the month above.</span>
        </label>
      </fieldset>
      {locked && terms.map((k) => <input key={k} type="hidden" name={k} value={v[k] ?? ""} />)}

      <fieldset className="grid gap-4 sm:grid-cols-3" disabled={locked}>
        <label className={label}>
          Asset account
          {pick("assetAccountId", accounts.fixed)}
        </label>
        <label className={label}>
          Accumulated depreciation
          {pick("accumAccountId", accounts.fixed)}
        </label>
        <label className={label}>
          Depreciation expense
          {pick("expenseAccountId", accounts.expenses)}
        </label>
      </fieldset>
      <label className={label}>
        Note (optional)
        <textarea name="note" defaultValue={v.note} maxLength={500} rows={2} placeholder="Serial number, vendor, warranty…" className={inputClass} />
      </label>
      <div>
        <button disabled={pending} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40">
          {pending ? "Saving…" : assetId ? "Save asset" : "Add asset"}
        </button>
      </div>
    </form>
  );
}
