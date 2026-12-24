import { connection } from "next/server";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { showQuantity } from "@/modules/inventory/inventory";
import { menuOverview } from "@/modules/inventory/theoretical-data";
import { fetchMenuSalesAction, importProductMixAction, saveMenuLinksAction } from "../menu-actions";
import { card, EntitySwitch, InventoryTabs, Notices, one, pickEntity, primary } from "../shared";

export const maxDuration = 60;

export default function Page({ searchParams }: PageProps<"/inventory/menu">) {
  return (
    <>
      <PageHeader title="Inventory & recipes" description="Menu items: what the POS sold, and which recipe each item is, for theoretical vs actual usage." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Menu searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

async function Menu({ searchParams }: { searchParams: PageProps<"/inventory/menu">["searchParams"] }) {
  const { organization, role } = await requireMember();
  await connection();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const today = new Date();
  const yesterday = ymd(new Date(today.getTime() - 86_400_000));
  const to = parseEntryDate(one(params.to)) ? one(params.to) : yesterday;
  const from = parseEntryDate(one(params.from)) ? one(params.from) : ymd(new Date(Date.parse(to) - 29 * 86_400_000));
  const [overview, shops, posConnection] = await Promise.all([
    menuOverview(organization.id, entity.id, from, to),
    db.location.findMany({ where: { entityId: entity.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, toastGuid: true } }),
    db.toastConnection.findFirst({ where: { organizationId: organization.id }, select: { id: true } }),
  ]);
  if (!overview) return null;
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const canEdit = hasRole(role, "MEMBER");
  const linkedShops = shops.filter((s) => s.toastGuid).length;
  const unlinked = overview.sales.filter((s) => !overview.links.get(s.posItemId)?.recipeId && !overview.links.get(s.posItemId)?.ignored).length;

  return (
    <div className="mt-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InventoryTabs active="menu" entity={entity.id} />
        <EntitySwitch entities={entities} current={entity.id} path="/inventory/menu" />
      </div>
      <Notices error={one(params.error)} done={one(params.done)} />

      <form action="/inventory/menu" className={`flex flex-wrap items-end gap-3 p-4 text-sm ${card}`}>
        <input type="hidden" name="entity" value={entity.id} />
        <label className="flex flex-col gap-1"><span className="font-medium">From</span><input type="date" name="from" defaultValue={from} className={`${inputClass} w-40`} /></label>
        <label className="flex flex-col gap-1"><span className="font-medium">To</span><input type="date" name="to" defaultValue={to} className={`${inputClass} w-40`} /></label>
        <button className="rounded-md border border-zinc-300 px-3 py-2 font-medium dark:border-zinc-700">Show</button>
        <span className="text-muted">{overview.shopDays} shop-day{overview.shopDays === 1 ? "" : "s"} with item sales in these dates.</span>
      </form>

      <section className={`p-4 ${card}`}>
        <h2 className="font-semibold">Items sold, {from} to {to}</h2>
        <p className="mt-1 text-sm text-muted">
          Link each item to its recipe so finished counts can show what should have been used. Mark drinks bought ready, merchandise and the like as
          &quot;Not food&quot;. {unlinked ? `${unlinked} item${unlinked === 1 ? "" : "s"} not linked yet.` : overview.sales.length ? "Every item is linked or marked." : ""}
        </p>
        {overview.sales.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-500">
            No item sales in these dates. {posConnection ? "Fetch them from the POS below," : "Connect the POS (Settings → Connections) or"} import a product-mix file below.
          </p>
        ) : (
          <form action={saveMenuLinksAction}>
            <input type="hidden" name="entity" value={entity.id} />
            <input type="hidden" name="from" value={from} />
            <input type="hidden" name="to" value={to} />
            <table className="mt-3 w-full text-sm">
              <thead className="text-xs text-zinc-500">
                <tr>
                  <th className="py-2 text-left font-medium">POS item</th>
                  <th className="py-2 text-right font-medium">Sold</th>
                  <th className="py-2 text-right font-medium">Net sales</th>
                  <th className="py-2 pl-4 text-left font-medium">Recipe</th>
                </tr>
              </thead>
              <tbody>
                {overview.sales.map((s) => {
                  const link = overview.links.get(s.posItemId);
                  const value = link?.ignored ? "ignore" : (link?.recipeId ?? "");
                  return (
                    <tr key={s.posItemId} className="border-t border-zinc-100 dark:border-zinc-900">
                      <td className="py-2">
                        {s.name}
                        <input type="hidden" name="item" value={s.posItemId} />
                        <input type="hidden" name={`name:${s.posItemId}`} value={s.name} />
                      </td>
                      <td className="py-2 text-right tabular-nums">{showQuantity(s.quantityMilli)}</td>
                      <td className="py-2 text-right tabular-nums">{fmt(s.netCents)}</td>
                      <td className="py-2 pl-4">
                        <select name={`link:${s.posItemId}`} defaultValue={value} disabled={!canEdit} aria-label={`Recipe for ${s.name}`} className={`${inputClass} w-56 ${value === "" ? "border-warn" : ""}`}>
                          <option value="">Not linked</option>
                          <option value="ignore">Not food (leave out)</option>
                          {overview.recipes.map((r) => (
                            <option key={r.id} value={r.id}>{r.name}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {canEdit ? <button className={`${primary} mt-3`}>Save links</button> : null}
          </form>
        )}
      </section>

      {canEdit ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className={`p-4 ${card}`}>
            <h2 className="font-semibold">Fetch from the POS</h2>
            <p className="mt-1 text-sm text-muted">
              {posConnection
                ? `Asks the POS for menu item sales on days that don't have them yet (${linkedShops} linked shop${linkedShops === 1 ? "" : "s"}, up to 31 days). New days come in by themselves with the nightly sales.`
                : "The POS isn't connected: an admin connects it on Settings → Connections."}
            </p>
            {posConnection ? (
              <form action={fetchMenuSalesAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
                <input type="hidden" name="entity" value={entity.id} />
                <label className="flex flex-col gap-1"><span className="font-medium">From</span><input type="date" name="from" defaultValue={from} className={`${inputClass} w-40`} /></label>
                <label className="flex flex-col gap-1"><span className="font-medium">To</span><input type="date" name="to" defaultValue={to} className={`${inputClass} w-40`} /></label>
                <button className={primary}>Fetch item sales</button>
              </form>
            ) : null}
          </section>
          <section className={`p-4 ${card}`}>
            <h2 className="font-semibold">Import a product-mix file</h2>
            <p className="mt-1 text-sm text-muted">
              A CSV of item sales from any POS (often called Product mix or Item sales): item name and quantity, with net sales and a date column if it has
              them. Each day in the file replaces that shop&apos;s item sales for the day.
            </p>
            <form action={importProductMixAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
              <input type="hidden" name="entity" value={entity.id} />
              <label className="flex flex-col gap-1">
                <span className="font-medium">Shop</span>
                <select name="shop" required className={`${inputClass} w-40`}>
                  {shops.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1"><span className="font-medium">Day (if the file has no dates)</span><input type="date" name="date" className={`${inputClass} w-40`} /></label>
              <input type="file" name="file" accept=".csv,text/csv" required className="text-sm" />
              <button className={primary}>Import</button>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
