import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Logo, Wordmark } from "@/components/brand";
import { SignOutButton } from "@/components/sign-out-button";
import { requireMember } from "@/lib/session";

export const metadata: Metadata = { title: "Select a division · Augustan OS" };

/**
 * The first page after signing in: pick a part of the business. Only Finance exists for
 * now; later divisions get their own card here. No sidebar, since no division is open yet.
 */
export default function DivisionsPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-8">
      <div className="w-full max-w-160">
        <div className="flex items-center gap-2.5">
          <Logo size={32} />
          <Wordmark className="text-[17px]" />
        </div>
        <h1 className="mt-4 mb-1 text-[clamp(24px,2.4vw,30px)] leading-tight font-bold tracking-tight">
          Select a division
        </h1>
        {/* Checks the sign-in (sends visitors without one to the sign-in page). */}
        <Suspense fallback={<p className="h-6" />}>
          <SignedInAs />
        </Suspense>

        <Link
          href="/"
          className="mt-5.5 flex items-center gap-4 rounded-[10px] border border-line bg-panel p-5 text-ink hover:border-accent hover:ring-3 hover:ring-accent-soft"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-[10px] bg-accent-soft">
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#1e6bff"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 3v18h18" />
              <path d="M7 15l4-4 3 3 6-7" />
            </svg>
          </span>
          <span>
            <span className="block text-[17px] font-bold">Finance</span>
            <span className="text-sm text-muted">
              Books, dashboards, franchise fees, reports and Ask Augustan
            </span>
          </span>
          <span aria-hidden="true" className="ml-auto text-[22px] text-muted">
            ›
          </span>
        </Link>

        <p className="mt-4.5">
          <SignOutButton className="min-h-8 text-[13.5px] text-muted underline underline-offset-3 hover:text-ink disabled:opacity-50" />
        </p>
      </div>
    </main>
  );
}

async function SignedInAs() {
  const { user, organization } = await requireMember();
  return (
    <p className="text-muted">
      Signed in as {user.name}, {organization.name}.
    </p>
  );
}
