"use client";

import { useState } from "react";
import { Field, FormError, SubmitButton, inputClass } from "@/components/form";
import { authClient } from "@/lib/auth-client";

export function ChangePasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const next = String(form.get("newPassword"));
    setError(null);
    setDone(false);
    if (next !== String(form.get("confirm"))) {
      setError("The two new passwords don't match.");
      return;
    }
    setPending(true);
    const { error } = await authClient.changePassword({
      currentPassword: String(form.get("currentPassword")),
      newPassword: next,
      // Signs out every other device, in case the old password was shared.
      revokeOtherSessions: true,
    });
    setPending(false);
    if (error) {
      setError(error.message ?? "Couldn't change the password.");
      return;
    }
    formElement.reset();
    setDone(true);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={error} />
      {done ? (
        <p role="status" className="text-sm text-green-700 dark:text-green-400">
          Password changed. Other devices have been signed out.
        </p>
      ) : null}
      <Field label="Current password">
        <input name="currentPassword" type="password" autoComplete="current-password" required className={inputClass} />
      </Field>
      <Field label="New password" hint="At least 10 characters.">
        <input name="newPassword" type="password" autoComplete="new-password" minLength={10} required className={inputClass} />
      </Field>
      <Field label="New password again">
        <input name="confirm" type="password" autoComplete="new-password" minLength={10} required className={inputClass} />
      </Field>
      <SubmitButton pending={pending}>{pending ? "Changing…" : "Change password"}</SubmitButton>
    </form>
  );
}
