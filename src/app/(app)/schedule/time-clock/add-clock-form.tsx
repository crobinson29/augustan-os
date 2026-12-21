"use client";

// "Add a time clock": the new link is shown here once, built from this site's own address.
import { useActionState, useState } from "react";
import { inputClass } from "@/components/form";
import { addClockAction, type AddClockState } from "./actions";

export function AddClockForm({ shopId, zones }: { shopId: string; zones: { value: string; label: string }[] }) {
  const [state, formAction, pending] = useActionState<AddClockState, FormData>(addClockAction, {});
  const [copied, setCopied] = useState(false);
  const link = state.token && typeof window !== "undefined" ? `${window.location.origin}/clock/${state.token}` : null;

  if (link) {
    return (
      <div className="space-y-3 text-sm">
        <p className="font-medium">Time clock &ldquo;{state.name}&rdquo; is ready.</p>
        <p>
          Open this link on the shop&apos;s tablet and keep it open (add it to the home screen). It&apos;s shown only now:
          anyone with it can reach the clock, so don&apos;t post it. If it gets out, turn the clock off and make a new one.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            readOnly
            value={link}
            className={`${inputClass} min-w-0 flex-1 font-mono text-xs`}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="Time clock link"
          />
          <button
            type="button"
            className="rounded-md border border-zinc-300 px-3 py-2 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        <a href="/schedule/time-clock" className="text-accent underline">
          Done
        </a>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3 text-sm">
      <input type="hidden" name="shop" value={shopId} />
      <label className="flex flex-col gap-1">
        Name
        <input name="name" required maxLength={60} placeholder="Front counter tablet" className={inputClass} />
      </label>
      <label className="flex flex-col gap-1">
        Shop&apos;s time zone
        <select name="timeZone" required defaultValue="" className={inputClass}>
          <option value="" disabled>
            Choose…
          </option>
          {zones.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </select>
      </label>
      <button disabled={pending} className="rounded-md bg-accent px-4 py-2 font-medium text-white hover:opacity-90 disabled:opacity-40">
        {pending ? "Making…" : "Make a time clock link"}
      </button>
      {state.error && (
        <p role="alert" className="w-full text-bad">
          {state.error}
        </p>
      )}
    </form>
  );
}
