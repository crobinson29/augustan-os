"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, FormError, SubmitButton, largeInputClass } from "@/components/form";
import { authClient } from "@/lib/auth-client";
import { AuthCard, AuthTabs } from "../auth-ui";
import { signInAsDemo } from "./actions";

export default function SignInPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const { error } = await authClient.signIn.email({
      email: String(form.get("email")),
      password: String(form.get("password")),
    });
    if (error) {
      setError(error.message ?? "Could not sign in. Check your email and password.");
      setPending(false);
      return;
    }
    router.push("/os");
    router.refresh();
  }

  return (
    <>
      <AuthCard>
        <AuthTabs active="sign-in" />
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <h1 className="sr-only">Sign in</h1>
          <FormError message={error} />
          <Field label="Email">
            <input name="email" type="email" autoComplete="email" required className={largeInputClass} />
          </Field>
          <Field label="Password">
            <div className="relative">
              <input
                id="sign-in-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                required
                className={`${largeInputClass} pr-16`}
              />
              {/* Shows the typed password as text, e.g. to check it on a phone. */}
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-controls="sign-in-password"
                aria-pressed={showPassword}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 flex items-center rounded-r-lg px-3 text-sm font-medium text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </Field>
          <Link href="/forgot-password" className="self-end text-sm font-medium text-accent hover:underline">
            Forgot password?
          </Link>
          <div className="mt-2">
            <SubmitButton pending={pending} large>
              {pending ? "Signing in…" : "Sign in"}
            </SubmitButton>
          </div>
        </form>
        {process.env.NODE_ENV !== "production" ? (
          <form action={signInAsDemo} className="mt-4 border-t border-line pt-4">
            <button
              type="submit"
              className="min-h-11 w-full rounded-lg border border-line bg-panel px-4 text-[15px] font-medium text-ink hover:bg-page"
            >
              Try the demo (no password needed)
            </button>
          </form>
        ) : null}
      </AuthCard>
      {process.env.NODE_ENV !== "production" ? (
        <p className="mt-3.5 text-center text-[13px] text-muted">
          The demo signs in as demo@augustan.test. It only works on this computer.
        </p>
      ) : null}
    </>
  );
}
