"use client";

import { useActionState } from "react";
import { redeemLinkAction, requestLinkAction, staffSwapAction, type StaffFormState } from "./actions";

const button = "w-full rounded-lg bg-accent px-4 py-3 text-base font-medium text-white disabled:opacity-60";

function Note({ state }: { state: StaffFormState }) {
  if (!state) return null;
  return state.error ? (
    <p role="alert" className="mt-3 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{state.error}</p>
  ) : state.message ? (
    <p role="status" className="mt-3 rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{state.message}</p>
  ) : null;
}

export function StaffSignInForm() {
  const [state, action, pending] = useActionState(requestLinkAction, null);
  return (
    <form action={action}>
      <label className="block text-sm font-medium" htmlFor="email">Your email</label>
      <input id="email" name="email" type="email" required autoComplete="email" inputMode="email" className="mt-1 w-full rounded-lg border border-line bg-panel px-3 py-3 text-base" />
      <p className="mt-1 text-xs text-muted">The one your manager has on file for you.</p>
      <button className={`${button} mt-4`} disabled={pending}>{pending ? "Sending…" : "Email me a sign-in link"}</button>
      <Note state={state} />
    </form>
  );
}

export function StaffRedeemForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(redeemLinkAction, null);
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <button className={button} disabled={pending}>{pending ? "Signing in…" : "Sign in on this phone"}</button>
      <Note state={state} />
    </form>
  );
}

export function SwapButton({ id, kind, label, tone = "accent" }: { id: string; kind: "offer" | "take" | "withdraw"; label: string; tone?: "accent" | "plain" }) {
  const [state, action, pending] = useActionState(staffSwapAction, null);
  return (
    <form action={action} className="mt-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="kind" value={kind} />
      <button
        className={tone === "accent" ? "rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white disabled:opacity-60" : "rounded-lg border border-line bg-panel px-3 py-2 text-sm font-medium disabled:opacity-60"}
        disabled={pending}
      >
        {pending ? "…" : label}
      </button>
      <Note state={state} />
    </form>
  );
}
