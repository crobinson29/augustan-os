import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Logo, Wordmark } from "@/components/brand";
import { emailConfigured } from "@/lib/email";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { monthlyPrice } from "@/modules/billing/billing";
import { costKindLabels, MIN_PRICE_CENTS, NOTICE_DAYS } from "@/modules/billing/pricing";
import { loadPricing, type DivisionPricing } from "@/modules/billing/pricing-data";
import { billingOn } from "@/modules/billing/stripe-client";
import { applyPriceAction, deleteCostLineAction, saveCostLineAction, saveDivisionAction } from "./actions";

export const metadata: Metadata = { title: "Platform admin · Augustan OS", robots: { index: false } };

/**
 * Platform admin (only the emails in PLATFORM_ADMIN_EMAILS; everyone else gets "not found"):
 * each division's monthly costs, paying subscribers, the price the rule gives (2.5 × cost per
 * subscriber, rounded up to a whole dollar, at least $25) and Apply new price. Prices never change
 * without that click. Also adds and edits divisions.
 */
export default function PlatformPage({ searchParams }: PageProps<"/platform">) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8">
      <div className="flex items-center gap-2.5">
        <Logo size={28} />
        <Wordmark className="text-[16px]" />
        <span className="ml-2 rounded-full bg-zinc-900 px-2.5 py-0.5 text-xs text-white dark:bg-zinc-100 dark:text-zinc-900">Platform admin</span>
        <Link href="/divisions" className="ml-auto text-sm text-muted underline underline-offset-2 hover:text-ink">Select a division</Link>
      </div>
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Platform searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const card = "rounded-[10px] border border-line bg-panel p-5";
const input = "rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900";
const button = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const primary = "rounded-md bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40";
const usd = (c: bigint) => `${c < 0n ? "−" : ""}$${(Math.abs(Number(c)) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (bp: number | null) => (bp === null ? "—" : `${(bp / 100).toFixed(1)}%`);
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

async function Platform({ searchParams }: { searchParams: PageProps<"/platform">["searchParams"] }) {
  await requirePlatformAdmin();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const divisions = await loadPricing();
  const error = one(params.error);
  const done = one(params.done);
  return (
    <>
      <h1 className="mt-5 text-[26px] font-bold tracking-tight">Division pricing</h1>
      <p className="mt-1 text-sm text-muted">
        Price = 2.5 × monthly cost per paying subscriber, rounded up to the next whole dollar, at least {usd(MIN_PRICE_CENTS)}/month. Pilot organizations
        are free and not counted. Nothing changes until you click Apply new price.
      </p>
      <p className="mt-2 text-sm">
        Stripe: {billingOn() ? <span className="text-good">connected</span> : <span className="text-warn">not set up (prices are saved and made in Stripe at the first Checkout)</span>}
        {" · "}Email: {emailConfigured() ? <span className="text-good">connected</span> : <span className="text-warn">not set up (subscribers&apos; price notices wait, so their price doesn&apos;t change)</span>}
      </p>
      {error ? <p role="alert" className="mt-4 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {done ? <p role="status" className="mt-4 rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{done}</p> : null}
      <div className="mt-5 flex flex-col gap-5">
        {divisions.map((d) => (
          <Division key={d.id} d={d} />
        ))}
        <section className={card}>
          <h2 className="font-semibold">Add a division</h2>
          <p className="mt-1 text-sm text-muted">It shows on Choose a plan and Select a division straight away (as Coming soon until it&apos;s available).</p>
          <DivisionForm />
        </section>
      </div>
    </>
  );
}

function Division({ d }: { d: DivisionPricing }) {
  const c = d.calc;
  const same = d.currentCents === c.priceCents;
  const waiting = d.history.reduce((n, h) => n + (h.moves.WAITING_NOTICE ?? 0) + (h.moves.NOTICE_SENT ?? 0), 0);
  return (
    <section id={d.slug} className={card}>
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-semibold">{d.name}</h2>
        <span className="text-sm text-muted">{d.slug} · {d.status === "AVAILABLE" ? "Available" : "Coming soon"}</span>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Monthly cost" value={usd(c.totalCostCents)} />
        <Figure label="Paying subscribers" value={String(c.subscribers)} note={d.pilots ? `+ ${d.pilots} pilot${d.pilots === 1 ? "" : "s"} free` : undefined} />
        <Figure label="Cost per subscriber" value={usd(c.costPerSubscriberCents)} note={c.subscribers === 0 ? "counted as 1 while there are none" : undefined} />
        <Figure label="Calculated price" value={`${usd(c.priceCents)}/mo`} note={c.minimumApplied ? `minimum (2.5× is ${usd(c.calculatedCents)})` : "2.5×, rounded up"} />
        <Figure label="Current price" value={d.currentCents === null ? "None" : `${usd(d.currentCents)}/mo`} />
        <Figure label="Margin now → new" value={`${pct(d.atCurrent?.marginBp ?? null)} → ${pct(d.atCalculated.marginBp)}`} note={`profit ${usd(d.atCurrent?.profitCents ?? 0n)} → ${usd(d.atCalculated.profitCents)}/mo`} />
      </dl>

      <h3 className="mt-5 text-sm font-semibold">Monthly costs</h3>
      <div className="mt-2 flex flex-col gap-2">
        {d.costLines.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center gap-2">
            <form action={saveCostLineAction} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="id" value={l.id} />
              <input type="hidden" name="divisionId" value={d.id} />
              <input type="hidden" name="slug" value={d.slug} />
              <KindSelect value={l.kind} />
              <input name="label" defaultValue={l.label} aria-label="Description" className={`${input} w-56`} />
              <input name="amount" defaultValue={(Number(l.monthlyCents) / 100).toFixed(2)} aria-label="Monthly amount" inputMode="decimal" className={`${input} w-28 text-right`} />
              <button className={button}>Save</button>
            </form>
            <form action={deleteCostLineAction}>
              <input type="hidden" name="id" value={l.id} />
              <input type="hidden" name="slug" value={d.slug} />
              <button className="text-sm text-bad hover:underline">Remove</button>
            </form>
          </div>
        ))}
        <form action={saveCostLineAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="divisionId" value={d.id} />
          <input type="hidden" name="slug" value={d.slug} />
          <KindSelect value="HOSTING" />
          <input name="label" placeholder="e.g. Vercel Pro" aria-label="Description" className={`${input} w-56`} />
          <input name="amount" placeholder="0.00" aria-label="Monthly amount" inputMode="decimal" className={`${input} w-28 text-right`} />
          <button className={button}>+ Add cost</button>
        </form>
      </div>

      <form action={applyPriceAction} className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <input type="hidden" name="divisionId" value={d.id} />
        <input type="hidden" name="slug" value={d.slug} />
        <input type="hidden" name="cents" value={String(c.priceCents)} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="confirm" value="yes" required disabled={same} />
          New signups pay {usd(c.priceCents)}/month now; current subscribers get an email and move at their first renewal at least {NOTICE_DAYS} days later.
        </label>
        <button className={primary} disabled={same}>
          {same ? "Price is up to date" : `Apply new price (${monthlyPrice(c.priceCents)})`}
        </button>
      </form>
      {waiting ? <p className="mt-2 text-sm text-warn">{waiting} subscriber price move{waiting === 1 ? "" : "s"} not finished yet.</p> : null}

      {d.history.length ? (
        <>
          <h3 className="mt-5 text-sm font-semibold">Price history</h3>
          <table className="mt-2 w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="py-1.5 font-normal">Applied</th>
                <th className="py-1.5 font-normal">Price</th>
                <th className="py-1.5 font-normal">Cost · subscribers</th>
                <th className="py-1.5 font-normal">By</th>
                <th className="py-1.5 font-normal">Subscribers moved</th>
              </tr>
            </thead>
            <tbody>
              {d.history.map((h) => (
                <tr key={h.id} className="border-b border-zinc-100 dark:border-zinc-900">
                  <td className="py-1.5">{day(h.appliedAt)}</td>
                  <td className="py-1.5">{h.oldCents === null ? "—" : usd(h.oldCents)} → {usd(h.newCents)}</td>
                  <td className="py-1.5">{usd(h.costCents)} · {h.subscribers}</td>
                  <td className="py-1.5">{h.by}</td>
                  <td className="py-1.5 text-muted">
                    {Object.keys(h.moves).length === 0
                      ? "None to move"
                      : [
                          h.moves.MOVED ? `${h.moves.MOVED} moved` : "",
                          h.moves.NOTICE_SENT ? `${h.moves.NOTICE_SENT} noticed` : "",
                          h.moves.WAITING_NOTICE ? `${h.moves.WAITING_NOTICE} waiting for email` : "",
                          h.moves.CANCELED ? `${h.moves.CANCELED} canceled` : "",
                        ].filter(Boolean).join(", ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <details className="mt-4">
        <summary className="cursor-pointer text-sm text-accent">Edit division</summary>
        <DivisionForm d={d} />
      </details>
    </section>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-line p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-[17px] font-semibold tabular-nums">{value}</dd>
      {note ? <dd className="text-xs text-muted">{note}</dd> : null}
    </div>
  );
}

function KindSelect({ value }: { value: string }) {
  return (
    <select name="kind" defaultValue={value} aria-label="Kind of cost" className={input}>
      {Object.entries(costKindLabels).map(([k, label]) => (
        <option key={k} value={k}>
          {label}
        </option>
      ))}
    </select>
  );
}

function DivisionForm({ d }: { d?: DivisionPricing }) {
  return (
    <form action={saveDivisionAction} className="mt-3 grid gap-2 sm:grid-cols-2">
      {d ? <input type="hidden" name="id" value={d.id} /> : (
        <label className="text-sm">
          Short name (in addresses, can&apos;t change)
          <input name="slug" required placeholder="e.g. operations" className={`${input} mt-1 w-full`} />
        </label>
      )}
      <label className="text-sm">
        Name
        <input name="name" required defaultValue={d?.name} placeholder="Augustan OS …" className={`${input} mt-1 w-full`} />
      </label>
      <label className="text-sm sm:col-span-2">
        Description
        <input name="description" defaultValue={d?.description} className={`${input} mt-1 w-full`} />
      </label>
      <label className="text-sm">
        Status
        <select name="status" defaultValue={d?.status ?? "COMING_SOON"} className={`${input} mt-1 w-full`}>
          <option value="COMING_SOON">Coming soon</option>
          <option value="AVAILABLE">Available</option>
        </select>
      </label>
      <label className="text-sm">
        Opens at
        <input name="homePath" defaultValue={d?.homePath ?? "/"} className={`${input} mt-1 w-full`} />
      </label>
      <label className="text-sm">
        Order
        <input name="sortOrder" defaultValue={String(d?.sortOrder ?? 10)} inputMode="numeric" className={`${input} mt-1 w-full`} />
      </label>
      <div className="flex items-end">
        <button className={button}>{d ? "Save division" : "Add division"}</button>
      </div>
    </form>
  );
}
