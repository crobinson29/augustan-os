import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { AccountTabs } from "../accounts/account-tabs";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { monthLabel, usualMonthly } from "@/modules/finance/assets";
import { loadAssets } from "@/modules/finance/asset-data";
import { card, Notices, one, primary } from "../inventory/shared";
import { matchRunAction, recordRunAction, undoRunAction } from "./actions";
import { TaxSummary } from "./tax-summary";

const je = (n: number) => `JE-${String(n).padStart(4, "0")}`;
const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function Page({ searchParams }: PageProps<"/assets">) {
  return (
    <>
      <PageHeader title="Fixed assets" description="Equipment and build-outs, what they're worth today, and each month's depreciation in the books." />
      <div className="mt-4">
        <AccountTabs active="assets" />
      </div>
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Assets searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Assets({ searchParams }: { searchParams: PageProps<"/assets">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const chosen = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!chosen) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const today = new Date().toISOString().slice(0, 10);
  const data = await loadAssets(organization.id, chosen.id, today);
  if (!data) return <p className="mt-6 text-sm text-zinc-600">That company wasn&apos;t found.</p>;
  const fmt = (c: bigint) => formatMoney(money(c, data.entity.currency));
  const isAdmin = hasRole(role, "ADMIN");
  const canRecord = hasRole(role, "MEMBER");
  const inUse = data.rows.filter((r) => !r.asset.disposedOn);
  const cost = inUse.reduce((t, r) => t + r.asset.cost, 0n);
  const accumulated = inUse.reduce((t, r) => t + r.accumulated, 0n);
  const monthly = inUse.reduce((t, r) => t + usualMonthly(r.terms), 0n);
  const lastRun = data.runs[0];
  const thisYear = Number(today.slice(0, 4));
  const asked = Number(one(params.taxYear));
  const taxYear = Number.isInteger(asked) && asked >= 1990 && asked <= thisYear + 5 ? asked : thisYear;

  return (
    <div className="mt-6 flex flex-col gap-4">
      {entities.length > 1 && (
        <nav aria-label="Company" className="flex flex-wrap gap-2 text-sm">
          {entities.map((e) => (
            <Link
              key={e.id}
              href={`/assets?entity=${e.id}`}
              aria-current={e.id === chosen.id ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${e.id === chosen.id ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
            >
              {e.name}
            </Link>
          ))}
        </nav>
      )}
      <Notices error={one(params.error)} done={one(params.done)} />

      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Cost of assets in use", fmt(cost)],
          ["Depreciated so far", fmt(accumulated)],
          ["Worth on the books", fmt(cost - accumulated)],
          ["Depreciation a month", fmt(monthly)],
        ].map(([l, v]) => (
          <div key={l} className={`${card} p-4`}>
            <p className="text-sm text-zinc-500">{l}</p>
            <p className="mt-1 text-2xl font-semibold">{v}</p>
          </div>
        ))}
      </div>

      {data.next && (
        <section className={`${card} p-4`}>
          <h2 className="font-semibold">
            Next: {monthLabel(data.next)} depreciation, {fmt(data.total)}
          </h2>
          {data.behind > 1 && <p className="mt-1 text-sm text-warn">{data.behind} finished months aren&apos;t recorded yet: record them one at a time, oldest first.</p>}
          {data.items.length > 0 && (
            <ul className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
              {data.items.map((i) => (
                <li key={i.assetId}>
                  {i.name}: {fmt(i.amount)}
                </li>
              ))}
            </ul>
          )}
          {canRecord && (
            <div className="mt-3 flex flex-col gap-3">
              {data.matches.length > 0 && (
                <div className="text-sm">
                  <p className="font-medium">Already in the books? These charge depreciation in or just after {monthLabel(data.next)}:</p>
                  <ul className="mt-2 flex flex-col gap-2">
                    {data.matches.map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center gap-3">
                        <Link href={`/transactions/${m.id}`} className="text-accent hover:underline">
                          {je(m.number)}
                        </Link>
                        <span>
                          {shortDate(m.date)} · {m.memo} · {fmt(m.amount)}
                          {m.exact ? <span className="text-good"> · the same amount</span> : null}
                        </span>
                        {m.exact ? (
                          <form action={matchRunAction}>
                            <input type="hidden" name="entity" value={chosen.id} />
                            <input type="hidden" name="month" value={data.next!} />
                            <input type="hidden" name="entry" value={m.id} />
                            <button className={secondary}>This is it</button>
                          </form>
                        ) : (
                          <span className="text-xs text-zinc-500">Not {fmt(data.total)}, so it can&apos;t be matched: check the assets or record the month.</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <form action={recordRunAction}>
                <input type="hidden" name="entity" value={chosen.id} />
                <input type="hidden" name="month" value={data.next} />
                <button className={primary}>Record {monthLabel(data.next)} depreciation</button>
              </form>
              <p className="text-xs text-zinc-500">One entry dated the month&apos;s last day: depreciation expense against accumulated depreciation, by shop. If your accountant already booked it, match it above instead.</p>
            </div>
          )}
        </section>
      )}

      <section className={`${card} overflow-x-auto`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
          <h2 className="font-semibold">Assets</h2>
          {isAdmin && (
            <Link href={`/assets/new?entity=${chosen.id}`} className={primary}>
              Add an asset
            </Link>
          )}
        </div>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-zinc-500">
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="px-4 py-2 font-medium">Asset</th>
              <th className="px-4 py-2 font-medium">Shop</th>
              <th className="px-4 py-2 font-medium">In service</th>
              <th className="px-4 py-2 text-right font-medium">Cost</th>
              <th className="px-4 py-2 text-right font-medium">Depreciated</th>
              <th className="px-4 py-2 text-right font-medium">Worth on the books</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.asset.id} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                <td className="px-4 py-2">
                  <Link href={`/assets/${r.asset.id}`} className="text-accent hover:underline">
                    {r.asset.name}
                  </Link>
                  {r.asset.disposedOn && <span className="text-zinc-500"> · {r.asset.disposalProceeds ? "sold" : "scrapped"} {shortDate(r.asset.disposedOn.toISOString().slice(0, 10))}</span>}
                </td>
                <td className="px-4 py-2">{r.asset.location?.name ?? "Whole company"}</td>
                <td className="px-4 py-2">{monthLabel(r.terms.inServiceMonth)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(r.asset.cost)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(r.accumulated)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.asset.disposedOn ? "–" : fmt(r.bookValue)}</td>
              </tr>
            ))}
            {data.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-3 text-zinc-500">No assets yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {data.runs.length > 0 && (
        <section className={`${card} p-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Depreciation recorded</h2>
            {isAdmin && lastRun && (
              <form action={undoRunAction}>
                <input type="hidden" name="entity" value={chosen.id} />
                <button className={secondary}>Undo {monthLabel(lastRun.month)}</button>
              </form>
            )}
          </div>
          <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {data.runs.slice(0, 24).map((r) => {
              const e = r.entry ?? r.matched;
              return (
                <li key={r.id}>
                  {monthLabel(r.month)}: {fmt(r.amount)}
                  {e && (
                    <>
                      {" · "}
                      <Link href={`/transactions/${e.id}`} className="text-accent hover:underline">
                        {je(e.number)}
                      </Link>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <TaxSummary organizationId={organization.id} entityId={chosen.id} year={taxYear} thisYear={thisYear} fmt={fmt} />
    </div>
  );
}
