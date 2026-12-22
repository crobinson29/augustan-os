import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatTaxRate, frequencies } from "@/modules/finance/sales-tax";
import { loadSalesTax, taxChoices } from "@/modules/finance/sales-tax-data";
import { card, Notices, one, primary } from "../../inventory/shared";
import { addRateAction, removeRateAction, saveSettingsAction } from "../actions";

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const label = "flex flex-col gap-1 text-sm";

export default function Page({ searchParams }: PageProps<"/sales-tax/settings">) {
  return (
    <>
      <PageHeader title="Sales tax settings" description="How often the company files, when returns are due, and each shop's combined rate." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Settings searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Settings({ searchParams }: { searchParams: PageProps<"/sales-tax/settings">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const chosen = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!chosen) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const today = new Date().toISOString().slice(0, 10);
  const data = await loadSalesTax(organization.id, chosen.id, today);
  if (!data) return <p className="mt-6 text-sm text-zinc-600">That company wasn&apos;t found.</p>;
  const isAdmin = hasRole(role, "ADMIN");
  const choices = isAdmin ? await taxChoices(chosen.id) : null;
  const s = data.settings;
  const locked = data.filedCount > 0;
  const shops = data.entity.locations.filter((l) => !l.archivedAt);
  const rateRows = data.entity.locations.flatMap((l) => l.taxRates.map((r) => ({ ...r, shop: l.name })));

  return (
    <div className="mt-6 flex flex-col gap-4">
      <p className="text-sm">
        <Link href={`/sales-tax?entity=${chosen.id}`} className="text-accent hover:underline">
          ‹ Sales tax
        </Link>
        {entities.length > 1 && <span className="text-zinc-500"> · {data.entity.name}</span>}
      </p>
      <Notices error={one(params.error)} done={one(params.done)} />

      <section className={`${card} p-4`}>
        <h2 className="font-semibold">Filing</h2>
        {isAdmin && choices ? (
          <form action={saveSettingsAction} className="mt-3 flex flex-wrap items-end gap-3">
            <input type="hidden" name="entity" value={chosen.id} />
            <label className={label}>
              Files
              <select name="frequency" defaultValue={s?.frequency ?? "MONTHLY"} disabled={locked} className={inputClass}>
                {frequencies.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              {locked && <input type="hidden" name="frequency" value={s!.frequency} />}
            </label>
            <label className={label}>
              Due on day (of the next month)
              <input name="dueDay" type="number" min={1} max={31} defaultValue={s?.dueDay ?? 20} className={`${inputClass} w-24`} />
            </label>
            <label className={label}>
              Track from
              <input name="startDate" type="date" defaultValue={s?.start ?? `${today.slice(0, 7)}-01`} disabled={locked} className={inputClass} />
              {locked && <input type="hidden" name="startDate" value={s!.start} />}
            </label>
            <label className={label}>
              Tax account
              <select name="taxAccountId" defaultValue={s?.taxAccountId ?? choices.defaultTax} disabled={locked} className={inputClass}>
                <option value="">Choose…</option>
                {choices.liabilities.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} {a.name}
                  </option>
                ))}
              </select>
              {locked && <input type="hidden" name="taxAccountId" value={s!.taxAccountId} />}
            </label>
            <button className={primary}>{s ? "Save" : "Set up sales tax"}</button>
          </form>
        ) : (
          <p className="mt-2 text-sm text-zinc-600">
            {s ? `Files ${frequencies.find((f) => f.value === s.frequency)?.label.toLowerCase()}, due on day ${s.dueDay} of the next month, from ${shortDate(s.start)}.` : "Not set up yet."} An admin or owner changes these.
          </p>
        )}
        <p className="mt-3 text-xs text-zinc-500">
          Your state tells you how often to file and when (look it up on its revenue department&apos;s site; many use the 20th). A due date on a weekend or federal holiday moves to the next
          weekday; state-only holidays aren&apos;t counted, so check your state&apos;s calendar.{locked ? " Returns are filed, so only the due day can change." : ""}
        </p>
      </section>

      <section className={`${card} p-4`}>
        <h2 className="font-semibold">Rates per shop</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          The combined rate at each shop&apos;s address (state, county, city and district together). Only used to check the tax the POS collected: it never changes an amount in the books.
          When a rate changes, add the new one from its first day.
        </p>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-zinc-500">
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="py-2 pr-4 font-medium">Shop</th>
              <th className="py-2 pr-4 font-medium">From</th>
              <th className="py-2 pr-4 font-medium">Rate</th>
              <th className="py-2 font-medium"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {rateRows.map((r) => (
              <tr key={r.id} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                <td className="py-2 pr-4">{r.shop}</td>
                <td className="py-2 pr-4">{shortDate(r.fromDate.toISOString().slice(0, 10))}</td>
                <td className="py-2 pr-4">{formatTaxRate(r.rateMilli)}</td>
                <td className="py-2">
                  {isAdmin && (
                    <form action={removeRateAction}>
                      <input type="hidden" name="entity" value={chosen.id} />
                      <input type="hidden" name="rate" value={r.id} />
                      <button className={secondary}>Remove</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {rateRows.length === 0 && (
              <tr>
                <td colSpan={4} className="py-3 text-zinc-500">No rates yet.</td>
              </tr>
            )}
          </tbody>
        </table>
        {isAdmin && shops.length > 0 && (
          <form action={addRateAction} className="mt-4 flex flex-wrap items-end gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <input type="hidden" name="entity" value={chosen.id} />
            <label className={label}>
              Shop
              <select name="location" className={inputClass}>
                {shops.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              From
              <input name="fromDate" type="date" defaultValue={s?.start ?? `${today.slice(0, 7)}-01`} className={inputClass} />
            </label>
            <label className={label}>
              Rate (%)
              <input name="rate" placeholder="e.g. 8.25" inputMode="decimal" className={`${inputClass} w-28`} />
            </label>
            <button className={primary}>Add rate</button>
          </form>
        )}
      </section>
    </div>
  );
}
