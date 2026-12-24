import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { addMonths, lifeEndMonth, methodLabel, monthLabel, monthsBetween, usualMonthly } from "@/modules/finance/assets";
import { assetChoices, loadAsset } from "@/modules/finance/asset-data";
import { card, Notices, one } from "../../inventory/shared";
import { TaxSection } from "./tax-section";
import { deleteAssetAction, disposeAssetAction, transferAssetAction, undoDisposalAction, undoTransferAction } from "../actions";

const je = (n: number) => `JE-${String(n).padStart(4, "0")}`;
const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const label = "flex flex-col gap-1 text-sm";

export default function Page({ params, searchParams }: PageProps<"/assets/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <AssetPage params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function AssetPage({ params, searchParams }: { params: PageProps<"/assets/[id]">["params"]; searchParams: PageProps<"/assets/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const data = await loadAsset(organization.id, id, today);
  if (!data) notFound();
  const { asset, terms, accumulated, rows, lastDone, locked } = data;
  const fmt = (c: bigint) => formatMoney(money(c, asset.entity.currency));
  const isAdmin = hasRole(role, "ADMIN");
  const choices = isAdmin && !asset.disposedOn ? await assetChoices(asset.entityId) : null;
  const disposed = asset.disposedOn?.toISOString().slice(0, 10);

  return (
    <>
      <PageHeader
        title={asset.name}
        description={`${asset.entity.name} · ${asset.location?.name ?? "Whole company"} · in service ${monthLabel(terms.inServiceMonth)} · ${Math.floor(asset.lifeMonths / 12)} years${asset.lifeMonths % 12 ? ` ${asset.lifeMonths % 12} months` : ""}, ${methodLabel(terms).toLowerCase()}`}
      />
      <div className="mt-6 flex flex-col gap-4">
        <p className="text-sm">
          <Link href={`/assets?entity=${asset.entityId}`} className="text-accent hover:underline">
            ‹ Fixed assets
          </Link>
          {isAdmin && (
            <>
              {" · "}
              <Link href={`/assets/${asset.id}/edit`} className="text-accent hover:underline">
                Change
              </Link>
            </>
          )}
        </p>
        <Notices error={one(query.error)} done={one(query.done)} />
        <div className="grid gap-3 sm:grid-cols-4">
          {[
            ["Cost", fmt(asset.cost)],
            ["Depreciated", fmt(accumulated)],
            ["Worth on the books", asset.disposedOn ? "Off the books" : fmt(asset.cost - accumulated)],
            ["A month", fmt(usualMonthly(terms))],
          ].map(([l, v]) => (
            <div key={l} className={`${card} p-4`}>
              <p className="text-sm text-zinc-500">{l}</p>
              <p className="mt-1 text-2xl font-semibold">{v}</p>
            </div>
          ))}
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {asset.assetAccount.code} {asset.assetAccount.name} · {asset.accumAccount.code} {asset.accumAccount.name} · {asset.expenseAccount.code} {asset.expenseAccount.name}
          {asset.salvage > 0n && ` · salvage ${fmt(asset.salvage)}`}
          {asset.before > 0n && ` · ${fmt(asset.before)} depreciated before ${monthLabel(terms.startMonth)}`}
          {!asset.disposedOn && ` · last depreciation ${monthLabel(addMonths(lifeEndMonth(terms), -1))}`}
        </p>
        {asset.note && <p className="text-sm">{asset.note}</p>}
        {asset.splitFrom && (
          <p className="text-sm">
            Part of{" "}
            <Link href={`/assets/${asset.splitFrom.id}`} className="text-accent hover:underline">
              {asset.splitFrom.name}
            </Link>
            , taken off the books on its own.
          </p>
        )}
        {asset.parts.length > 0 && (
          <section className={`${card} p-4 text-sm`}>
            <h2 className="font-semibold">Parts sold</h2>
            <ul className="mt-2">
              {asset.parts.map((p) => (
                <li key={p.id} className="border-t border-zinc-100 py-1.5 first:border-0 dark:border-zinc-900">
                  <Link href={`/assets/${p.id}`} className="text-accent hover:underline">
                    {p.name}
                  </Link>
                  : cost {fmt(p.cost)}, {p.disposalProceeds ? `sold for ${fmt(p.disposalProceeds)}` : "scrapped"}
                  {p.disposedOn ? ` on ${p.disposedOn.toISOString().slice(0, 10)}` : ""}
                </li>
              ))}
            </ul>
          </section>
        )}
        {(asset.transfers.length > 0 || (choices && choices.shops.length > 0)) && (
          <section className={`${card} p-4 text-sm`}>
            <h2 className="font-semibold">Moved between shops</h2>
            {asset.transfers.length > 0 ? (
              <ul className="mt-2">
                {asset.transfers.map((t, i) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 py-1.5 first:border-0 dark:border-zinc-900">
                    <span>
                      {t.date.toISOString().slice(0, 10)}: {t.fromLocation?.name ?? "Whole company"} → {t.toLocation?.name ?? "Whole company"} ·{" "}
                      <Link href={`/transactions/${t.entry.id}`} className="text-accent hover:underline">
                        {je(t.entry.number)}
                      </Link>
                    </span>
                    {isAdmin && i === asset.transfers.length - 1 && !asset.disposedOn ? (
                      <form action={undoTransferAction}>
                        <input type="hidden" name="asset" value={asset.id} />
                        <button className="text-xs underline">Undo</button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {choices && (
              <form action={transferAssetAction} className="mt-3 flex flex-wrap items-end gap-3">
                <input type="hidden" name="asset" value={asset.id} />
                <label className={label}>
                  Moved on
                  <input type="date" name="date" defaultValue={today} max={today} className={inputClass} />
                </label>
                <label className={label}>
                  To
                  <select name="to" required defaultValue="" className={inputClass}>
                    <option value="" disabled>
                      Choose…
                    </option>
                    {choices.shops
                      .filter((s) => s.id !== asset.locationId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </label>
                <button className={secondary}>Move to another shop</button>
                <span className="w-full text-xs text-zinc-500">
                  Record depreciation through the month before first. Its cost and depreciation move to the new shop; the month it moves and later are charged there.
                </span>
              </form>
            )}
          </section>
        )}

        {asset.disposedOn ? (
          <section className={`${card} p-4 text-sm`}>
            <p>
              {asset.disposalProceeds ? `Sold for ${fmt(asset.disposalProceeds)}` : "Scrapped"} on {disposed}
              {asset.disposalEntry && (
                <>
                  {" · "}
                  <Link href={`/transactions/${asset.disposalEntry.id}`} className="text-accent hover:underline">
                    {je(asset.disposalEntry.number)}
                  </Link>
                </>
              )}
            </p>
            {isAdmin && (
              <form action={undoDisposalAction} className="mt-3">
                <input type="hidden" name="asset" value={asset.id} />
                <button className={secondary}>Undo the sale</button>
              </form>
            )}
          </section>
        ) : (
          choices && (
            <section className={`${card} p-4`}>
              <h2 className="font-semibold">Sold or scrapped</h2>
              <form action={disposeAssetAction} className="mt-3 flex flex-wrap items-end gap-3">
                <input type="hidden" name="asset" value={asset.id} />
                <label className={label}>
                  Date
                  <input type="date" name="date" defaultValue={today} max={today} className={inputClass} />
                </label>
                <label className={label}>
                  Share (%)
                  <input name="share" inputMode="decimal" defaultValue="100" className={`${inputClass} w-20`} />
                </label>
                <label className={label}>
                  Received (0 if scrapped)
                  <input name="proceeds" inputMode="decimal" defaultValue="0" className={`${inputClass} w-32`} />
                </label>
                <label className={label}>
                  Into
                  <select name="bank" className={inputClass} defaultValue={choices.bank.find((a) => a.code === "1010")?.id ?? choices.bank[0]?.id}>
                    {choices.bank.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Gain or loss to
                  <select name="gainLoss" required defaultValue="" className={inputClass}>
                    <option value="" disabled>
                      Choose…
                    </option>
                    {choices.gainLoss.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button className={secondary}>Take off the books</button>
              </form>
              <p className="mt-2 text-xs text-zinc-500">
                Record depreciation through the month before first. The cost and its depreciation come off the books; what&apos;s received above or below what it&apos;s worth on the books is a gain or loss. For part of it (say 2 of 8 freezers, 25%), that share of the cost and depreciation comes off and the rest carries on.
              </p>
              {!locked && (
                <form action={deleteAssetAction} className="mt-3">
                  <input type="hidden" name="asset" value={asset.id} />
                  <button className={secondary}>Delete (added by mistake)</button>
                </form>
              )}
            </section>
          )
        )}

        <section className={`${card} overflow-x-auto`}>
          <h2 className="px-4 pt-4 font-semibold">Schedule</h2>
          <table className="mt-3 w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr className="border-b border-zinc-200 dark:border-zinc-800">
                <th className="px-4 py-2 font-medium">Month</th>
                <th className="px-4 py-2 text-right font-medium">Depreciation</th>
                <th className="px-4 py-2 text-right font-medium">Depreciated to date</th>
                <th className="px-4 py-2 text-right font-medium">Worth after</th>
                <th className="px-4 py-2 font-medium">In the books</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.month} className={`border-b border-zinc-100 last:border-0 dark:border-zinc-900 ${monthsBetween(r.month, lastDone) < 0 ? "text-zinc-500" : ""}`}>
                  <td className="px-4 py-1.5">{monthLabel(r.month)}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{fmt(r.amount)}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{fmt(r.accumulated)}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{fmt(asset.cost - r.accumulated)}</td>
                  <td className="px-4 py-1.5">
                    {r.recorded !== null ? (
                      r.entryId ? (
                        <Link href={`/transactions/${r.entryId}`} className="text-accent hover:underline">
                          {r.recorded === r.amount ? "Recorded" : `Recorded ${fmt(r.recorded)}`}
                        </Link>
                      ) : (
                        "Recorded"
                      )
                    ) : monthsBetween(r.month, lastDone) >= 0 ? (
                      <span className="text-warn">Not yet</span>
                    ) : (
                      ""
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <TaxSection asset={asset} terms={terms} isAdmin={isAdmin} fmt={fmt} thisYear={Number(today.slice(0, 4))} currency={asset.entity.currency} />
      </div>
    </>
  );
}
