import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Logo, Wordmark } from "@/components/brand";
import { DivisionCard, smallButton, smallLink, tag } from "@/components/division-card";
import { SignOutButton } from "@/components/sign-out-button";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { monthlyPrice } from "@/modules/billing/billing";
import { divisionCards } from "@/modules/billing/billing-data";
import { subscribeAction } from "./actions";

export const metadata: Metadata = { title: "Choose a plan · Augustan OS" };

/**
 * Choose plan: each division with its monthly price. Subscribe (owners) opens Stripe Checkout;
 * paying brings the person back to Select a division with the division open.
 */
export default function PlansPage({ searchParams }: PageProps<"/plans">) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-8">
      <div className="w-full max-w-160">
        <div className="flex items-center gap-2.5">
          <Logo size={32} />
          <Wordmark className="text-[17px]" />
        </div>
        <h1 className="mt-4 mb-1 text-[clamp(24px,2.4vw,30px)] leading-tight font-bold tracking-tight">Choose a plan</h1>
        <p className="text-muted">Subscribe to each division you need, one monthly price each. Cancel any time from Settings → Billing.</p>
        <Suspense fallback={<p className="h-6" />}>
          <Plans searchParams={searchParams} />
        </Suspense>
        <p className="mt-4.5 flex gap-4">
          <Link href="/divisions" className="min-h-8 text-[13.5px] text-muted underline underline-offset-3 hover:text-ink">Select a division</Link>
          <SignOutButton className="min-h-8 text-[13.5px] text-muted underline underline-offset-3 hover:text-ink disabled:opacity-50" />
        </p>
      </div>
    </main>
  );
}

async function Plans({ searchParams }: { searchParams: PageProps<"/plans">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const { pilot, billingOn, cards } = await divisionCards(organization.id);
  const owner = hasRole(role, "OWNER");
  const error = one(params.error);
  return (
    <>
      {error ? <p role="alert" className="mt-4 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {one(params.canceled) ? <p role="status" className="mt-4 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">Checkout was canceled: nothing was charged.</p> : null}
      {pilot ? (
        <p role="status" className="mt-4 rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{organization.name} is a pilot organization: every available division is free.</p>
      ) : !billingOn ? (
        <p role="status" className="mt-4 rounded-lg bg-accent-soft px-3 py-2 text-sm">Billing isn&apos;t turned on for this site yet, so every available division is open.</p>
      ) : !owner ? (
        <p className="mt-4 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">Only an owner of {organization.name} can subscribe.</p>
      ) : null}
      <div className="mt-2.5">
        {cards.map((c) => {
          const a = c.access;
          const price = <span className="text-muted">{monthlyPrice(c.priceCents)}</span>;
          let action: React.ReactNode;
          if (a.state === "coming_soon") action = <span className={tag}>Coming soon</span>;
          else if (a.state === "open") action = <Link href={c.homePath} className={smallLink}>Open</Link>;
          else if (a.state === "locked" && (a.status === "PAST_DUE" || a.status === "UNPAID" || a.status === "PAUSED")) action = <Link href="/settings/billing" className={smallLink}>Billing</Link>;
          else if (owner && c.priceCents !== null) {
            action = (
              <form action={subscribeAction}>
                <input type="hidden" name="divisionId" value={c.id} />
                <button className={smallButton}>Subscribe</button>
              </form>
            );
          } else action = <span className={tag}>Subscribe</span>;
          return (
            <div key={c.id} id={c.slug}>
              <DivisionCard slug={c.slug} name={c.name} description={c.description} note={a.state === "coming_soon" ? undefined : price} action={action} dim={a.state === "coming_soon"} />
            </div>
          );
        })}
      </div>
    </>
  );
}
