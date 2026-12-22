"use client";

import { useActionState } from "react";
import { sendTestEmail, type TestEmailState } from "./actions";

export function TestEmailButton() {
  const [state, action, pending] = useActionState<TestEmailState, FormData>(() => sendTestEmail(), {});
  return (
    <form action={action} className="flex flex-col items-start gap-2 text-sm">
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-accent px-3 py-1.5 font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        {pending ? "Sending…" : "Send a test email to me"}
      </button>
      {state.sentTo ? (
        <p role="status" className="text-green-700 dark:text-green-400">
          Sent to {state.sentTo}. Check your inbox (and spam folder).
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
