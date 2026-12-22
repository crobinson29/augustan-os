import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Logo, Wordmark } from "@/components/brand";
import { DivisionCard, smallLink, tag } from "@/components/division-card";
import { SignOutButton } from "@/components/sign-out-button";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { requireMember } from "@/lib/session";
import { lockedReason } from "@/modules/billing/billing";
import { divisionCards } from "@/modules/billing/billing-data";

export const metadata: Metadata = { title: "Select a division · Augustan OS" };

/**
 * The first page after signing in: pick a part of the business. Divisions come from the database
 * (`divisions`): the ones the organization has (paid for, or free as a pilot) open; the others say
 * Subscribe or Coming soon. No sidebar, since no division is open yet.
 */
export default function DivisionsPage({ searchParams }: PageProps<"/divisions">) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-8">
      <div className="w-full max-w-160">
        <div className="flex items-center gap-2.5">
          <Logo size={32} />
          <Wordmark className="text-[17px]" />
        </div>
        <h1 className="mt-4 mb-1 text-[clamp(24px,2.4vw,30px)] leading-tight font-bold tracking-tight">Select a division</h1>
        {/* Checks the sign-in (sends visitors without one to the sign-in page). */}
        <Suspense fallback={<p className="h-6" />}>
          <Divisions searchParams={searchParams} />
        </Suspense>
        <p className="mt-4.5">
          <SignOutButton className="min-h-8 text-[13.5px] text-muted underline underline-offset-3 hover:text-ink disabled:opacity-50" />
        </p>
      </div>
    </main>
  );
}

async function Divisions({ searchParams }: { searchParams: PageProps<"/divisions">["searchParams"] }) {
  const { user, organization } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const { cards } = await divisionCards(organization.id);
  const locked = cards.find((c) => c.slug === one(params.locked));
  return (
    <>
      <p className="text-muted">
        Signed in as {user.name}, {organization.name}.
      </p>
      {one(params.subscribed) ? (
        <p role="status" className="mt-4 rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
          Thank you: {one(params.subscribed)} is open.
        </p>
      ) : null}
      {one(params.pending) ? (
        <p role="status" className="mt-4 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          Stripe hasn&apos;t confirmed the payment yet. This usually takes a few seconds: reload the page.
        </p>
      ) : null}
      {locked && locked.access.state !== "open" ? (
        <p role="alert" className="mt-4 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          {locked.access.state === "locked" ? `${locked.name} is locked. ${lockedReason(locked.access.status)}` : `${locked.name} needs a subscription.`}
        </p>
      ) : null}
      <div className="mt-2.5">
        {cards.map((c) => {
          const a = c.access;
          if (a.state === "open") return <DivisionCard key={c.id} slug={c.slug} name={c.name} description={c.description} href={c.homePath} />;
          if (a.state === "coming_soon") return <DivisionCard key={c.id} slug={c.slug} name={c.name} description={c.description} dim action={<span className={tag}>Coming soon</span>} />;
          if (a.state === "locked") {
            const fix = a.status === "PAST_DUE" || a.status === "UNPAID" || a.status === "PAUSED";
            return (
              <DivisionCard
                key={c.id}
                slug={c.slug}
                name={c.name}
                description={c.description}
                note={<span className="text-warn">{lockedReason(a.status)}</span>}
                action={<Link href={fix ? "/settings/billing" : `/plans#${c.slug}`} className={smallLink}>{fix ? "Billing" : "Subscribe"}</Link>}
              />
            );
          }
          return <DivisionCard key={c.id} slug={c.slug} name={c.name} description={c.description} action={<Link href={`/plans#${c.slug}`} className={smallLink}>Subscribe</Link>} />;
        })}
      </div>
      {isPlatformAdmin(user.email) ? (
        <p className="mt-4 text-sm">
          <Link href="/platform" className="text-accent hover:underline">Platform admin: division pricing</Link>
        </p>
      ) : null}
    </>
  );
}
