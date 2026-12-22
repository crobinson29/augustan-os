import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signUpAllowed } from "@/lib/auth";
import { AuthCard, AuthTabs } from "../auth-ui";
import { SignUpForm } from "./sign-up-form";

export default function SignUpPage() {
  return (
    <AuthCard>
      <AuthTabs active="sign-up" />
      <Suspense fallback={<p className="py-4 text-sm text-muted">Loading…</p>}>
        <SignUpOrInviteOnly />
      </Suspense>
    </AuthCard>
  );
}

/** Decided on each visit (not when the site is built), from ALLOW_SIGNUP. */
async function SignUpOrInviteOnly() {
  await connection();
  if (!signUpAllowed()) {
    return (
      <div className="flex flex-col gap-3 pt-2 text-sm">
        <h1 className="text-base font-semibold">Augustan is invite only</h1>
        <p className="text-muted">
          Accounts are created by an admin of your organization. Ask them to add you in Settings; they will email you a link or give you a temporary password.
        </p>
        <Link href="/sign-in" className="font-medium text-accent hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }
  return <SignUpForm />;
}
