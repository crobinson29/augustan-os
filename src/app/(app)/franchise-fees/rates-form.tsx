"use client";

import { useActionState } from "react";
import { FormError, inputClass } from "@/components/form";
import { saveFeeRates, type RatesState } from "./actions";

export function RatesForm({
  entityId,
  royalty,
  brandFund,
}: {
  entityId: string;
  royalty: string;
  brandFund: string;
}) {
  const [state, action, pending] = useActionState<RatesState, FormData>(saveFeeRates, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="entityId" value={entityId} />
      <label className="text-sm">
        <span className="font-medium">Royalty %</span>
        <input name="royalty" defaultValue={royalty} inputMode="decimal" placeholder="e.g. 6" className={`${inputClass} w-28`} />
      </label>
      <label className="text-sm">
        <span className="font-medium">Brand fund %</span>
        <input name="brandFund" defaultValue={brandFund} inputMode="decimal" placeholder="e.g. 2" className={`${inputClass} w-28`} />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
      >
        {pending ? "Saving…" : "Save rates"}
      </button>
      {state.saved ? <p role="status" className="py-2 text-sm text-green-700 dark:text-green-400">Saved.</p> : null}
      <div className="w-full">
        <FormError message={state.error} />
      </div>
    </form>
  );
}
