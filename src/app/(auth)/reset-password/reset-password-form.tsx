"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Field, FormError, SubmitButton, largeInputClass } from "@/components/form";
import { authClient } from "@/lib/auth-client";
import { PASSWORD_MIN, PASSWORD_RULE, passwordProblem } from "@/lib/password-policy";

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token");
  const welcome = params.get("welcome") === "1";
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  if (!token || params.get("error")) {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <h1 className="text-base font-semibold">This link doesn&apos;t work anymore</h1>
        <p className="text-muted">
          Links work once and run out after a while. {welcome ? "Ask whoever added you to send a new one, or " : ""}
          ask for a new link on Forgot password.
        </p>
        <Link href="/forgot-password" className="font-medium text-accent hover:underline">
          Forgot password
        </Link>
      </div>
    );
  }
  if (done) {
    return (
      <div role="status" className="flex flex-col gap-3 text-sm">
        <h1 className="text-base font-semibold">Password saved</h1>
        <p className="text-muted">Sign in with your email and the new password. Any other devices were signed out.</p>
        <Link href="/sign-in" className="font-medium text-accent hover:underline">
          Sign in
        </Link>
      </div>
    );
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = String(form.get("newPassword"));
    setError(null);
    if (next !== String(form.get("confirm"))) return setError("The two passwords don't match.");
    // The server checks this too; this just answers sooner.
    const problem = passwordProblem(next);
    if (problem) return setError(problem);
    setPending(true);
    const { error } = await authClient.resetPassword({ newPassword: next, token: token! });
    setPending(false);
    if (error) {
      setError(error.code === "INVALID_TOKEN" ? "This link has run out or was already used. Ask for a new one." : (error.message ?? "Couldn't save the password."));
      return;
    }
    setDone(true);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <h1 className="text-base font-semibold">{welcome ? "Welcome to Augustan: choose your password" : "Choose a new password"}</h1>
      <FormError message={error} />
      <Field label="New password" hint={PASSWORD_RULE}>
        <input name="newPassword" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required className={largeInputClass} />
      </Field>
      <Field label="New password again">
        <input name="confirm" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required className={largeInputClass} />
      </Field>
      <SubmitButton pending={pending} large>
        {pending ? "Saving…" : "Save password"}
      </SubmitButton>
    </form>
  );
}
