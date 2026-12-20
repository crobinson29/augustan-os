"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, FormError, SubmitButton, largeInputClass } from "@/components/form";
import { authClient } from "@/lib/auth-client";
import { PASSWORD_MIN, PASSWORD_RULE, passwordProblem } from "@/lib/password-policy";

export function SignUpForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    // The server checks this too; this just answers sooner.
    const problem = passwordProblem(String(form.get("password")), { email: String(form.get("email")), name: String(form.get("name")) });
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    const { error } = await authClient.signUp.email({
      name: String(form.get("name")).trim(),
      email: String(form.get("email")).trim(),
      password: String(form.get("password")),
    });
    if (error) {
      setError(error.message ?? "Could not create the account.");
      setPending(false);
      return;
    }
    router.push("/onboarding");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <h1 className="sr-only">Create your account</h1>
      <FormError message={error} />
      <Field label="Full name">
        <input name="name" autoComplete="name" required className={largeInputClass} />
      </Field>
      <Field label="Email">
        <input name="email" type="email" autoComplete="email" required className={largeInputClass} />
      </Field>
      <Field label="Password" hint={PASSWORD_RULE}>
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={PASSWORD_MIN}
          required
          className={largeInputClass}
        />
      </Field>
      <div className="mt-2">
        <SubmitButton pending={pending} large>
          {pending ? "Creating account…" : "Create account"}
        </SubmitButton>
      </div>
    </form>
  );
}
