"use client";

import { useActionState } from "react";
import {
  paymentAction,
  recordAction,
  undoPaymentAction,
  voidAction,
  type ActionState,
} from "@/app/(app)/invoices/actions";
import { FormError, inputClass } from "@/components/form";

const primary =
  "rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";
const secondary =
  "rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900";

function Done({ state }: { state: ActionState }) {
  return state.done ? (
    <p role="status" className="text-sm text-green-700 dark:text-green-400">
      {state.done}
    </p>
  ) : null;
}

export function RecordButton({ id, label, note, similar = false }: { id: string; label: string; note?: string; similar?: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(recordAction, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      {note ? <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">{note}</p> : null}
      {state.similar || similar ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="allowSimilar" /> Record anyway: it&apos;s a different bill
        </label>
      ) : null}
      <div>
        <button className={primary} disabled={pending}>
          {pending ? "Recording…" : label}
        </button>
      </div>
      <FormError message={state.error} />
      <Done state={state} />
    </form>
  );
}

export function PaymentForm({
  id,
  owed,
  today,
  cashAccounts,
  defaultAccountId,
  verb,
  checks = false,
}: {
  id: string;
  owed: string;
  today: string;
  cashAccounts: { id: string; label: string }[];
  defaultAccountId: string;
  verb: string;
  checks?: boolean;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(paymentAction, {});
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-3">
      <input type="hidden" name="id" value={id} />
      <label className="text-sm">
        <span className="font-medium">Amount</span>
        <input name="amount" defaultValue={owed} inputMode="decimal" required className={`${inputClass} text-right tabular-nums`} />
      </label>
      <label className="text-sm">
        <span className="font-medium">Date</span>
        <input type="date" name="date" defaultValue={today} required className={inputClass} />
      </label>
      <label className="text-sm">
        <span className="font-medium">{verb === "received" ? "Into" : "From"}</span>
        <select name="accountId" defaultValue={defaultAccountId} className={inputClass}>
          {cashAccounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      {checks ? (
        <label className="text-sm">
          <span className="font-medium">Check number</span>
          <input name="checkNumber" inputMode="numeric" placeholder="Not paid by check" className={inputClass} />
        </label>
      ) : null}
      <div className="flex flex-col gap-2 sm:col-span-3">
        <FormError message={state.error} />
        <Done state={state} />
        <div>
          <button className={primary} disabled={pending}>
            {pending ? "Saving…" : `Record payment ${verb}`}
          </button>
        </div>
      </div>
    </form>
  );
}

export function UndoPaymentButton({ paymentId }: { paymentId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(undoPaymentAction, {});
  return (
    <form action={action} className="inline">
      <input type="hidden" name="paymentId" value={paymentId} />
      <button className="text-xs text-zinc-600 underline disabled:opacity-50 dark:text-zinc-400" disabled={pending}>
        {pending ? "Undoing…" : "Undo"}
      </button>
      {state.error ? <span className="ml-2 text-xs text-red-700">{state.error}</span> : null}
    </form>
  );
}

export function VoidForm({ id, what }: { id: string; what: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(voidAction, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" value="yes" required className="mt-0.5" />
        <span>Void this {what}. Its entry is reversed (both stay in the history) and it can&apos;t be paid any more.</span>
      </label>
      <FormError message={state.error} />
      <Done state={state} />
      <div>
        <button className={secondary} disabled={pending}>
          {pending ? "Voiding…" : `Void ${what}`}
        </button>
      </div>
    </form>
  );
}
