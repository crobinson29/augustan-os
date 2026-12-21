"use client";

import { useActionState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import { startReconciliationAction, type RecState } from "./actions";

/** The statement's last day and ending balance, to start reconciling one account. */
export function StartForm({ accountId, kind, after }: { accountId: string; kind: "bank" | "card"; after: string | null }) {
  const [state, action, pending] = useActionState<RecState, FormData>(startReconciliationAction, {});
  return (
    <form action={action} className="mt-3 flex flex-wrap items-end gap-3">
      <input type="hidden" name="accountId" value={accountId} />
      <Field label="Statement's last day" hint={after ? `After ${after}.` : undefined}>
        <input name="statementDate" type="date" required min={after ?? undefined} className={`${inputClass} w-44`} />
      </Field>
      <Field label={kind === "card" ? "Ending balance owed" : "Ending balance"} hint="As printed on the statement.">
        <input name="statementBalance" inputMode="decimal" required placeholder="12,345.67" className={`${inputClass} w-40`} />
      </Field>
      <button type="submit" disabled={pending} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">
        {pending ? "Starting…" : "Start reconciling"}
      </button>
      <FormError message={state.error} />
    </form>
  );
}
