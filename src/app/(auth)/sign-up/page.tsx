import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signUpAllowed } from "@/lib/auth";
import { SignUpForm } from "./sign-up-form";

export default function SignUpPage() {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <SignUpOrInviteOnly />
    </Suspense>
  );
}

/** Decided on each visit (not when the site is built), from ALLOW_SIGNUP. */
async function SignUpOrInviteOnly() {
  await connection();
  if (!signUpAllowed()) {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <h1 className="text-lg font-semibold">Augustan is invite only</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Accounts are created by an admin of your organization. Ask them to add you in Settings; they will give
          you a temporary password.
        </p>
        <Link href="/sign-in" className="font-medium underline">
          Back to sign in
        </Link>
      </div>
    );
  }
  return <SignUpForm />;
}
