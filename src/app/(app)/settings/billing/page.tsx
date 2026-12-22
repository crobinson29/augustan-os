// Settings → Billing: the organization's plan (pilot, or a subscription per division) and
// Manage billing, which opens Stripe's customer portal (card, invoices, cancel).
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { isTestKey, monthlyPrice, OPEN_STATUSES, statusLabels } from "@/modules/billing/billing";
import { divisionCards } from "@/modules/billing/billing-data";
import { Notices, one } from "../../inventory/shared";
import { manageBillingAction } from "../../../plans/actions";
import { SettingsTabs } from "../settings-tabs";

const card = "rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950";
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function BillingPage({ searchParams }: PageProps<"/settings/billing">) {
  return (
    <>
      <PageHeader title="Settings" description="Your organization, its companies, members and permissions." />
      <SettingsTabs active="billing" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Billing searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Billing({ searchParams }: { searchParams: PageProps<"/settings/billing">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { pilot, billingOn, hasCustomer, cards } = await divisionCards(organization.id);
  const owner = hasRole(role, "OWNER");
  const test = billingOn && isTestKey(process.env.STRIPE_SECRET_KEY?.trim() ?? "");
  const subscribed = cards.filter((c) => c.subscription);
  const available = cards.filter((c) => c.access.state === "subscribe");

  return (
    <div className="mt-4 flex flex-col gap-4">
      <Notices error={one(params.error)} done={one(params.done)} />
      <section className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-medium">
              Current plan
              {test ? <span className="ml-2 rounded-full bg-warn-soft px-2 py-0.5 text-xs font-normal text-warn">Stripe test mode: no real charges</span> : null}
            </h2>
            <p className="mt-1 text-sm text-zinc-600">
              {pilot
                ? `${organization.name} is a pilot organization: every available division is free, with no card on file.`
                : !billingOn
                  ? "Billing isn't turned on for this site, so every available division is open."
                  : subscribed.length === 0
                    ? "No subscriptions yet."
                    : `${subscribed.filter((c) => OPEN_STATUSES.includes(c.subscription!.status)).length} of ${subscribed.length} subscription${subscribed.length === 1 ? "" : "s"} active.`}
            </p>
          </div>
          {billingOn && !pilot && hasCustomer ? (
            owner ? (
              <form action={manageBillingAction}>
                <button className="rounded-md bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:opacity-90">Manage billing</button>
              </form>
            ) : (
              <span className="text-sm text-zinc-500">Only owners can manage billing.</span>
            )
          ) : null}
        </div>

        {subscribed.length > 0 && !pilot ? (
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-zinc-500 dark:border-zinc-800">
                <th className="py-2 font-normal">Division</th>
                <th className="py-2 font-normal">Status</th>
                <th className="py-2 font-normal">Price</th>
                <th className="py-2 font-normal">Next</th>
              </tr>
            </thead>
            <tbody>
              {subscribed.map((c) => {
                const s = c.subscription!;
                const open = OPEN_STATUSES.includes(s.status);
                return (
                  <tr key={c.id} className="border-b border-zinc-100 dark:border-zinc-900">
                    <td className="py-2">{c.name}</td>
                    <td className={`py-2 ${open ? "text-good" : "text-bad"}`}>{statusLabels[s.status]}</td>
                    <td className="py-2">{monthlyPrice(c.priceCents)}</td>
                    <td className="py-2 text-zinc-600">
                      {s.currentPeriodEnd ? (s.cancelAtPeriodEnd || !open ? `Ends ${day(s.currentPeriodEnd)}` : `Renews ${day(s.currentPeriodEnd)}`) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
        {billingOn && !pilot && available.length > 0 ? (
          <p className="mt-3 text-sm">
            <Link href="/plans" className="text-accent hover:underline">
              Choose a plan
            </Link>{" "}
            <span className="text-zinc-500">({available.map((c) => c.name).join(", ")} not subscribed)</span>
          </p>
        ) : null}
      </section>
      <p className="text-xs text-zinc-500">
        Payments are handled by Stripe: Augustan never sees or stores card numbers. Manage billing opens Stripe&apos;s page to change the card,
        see invoices or cancel.
      </p>
    </div>
  );
}
