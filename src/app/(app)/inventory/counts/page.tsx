import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { startCountAction } from "../actions";
import { card, EntitySwitch, InventoryTabs, Notices, one, pickEntity, primary } from "../shared";

export default function Page({ searchParams }: PageProps<"/inventory/counts">) {
  return (
    <>
      <PageHeader title="Inventory & recipes" description="Counts: what's on the shelves at each shop, and what it's worth." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Counts searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Counts({ searchParams }: { searchParams: PageProps<"/inventory/counts">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const [counts, locations, items] = await Promise.all([
    db.inventoryCount.findMany({
      where: { entityId: entity.id },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 200,
      include: { location: { select: { name: true } }, _count: { select: { lines: true } } },
    }),
    db.location.findMany({ where: { entityId: entity.id, archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    db.inventoryItem.count({ where: { entityId: entity.id, archivedAt: null } }),
  ]);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const n = new Date();
  const lastMonthEnd = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 0));

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InventoryTabs active="counts" entity={entity.id} />
        <EntitySwitch entities={entities} current={entity.id} path="/inventory/counts" />
      </div>
      <Notices error={one(params.error)} done={one(params.done)} />
      {hasRole(role, "MEMBER") ? (
        items === 0 ? (
          <p className="text-sm text-zinc-600">First add the items you stock on the <Link href={`/inventory?entity=${entity.id}`} className="underline">Items</Link> tab.</p>
        ) : (
          <form action={startCountAction} className={`flex flex-wrap items-end gap-3 p-4 text-sm ${card}`}>
            <input type="hidden" name="entityId" value={entity.id} />
            <label>
              <span className="font-medium">Shop</span>
              <select name="locationId" required className={inputClass}>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
            <label>
              <span className="font-medium">Date</span>
              <input type="date" name="date" required defaultValue={toDateInput(lastMonthEnd)} className={inputClass} />
            </label>
            <button className={primary}>Start a count</button>
            <p className="w-full text-xs text-zinc-500">Count at the end of the day (usually the last day of the month), after closing.</p>
          </form>
        )
      ) : null}
      <section className={`overflow-x-auto ${card}`}>
        <table className="w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Date</th>
              <th className="py-2 pr-4 text-left font-medium">Shop</th>
              <th className="py-2 pr-4 text-left font-medium">Status</th>
              <th className="py-2 pr-4 text-right font-medium">Items counted</th>
              <th className="py-2 pr-4 text-right font-medium">Value</th>
            </tr>
          </thead>
          <tbody>
            {counts.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-3 text-zinc-500">No counts yet.</td></tr>
            ) : (
              counts.map((c) => (
                <tr key={c.id} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-2"><Link href={`/inventory/counts/${c.id}`} className="underline tabular-nums">{toDateInput(c.date)}</Link></td>
                  <td className="py-2 pr-4">{c.location.name}</td>
                  <td className="py-2 pr-4">{c.status === "FINISHED" ? (c.entryId ? "Finished, in the books" : "Finished") : <span className="text-warn">Draft</span>}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{c._count.lines}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{c.value === null ? "–" : fmt(c.value)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
