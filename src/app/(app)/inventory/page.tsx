import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { baseUnitCostHc, formatHc, showQuantity } from "@/modules/inventory/inventory";
import { costAccounts } from "@/modules/inventory/inventory-data";
import { createItemAction } from "./actions";
import { ItemFields } from "./item-fields";
import { card, EntitySwitch, InventoryTabs, Notices, one, pickEntity, primary } from "./shared";

export default function Page({ searchParams }: PageProps<"/inventory">) {
  return (
    <>
      <PageHeader title="Inventory & recipes" description="What the shops stock, what it costs, and what each menu item costs to make." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Items searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Items({ searchParams }: { searchParams: PageProps<"/inventory">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const showArchived = one(params.show) === "archived";
  const [items, accounts, vendors] = await Promise.all([
    db.inventoryItem.findMany({
      where: { entityId: entity.id, archivedAt: showArchived ? { not: null } : null },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    costAccounts(entity.id),
    db.contact.findMany({ where: { organizationId: organization.id, isVendor: true, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const accountName = new Map(accounts.map((a) => [a.id, `${a.code} ${a.name}`]));
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const canEdit = hasRole(role, "MEMBER");
  const food = accounts.find((a) => a.code === "5000");

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InventoryTabs active="items" entity={entity.id} />
        <EntitySwitch entities={entities} current={entity.id} path="/inventory" />
      </div>
      <Notices error={one(params.error)} done={one(params.done)} />
      <section className={`overflow-x-auto ${card}`}>
        <table className="w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Item</th>
              <th className="py-2 pr-4 text-left font-medium">Category</th>
              <th className="py-2 pr-4 text-left font-medium">Counted by</th>
              <th className="py-2 pr-4 text-right font-medium">Cost</th>
              <th className="py-2 pr-4 text-right font-medium">Per recipe unit</th>
              <th className="py-2 pr-4 text-right font-medium">Par</th>
              <th className="py-2 pr-4 text-left font-medium">Account</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-3 text-zinc-500">{showArchived ? "No archived items." : "No items yet. Add the first one below."}</td></tr>
            ) : (
              items.map((i) => (
                <tr key={i.id} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-2"><Link href={`/inventory/items/${i.id}`} className="underline">{i.name}</Link></td>
                  <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">{i.category ?? "–"}</td>
                  <td className="py-2 pr-4">
                    {i.countUnit}
                    {i.countUnit !== i.baseUnit ? <span className="text-zinc-500"> of {showQuantity(i.sizeMilli)} {i.baseUnit}</span> : null}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">{fmt(i.unitCost)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{formatHc(baseUnitCostHc(i.unitCost, i.sizeMilli))} / {i.baseUnit}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{i.parMilli === null ? "–" : showQuantity(i.parMilli)}</td>
                  <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">{i.accountId ? accountName.get(i.accountId) ?? "–" : "–"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
      <Link href={showArchived ? `/inventory?entity=${entity.id}` : `/inventory?entity=${entity.id}&show=archived`} className="text-sm underline">
        {showArchived ? "Show current items" : "Show archived items"}
      </Link>
      {canEdit && !showArchived ? (
        <section className={`p-4 ${card}`}>
          <h2 className="mb-3 font-semibold">Add an item</h2>
          <form action={createItemAction} className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="entityId" value={entity.id} />
            <ItemFields v={{ name: "", category: "", baseUnit: "", countUnit: "", size: "", unitCost: "", par: "", accountId: food?.id ?? "", vendorId: "" }} accounts={accounts} vendors={vendors} />
            <p className="text-xs text-zinc-500 sm:col-span-2 lg:col-span-4">
              Example: a case of mix holding 384 oz at $48.00 is counted by the case, recipes use oz, 384 oz in a case. For things used whole (cones, cups), use
              the same word for both units.
            </p>
            <div className="sm:col-span-2 lg:col-span-4"><button className={primary}>Add item</button></div>
          </form>
        </section>
      ) : null}
    </div>
  );
}
