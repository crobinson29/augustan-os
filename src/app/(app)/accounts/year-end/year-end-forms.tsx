"use client";

import { useActionState } from "react";
import { FormError } from "@/components/form";
import { closeYearAction, reopenAction, type YearEndState } from "./actions";

const buttonClass =
  "rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";

function Done({ state }: { state: YearEndState }) {
  return state.done ? (
    <p role="status" className="text-sm text-green-700 dark:text-green-400">
      {state.done}
    </p>
  ) : null;
}

export function CloseYearForm({ entityId, year, profitText }: { entityId: string; year: number; profitText: string }) {
  const [state, action, pending] = useActionState<YearEndState, FormData>(closeYearAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="entityId" value={entityId} />
      <input type="hidden" name="year" value={year} />
      <p className="text-sm">
        Closing {year} moves its {profitText} into <strong>3900 Retained earnings</strong> and starts every income and
        expense account at zero for {year + 1}. Reports for {year} don&apos;t change.
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" value="yes" required className="mt-0.5" />
        <span>
          I&apos;ve checked {year} is complete. After this, nothing can be recorded with a date in {year} or earlier
          unless an owner reopens it.
        </span>
      </label>
      <FormError message={state.error} />
      <Done state={state} />
      <div>
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? "Closing…" : `Close ${year}`}
        </button>
      </div>
    </form>
  );
}

export function ReopenForm({ entityId, year }: { entityId: string; year: number }) {
  const [state, action, pending] = useActionState<YearEndState, FormData>(reopenAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="entityId" value={entityId} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" value="yes" required className="mt-0.5" />
        <span>
          Reopen {year}: its closing entry is reversed and entries dated in {year} can be recorded again. Close it
          again when the changes are done.
        </span>
      </label>
      <FormError message={state.error} />
      <Done state={state} />
      <div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          {pending ? "Reopening…" : `Reopen ${year}`}
        </button>
      </div>
    </form>
  );
}
