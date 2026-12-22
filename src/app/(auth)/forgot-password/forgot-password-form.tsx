"use client";

import { useState } from "react";
import { Field, FormError, SubmitButton, largeInputClass } from "@/components/form";
import { authClient } from "@/lib/auth-client";

export function ForgotPasswordForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setPending(true);
    setError(null);
    const { error } = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
    setPending(false);
    if (error) {
      setError(error.status === 429 ? "Too many tries. Wait a minute and try again." : (error.message ?? "Couldn't send the link."));
      return;
    }
    setSentTo(email);
  }

  if (sentTo) {
    return (
      <p role="status" className="mt-2 text-sm">
        If <span className="font-medium">{sentTo}</span> has an Augustan login, a link to choose a new password is on its
        way. It works once, for an hour. Check your spam folder if it doesn&apos;t arrive in a few minutes.
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} className="mt-2 flex flex-col gap-3">
      <p className="text-sm text-muted">Enter the email you sign in with and we&apos;ll email you a link to choose a new password.</p>
      <FormError message={error} />
      <Field label="Email">
        <input name="email" type="email" autoComplete="email" required className={largeInputClass} />
      </Field>
      <SubmitButton pending={pending} large>
        {pending ? "Sending…" : "Email me a link"}
      </SubmitButton>
    </form>
  );
}
