import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DivisionCard, smallLink, tag } from "@/components/division-card";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { requireMember } from "@/lib/session";
import { lockedReason } from "@/modules/billing/billing";
import { divisionCards } from "@/modules/billing/billing-data";
import { loadOsHome } from "@/modules/os/home-data";
import { ask } from "../../(app)/command/actions";

export const metadata: Metadata = { title: "Augustan OS" };

/**
 * The Augustan OS home, the first page after signing in or creating an account: the agents and
 * workflows running everyday tasks across the business, a question box for Ask Augustan, and the
 * divisions (also in the sidebar's Divisions drop-down).
 */
export default function OsHomePage({ searchParams }: PageProps<"/os">) {
  return (
    <>
      <PageHeader title="Augustan OS" description="Workflows and AI agents that run everyday tasks across the business." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <OsHome searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const card = "rounded-[10px] border border-line bg-panel p-4";
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function OsHome({ searchParams }: { searchParams: PageProps<"/os">["searchParams"] }) {
  const { user, organization } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const { cards } = await divisionCards(organization.id);
  const finance = cards.find((c) => c.slug === "finance");
  const financeOpen = finance?.access.state === "open";
  const locked = cards.find((c) => c.slug === one(params.locked));

  return (
    <div className="mt-6 flex flex-col gap-6">
      <p className="text-sm text-muted">
        Welcome, {user.name}. {organization.name}.
      </p>
      {one(params.subscribed) ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">Thank you: {one(params.subscribed)} is open.</p> : null}
      {one(params.pending) ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">Stripe hasn&apos;t confirmed the payment yet. This usually takes a few seconds: reload the page.</p> : null}
      {locked && locked.access.state !== "open" ? (
        <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          {locked.access.state === "locked" ? `${locked.name} is locked. ${lockedReason(locked.access.status)}` : `${locked.name} needs a subscription.`}
        </p>
      ) : null}

      {financeOpen ? (
        <>
          <form action={ask} className="flex max-w-xl gap-2">
            <input name="q" aria-label="Ask Augustan a question" placeholder="Ask anything, e.g. what needs attention?" className={`${inputClass} flex-1`} autoComplete="off" maxLength={300} />
            <button type="submit" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90">
              Ask
            </button>
          </form>
          <Suspense fallback={<p className="text-sm text-muted">Loading the agents…</p>}>
            <Agents organizationId={organization.id} />
          </Suspense>
        </>
      ) : null}

      <section>
        <h2 className="text-[15px] font-semibold">Divisions</h2>
        <div>
          {cards.map((c) => {
            const a = c.access;
            if (a.state === "open") return <DivisionCard key={c.id} slug={c.slug} name={c.name} description={c.description} href={c.homePath} />;
            if (a.state === "coming_soon") return <DivisionCard key={c.id} slug={c.slug} name={c.name} description={c.description} dim action={<span className={tag}>Coming soon</span>} />;
            const fix = a.state === "locked" && (a.status === "PAST_DUE" || a.status === "UNPAID" || a.status === "PAUSED");
            return (
              <DivisionCard
                key={c.id}
                slug={c.slug}
                name={c.name}
                description={c.description}
                note={a.state === "locked" ? <span className="text-warn">{lockedReason(a.status)}</span> : undefined}
                action={<Link href={fix ? "/settings/billing" : `/plans#${c.slug}`} className={smallLink}>{fix ? "Billing" : "Subscribe"}</Link>}
              />
            );
          })}
        </div>
      </section>
    </div>
  );
}

/** One agent or workflow: what it does, how it stands, and where to act. */
function Agent({ title, what, status, tone, href, action }: { title: string; what: string; status: string; tone: "good" | "warn" | "bad" | "muted"; href: string; action: string }) {
  const color = { good: "text-good", warn: "text-warn", bad: "text-bad", muted: "text-muted" }[tone];
  return (
    <div className={`${card} flex flex-col`}>
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-0.5 text-sm text-muted">{what}</p>
      <p className={`mt-3 text-sm font-medium ${color}`}>{status}</p>
      <Link href={href} className="mt-auto pt-3 text-sm text-accent hover:underline">
        {action} →
      </Link>
    </div>
  );
}

async function Agents({ organizationId }: { organizationId: string }) {
  const h = await loadOsHome(organizationId);
  const posFailing = h.pos.lastErrorAt && (!h.pos.lastSuccessAt || h.pos.lastErrorAt > h.pos.lastSuccessAt);
  const approvals = h.approvals.entries + h.approvals.bills;
  return (
    <section>
      <h2 className="text-[15px] font-semibold">Agents & workflows</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Agent
          title="Expense agent"
          what="Suggests the account, shop and vendor for each bank and card line; nothing is recorded until you approve."
          status={h.review.waiting ? `${plural(h.review.waiting, "line")} waiting for review` : "Nothing waiting"}
          tone={h.review.waiting ? "warn" : "good"}
          href="/bookkeeping/review"
          action={h.review.waiting ? "Review them" : "Add a statement"}
        />
        <Agent
          title="POS sales sync"
          what="Brings each shop's daily sales in from the POS every night."
          status={!h.pos.connected ? "Not connected" : posFailing ? `Last try failed ${when(h.pos.lastErrorAt!)}: ${h.pos.lastError ?? ""}` : h.pos.lastSuccessAt ? `Last fetched ${when(h.pos.lastSuccessAt)}` : "Connected, nothing fetched yet"}
          tone={!h.pos.connected ? "muted" : posFailing ? "bad" : "good"}
          href="/settings/connections"
          action={h.pos.connected ? "See missing days" : "Connect your POS"}
        />
        <Agent
          title="Approvals"
          what="Journal entries and bills that wait for a second person before they reach the books."
          status={approvals ? [h.approvals.entries ? plural(h.approvals.entries, "entry", "entries") : "", h.approvals.bills ? plural(h.approvals.bills, "bill") : ""].filter(Boolean).join(" and ") + " waiting" : "Nothing waiting"}
          tone={approvals ? "warn" : "good"}
          href={h.approvals.entries || !h.approvals.bills ? "/transactions/approvals" : "/bills?status=waiting"}
          action="Open approvals"
        />
        <Agent
          title="Recurring bills"
          what="Makes rent, subscriptions and other repeating bills on their due day, every night."
          status={h.recurring.active ? `${plural(h.recurring.active, "bill")} running${h.recurring.nextDate ? `, next ${day(h.recurring.nextDate)}` : ""}` : "None set up"}
          tone={h.recurring.active ? "good" : "muted"}
          href="/bills/recurring"
          action={h.recurring.active ? "See them" : "Set one up"}
        />
        <Agent
          title="Month-end close"
          what="Checks bank reconciliations, approvals and pay runs, then locks the month."
          status={h.monthClose.closedThrough ? `Closed through ${day(h.monthClose.closedThrough)}` : "No month closed yet"}
          tone={h.monthClose.closedThrough ? "good" : "muted"}
          href="/accounts/month-end"
          action="Open the checklist"
        />
        <Agent
          title="Ask Augustan"
          what="Answers questions about sales, costs, cash, staff and bills, with the numbers behind every answer."
          status="Ready"
          tone="good"
          href={`/command?q=${encodeURIComponent("what needs attention")}`}
          action="What needs attention?"
        />
      </div>
    </section>
  );
}
