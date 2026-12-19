"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, FormError, SubmitButton, inputClass } from "@/components/form";
import { authClient } from "@/lib/auth-client";
import { signInAsDemo } from "./actions";

export default function SignInPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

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
    router.push("/divisions");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">Sign in</h1>
      <FormError message={error} />
      <Field label="Email">
        <input name="email" type="email" autoComplete="email" required className={inputClass} />
      </Field>
      <Field label="Password">
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={inputClass}
        />
      </Field>
      <SubmitButton pending={pending}>{pending ? "Signing in…" : "Sign in"}</SubmitButton>
      <p className="text-center text-sm text-zinc-500">
        New to Augustan?{" "}
        <Link href="/sign-up" className="font-medium text-zinc-900 underline dark:text-zinc-100">
          Create an account
        </Link>
      </p>
    </form>
      {process.env.NODE_ENV !== "production" ? (
        <form action={signInAsDemo} className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <button
            type="submit"
            className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            Try the demo (no password needed)
          </button>
          <p className="mt-1 text-center text-xs text-zinc-500">Signs in as demo@augustan.test · only on this computer</p>
        </form>
      ) : null}
    </div>
  );
}
