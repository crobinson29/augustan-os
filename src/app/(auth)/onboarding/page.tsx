import { Suspense } from "react";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { AuthCard } from "../auth-ui";
import { OnboardingForm } from "./onboarding-form";

/** First step after creating an account: set up the business. */
export default function OnboardingPage() {
  return (
    <AuthCard>
      <h1 className="text-lg font-semibold">Set up your business</h1>
      <p className="mt-1 text-sm text-muted">
        You can add more companies and locations later.
      </p>
      <Suspense fallback={<p className="mt-4 text-sm text-muted">Loading…</p>}>
        <OnboardingGate />
      </Suspense>
    </AuthCard>
  );
}

async function OnboardingGate() {
  const user = await requireUser();
  const hasOrganization = await db.membership.findFirst({ where: { userId: user.id } });
  if (hasOrganization) redirect("/divisions");
  return <OnboardingForm />;
}
