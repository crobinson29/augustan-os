import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { emailConfigured } from "@/lib/email";
import { AuthCard } from "../auth-ui";
import { ForgotPasswordForm } from "./forgot-password-form";

export default function ForgotPasswordPage() {
  return (
    <AuthCard>
      <h1 className="text-base font-semibold">Forgot your password?</h1>
      <Suspense fallback={<p className="py-4 text-sm text-muted">Loading…</p>}>
        <ForgotOrAskAdmin />
      </Suspense>
      <Link href="/sign-in" className="mt-4 inline-block text-sm font-medium text-accent hover:underline">
        Back to sign in
      </Link>
    </AuthCard>
  );
}

/** Decided on each visit: the link can only be sent once email is set up. */
async function ForgotOrAskAdmin() {
  await connection();
  if (!emailConfigured()) {
    return (
      <p className="mt-2 text-sm text-muted">
        Password reset by email isn&apos;t set up yet. Ask an admin or owner of your organization to give you a new
        temporary password.
      </p>
    );
  }
  return <ForgotPasswordForm />;
}
