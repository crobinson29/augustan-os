import { Suspense } from "react";
import { AuthCard } from "../auth-ui";
import { ResetPasswordForm } from "./reset-password-form";

/** Where the links in reset and invite emails land (after Better Auth checks the token). */
export default function ResetPasswordPage() {
  return (
    <AuthCard>
      <Suspense fallback={<p className="py-4 text-sm text-muted">Loading…</p>}>
        <ResetPasswordForm />
      </Suspense>
    </AuthCard>
  );
}
