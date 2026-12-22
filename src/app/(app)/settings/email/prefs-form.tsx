"use client";

import { useActionState } from "react";
import { saveEmailPrefs, type PrefsState } from "./actions";

export function EmailPrefsForm({ flash, documents, emailOn }: { flash: boolean; documents: boolean; emailOn: boolean }) {
  const [state, action, pending] = useActionState<PrefsState, FormData>(saveEmailPrefs, {});
  const v = state.values ?? { flash, documents };
  return (
    <form key={JSON.stringify(v)} action={action} className="flex flex-col gap-3 text-sm">
      <label className="flex items-start gap-2">
        <input type="checkbox" name="flash" defaultChecked={v.flash} className="mt-0.5" />
        <span>
          <span className="font-medium">Daily flash each morning</span>
          <span className="block text-zinc-500">Yesterday&apos;s sales per shop vs last week, last year and budget. Only on days with sales.</span>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" name="documents" defaultChecked={v.documents} className="mt-0.5" />
        <span>
          <span className="font-medium">Documents to renew, on Mondays</span>
          <span className="block text-zinc-500">Insurance, licenses, permits and contracts expired or expiring within 30 days. Only when there are some.</span>
        </span>
      </label>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="rounded-md bg-accent px-3 py-1.5 font-medium text-white hover:opacity-90 disabled:opacity-50">
          {pending ? "Saving…" : "Save"}
        </button>
        {state.saved ? <span role="status" className="text-green-700 dark:text-green-400">Saved.</span> : null}
      </div>
      {!emailOn ? <p className="text-zinc-500">Email isn&apos;t set up yet, so nothing is sent until it is.</p> : null}
    </form>
  );
}
