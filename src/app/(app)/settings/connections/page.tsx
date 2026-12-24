// Settings → Connections: the POS connection (automatic daily sales), each shop's POS location,
// when sales last came in and which days are missing, and the Franchise fees switch.
// Moved here from Settings → POS Connection (/settings/pos redirects here).
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { loadCompleteness } from "@/modules/finance/completeness-data";
import { loadScope } from "@/modules/finance/report-data";
import { toastConnectionInfo, toastSettingsFor } from "@/modules/finance/toast-sync";
import { isCashAccount } from "@/modules/finance/reports";
import { payConnection } from "@/modules/operations/pay-link-data";
import { bankFeedFor } from "@/modules/bookkeeping/bank-feed-data";
import { isMoneyAccount } from "@/modules/bookkeeping/expense-agent";
import { formatMoney, money } from "@/lib/money";
import { connectBankFeedAction, disconnectBankFeedAction, fetchBankFeedAction, mapBankFeedAction } from "./bank-feed-actions";
import { removePayAction, savePayAction } from "./pay-actions";
import { Notices, one } from "../../inventory/shared";
import { SettingsTabs } from "../settings-tabs";
import { setFranchiseFeesAction } from "./franchise-actions";
import { ToastPanel } from "./toast-panel";

// Each request (a backfill chunk, a fetch) may run this long: within Vercel Hobby's limit.
export const maxDuration = 60;

const card = "rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950";
const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
/** How far back "missing dates" looks. */
const MISSING_DAYS = 60;
const dayText = (d: Date) => d.toISOString().slice(0, 10);
const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });
const shortDay = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function ConnectionsPage({ searchParams }: PageProps<"/settings/connections">) {
  return (
    <>
      <PageHeader title="Settings" description="Your organization, its companies, members and permissions." />
      <SettingsTabs active="connections" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Connections searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Connections({ searchParams }: { searchParams: PageProps<"/settings/connections">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "MEMBER")) {
    return <p className="mt-6 text-sm text-zinc-600">Viewers can&apos;t change connections. Ask an admin or owner to change your role.</p>;
  }
  const params = await searchParams;
  const isAdmin = hasRole(role, "ADMIN");

  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    include: {
      locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true, toastGuid: true } },
      posSyncStatus: true,
    },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];

  // This organization's saved connection (never the ID or secret themselves).
  const [info, settings, org, pay, assetAccounts, feed, moneyAccounts] = await Promise.all([
    toastConnectionInfo(organization.id),
    toastSettingsFor(organization.id),
    db.organization.findUniqueOrThrow({ where: { id: organization.id }, select: { franchiseFeesEnabled: true } }),
    payConnection(organization.id, entity.id),
    db.ledgerAccount.findMany({ where: { entityId: entity.id, archivedAt: null, type: "ASSET" }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, type: true } }),
    bankFeedFor(organization.id, entity.id),
    db.ledgerAccount.findMany({ where: { entityId: entity.id, archivedAt: null }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
  ]);
  const feedChoices = moneyAccounts.filter((a) => isMoneyAccount(a.code));
  const depositChoices = assetAccounts.filter((a) => isCashAccount(a.code, a.type));
  const connection = info
    ? { provider: info.provider, apiHost: info.apiHost, clientIdHint: info.clientIdHint, timeZone: info.timeZone, updatedAt: info.updatedAt.toISOString().slice(0, 10) }
    : null;

  // Days with no POS sales in the last 60 days, per shop (closed days left out), as on the Incomplete badge.
  const today = new Date();
  const yesterday = dayText(new Date(today.getTime() - 86_400_000));
  const from = dayText(new Date(today.getTime() - MISSING_DAYS * 86_400_000));
  const scope = await loadScope(organization.id, entity.id);
  const gaps = scope ? (await loadCompleteness(scope, from, yesterday, today)).missing.filter((m) => m.kind === "sales") : [];
  const status = entity.posSyncStatus;
  const errorIsNewest = status?.lastErrorAt && (!status.lastSuccessAt || status.lastErrorAt > status.lastSuccessAt);
  const linked = entity.locations.filter((l) => l.toastGuid);

  return (
    <div className="mt-4 flex flex-col gap-4">
      <Notices error={one(params.error)} done={one(params.done)} />
      {entities.length > 1 ? (
        <p className="text-sm text-zinc-600">
          Shops of <strong>{entity.legalName ?? entity.name}</strong>.{" "}
          {entities
            .filter((e) => e.id !== entity.id)
            .map((e) => (
              <Link key={e.id} href={`/settings/connections?entity=${e.id}`} className="mr-2 underline">
                Switch to {e.name}
              </Link>
            ))}
        </p>
      ) : null}

      <section className={card}>
        <h2 className="font-medium">POS sales: status</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-zinc-500">Connection</dt>
          <dd>{connection ? `Connected (${connection.provider === "SQUARE" ? "Square" : "your POS"}), saved ${connection.updatedAt}` : "Not connected yet: enter the details under 1. Connection below."}</dd>
          <dt className="text-zinc-500">Shops linked</dt>
          <dd>
            {linked.length} of {entity.locations.length}
            {linked.length < entity.locations.length ? <span className="text-zinc-500">: {entity.locations.filter((l) => !l.toastGuid).map((l) => l.name).join(", ")} not linked</span> : null}
          </dd>
          <dt className="text-zinc-500">Last successful fetch</dt>
          <dd>
            {status?.lastSuccessAt ? (
              <>
                {when(status.lastSuccessAt)}
                {status.lastSuccessThrough ? <span className="text-zinc-500"> · sales through {shortDay(dayText(status.lastSuccessThrough))}</span> : null}
              </>
            ) : (
              <span className="text-zinc-500">None yet</span>
            )}
          </dd>
          {errorIsNewest && status?.lastErrorAt ? (
            <>
              <dt className="text-zinc-500">Last problem</dt>
              <dd className="text-bad">
                {when(status.lastErrorAt)}: {status.lastError}
              </dd>
            </>
          ) : null}
          <dt className="text-zinc-500">Missing dates</dt>
          <dd>
            {gaps.length === 0 ? (
              <span className="text-good">None in the last {MISSING_DAYS} days</span>
            ) : (
              <ul className="flex flex-col gap-1">
                {gaps.map((g) => (
                  <li key={g.text} className="text-warn">{g.text}</li>
                ))}
                <li className="text-xs text-zinc-500">
                  Last {MISSING_DAYS} days, not counting days marked closed. Fetch them below, import a POS file, or mark days closed on{" "}
                  <Link href="/settings/closed-days" className="underline">Closed days</Link>.
                </li>
              </ul>
            )}
          </dd>
        </dl>
      </section>

      <section className={card}>
        <p className="mb-3 text-sm text-zinc-600">
          Connect your POS so each shop&apos;s daily sales come in by themselves. Files from any POS can still be imported on{" "}
          <Link href="/transactions/import?type=pos" className="underline">Transactions → Import</Link>.
        </p>
        <ToastPanel
          entityId={entity.id}
          shops={entity.locations}
          connection={connection}
          setupProblem={"problem" in settings ? settings.problem : null}
          isAdmin={isAdmin}
          nightly={Boolean(process.env.CRON_SECRET)}
          organizationName={organization.name}
        />
      </section>

      <section id="online-payments" className={card}>
        <h2 className="font-medium">Online invoice payments</h2>
        <p className="mt-1 text-sm text-zinc-600">
          Customers pay invoices by card through your own Stripe account: each invoice gets a pay link, and payments and Stripe&apos;s fee are
          recorded by themselves. Stripe charges its usual card fee per payment; Augustan adds nothing.
        </p>
        {pay ? (
          <p className="mt-2 text-sm">
            Connected for <strong>{entity.legalName ?? entity.name}</strong> with key …{pay.keyHint}
            {pay.live ? " (live: real money)" : " (test mode: no real money moves)"}. Payments land in {pay.depositAccount.code} {pay.depositAccount.name} until Stripe pays them
            out to your bank.
          </p>
        ) : (
          <p className="mt-2 text-sm text-zinc-600">Not connected for {entity.legalName ?? entity.name}.</p>
        )}
        {isAdmin ? (
          <>
            <form action={savePayAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
              <input type="hidden" name="entityId" value={entity.id} />
              <label className="flex flex-col gap-1">
                <span className="text-zinc-600">{pay ? "New secret key (blank keeps the saved one)" : "Stripe secret key"}</span>
                <input name="key" type="password" autoComplete="off" placeholder="sk_live_… or rk_live_…" className="w-72 rounded-md border border-zinc-300 px-3 py-1.5 dark:border-zinc-700 dark:bg-zinc-900" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-zinc-600">Payments land in</span>
                <select name="depositAccountId" defaultValue={pay?.depositAccount.id ?? ""} className="rounded-md border border-zinc-300 px-3 py-1.5 dark:border-zinc-700 dark:bg-zinc-900">
                  {pay ? null : <option value="">1090 Online payments clearing (made if missing)</option>}
                  {depositChoices.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <button className="rounded-md bg-accent px-3 py-1.5 font-medium text-white hover:opacity-90">{pay ? "Save" : "Connect"}</button>
            </form>
            <p className="mt-2 text-xs text-zinc-500">
              In Stripe: Developers → API keys. A restricted key needs only Checkout Sessions: write and PaymentIntents: read. The key is checked with
              Stripe, stored encrypted, and never shown again (only its last 4).
            </p>
            {pay ? (
              <form action={removePayAction} className="mt-2">
                <input type="hidden" name="entityId" value={entity.id} />
                <button className="text-sm text-zinc-600 underline">Disconnect</button>
              </form>
            ) : null}
          </>
        ) : (
          <p className="mt-2 text-xs text-zinc-500">Admins and owners connect Stripe.</p>
        )}
      </section>

      <section id="bank-feed" className={card}>
        <h2 className="font-medium">Bank feed</h2>
        <p className="mt-1 text-sm text-zinc-600">
          New bank and card transactions come in by themselves each night through SimpleFIN Bridge (bridge.simplefin.org), which links to
          your banks. SimpleFIN charges its own small yearly fee, paid to them. Augustan can only read transactions and balances, never move
          money, and each line waits in the <Link href={`/bookkeeping/review?entity=${entity.id}`} className="underline">Review queue</Link> until someone approves it.
        </p>
        {feed ? (
          <>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
              <dt className="text-zinc-500">Connection</dt>
              <dd>Connected through {feed.host}, since {dayText(feed.createdAt)}</dd>
              <dt className="text-zinc-500">Last successful fetch</dt>
              <dd>
                {feed.lastSuccessAt ? when(feed.lastSuccessAt) : <span className="text-zinc-500">None yet</span>}
                {feed.lastThrough ? <span className="text-zinc-500"> · through {shortDay(dayText(feed.lastThrough))}</span> : null}
              </dd>
              {feed.lastErrorAt && (!feed.lastSuccessAt || feed.lastErrorAt > feed.lastSuccessAt) ? (
                <>
                  <dt className="text-zinc-500">Last problem</dt>
                  <dd className="text-bad">{when(feed.lastErrorAt)}: {feed.lastError}</dd>
                </>
              ) : null}
              {feed.lastMessages.length > 0 ? (
                <>
                  <dt className="text-zinc-500">SimpleFIN says</dt>
                  <dd className="text-warn">{feed.lastMessages.join(" ")}</dd>
                </>
              ) : null}
            </dl>
            {feed.accounts.length === 0 ? (
              <p className="mt-3 text-sm text-zinc-600">No accounts listed yet: press Fetch now.</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="text-left text-zinc-500">
                    <th className="py-1 font-normal">Bank account</th>
                    <th className="py-1 text-right font-normal">Bank&apos;s balance</th>
                    <th className="py-1 pl-4 font-normal">Goes to</th>
                  </tr>
                </thead>
                <tbody>
                  {feed.accounts.map((a) => (
                    <tr key={a.id} className="border-t border-zinc-100 dark:border-zinc-800">
                      <td className="py-2">
                        {a.name}
                        {a.orgName ? <span className="text-zinc-500"> · {a.orgName}</span> : null}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {a.balance === null ? "–" : a.currency.toUpperCase() === entity.currency.toUpperCase() ? formatMoney(money(a.balance, entity.currency)) : `${a.currency} (not ${entity.currency}: not imported)`}
                        {a.balanceDate ? <span className="block text-xs text-zinc-500">{shortDay(dayText(a.balanceDate))}</span> : null}
                      </td>
                      <td className="py-2 pl-4">
                        {isAdmin ? (
                          <form action={mapBankFeedAction} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="entityId" value={entity.id} />
                            <input type="hidden" name="feedAccountId" value={a.id} />
                            <select name="ledgerAccountId" defaultValue={a.ledgerAccount?.id ?? ""} aria-label={`Account in the books for ${a.name}`} className="rounded-md border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900">
                              <option value="">Not matched (nothing imported)</option>
                              {feedChoices.map((c) => (
                                <option key={c.id} value={c.id}>{c.code} {c.name}</option>
                              ))}
                            </select>
                            <button className={secondary}>Save</button>
                          </form>
                        ) : a.ledgerAccount ? (
                          `${a.ledgerAccount.code} ${a.ledgerAccount.name}`
                        ) : (
                          <span className="text-zinc-500">Not matched</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <form action={fetchBankFeedAction}>
                <input type="hidden" name="entityId" value={entity.id} />
                <button className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90">Fetch now</button>
              </form>
              {isAdmin ? (
                <form action={disconnectBankFeedAction}>
                  <input type="hidden" name="entityId" value={entity.id} />
                  <button className="text-sm text-zinc-600 underline">Disconnect</button>
                </form>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-zinc-500">
              Each fetch looks back 10 days before the last one (60 days the first time); lines already queued or already in the books are skipped,
              and pending transactions wait until they post.
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-zinc-600">Not connected for {entity.legalName ?? entity.name}.</p>
        )}
        {isAdmin ? (
          <>
            <form action={connectBankFeedAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
              <input type="hidden" name="entityId" value={entity.id} />
              <label className="flex flex-col gap-1">
                <span className="text-zinc-600">{feed ? "Reconnect with a new Setup Token" : "SimpleFIN Setup Token"}</span>
                <input name="token" type="password" autoComplete="off" required className="w-72 rounded-md border border-zinc-300 px-3 py-1.5 dark:border-zinc-700 dark:bg-zinc-900" />
              </label>
              <button className={feed ? secondary : "rounded-md bg-accent px-3 py-1.5 font-medium text-white hover:opacity-90"}>{feed ? "Reconnect" : "Connect"}</button>
            </form>
            <p className="mt-2 text-xs text-zinc-500">
              At bridge.simplefin.org: sign up, link your banks, then make a new app connection and copy its Setup Token here. A token works once; it
              is swapped for a private access address that is stored encrypted and never shown.
            </p>
          </>
        ) : (
          <p className="mt-2 text-xs text-zinc-500">Admins and owners connect the bank feed.</p>
        )}
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-medium">Franchise fees</h2>
            <p className="mt-1 text-sm text-zinc-600">
              For franchisees: royalty and brand fund rates, checks that each month&apos;s fees were recorded in full, and the franchise fee tile
              on the dashboard. {org.franchiseFeesEnabled ? "On for this organization." : "Off for this organization."}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {org.franchiseFeesEnabled ? (
              <Link href="/franchise-fees" className="text-sm text-accent hover:underline">Open franchise fees</Link>
            ) : null}
            {isAdmin ? (
              <form action={setFranchiseFeesAction}>
                <input type="hidden" name="on" value={org.franchiseFeesEnabled ? "false" : "true"} />
                <button
                  role="switch"
                  aria-checked={org.franchiseFeesEnabled}
                  aria-label="Franchise fees"
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${org.franchiseFeesEnabled ? "bg-accent" : "bg-zinc-300 dark:bg-zinc-700"}`}
                >
                  <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${org.franchiseFeesEnabled ? "translate-x-5" : "translate-x-0.5"}`} />
                </button>
              </form>
            ) : (
              <span className={secondary}>{org.franchiseFeesEnabled ? "On" : "Off"}</span>
            )}
          </div>
        </div>
        <p className="mt-2 text-xs text-zinc-500">Turning it off hides franchise fees everywhere; nothing is deleted, and turning it on again brings everything back.</p>
      </section>
    </div>
  );
}
