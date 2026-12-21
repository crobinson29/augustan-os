import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { inputClass } from "@/components/form";
import { toDateInput } from "@/modules/finance/journal";
import { baseUnitCostHc, formatHc, showQuantity } from "@/modules/inventory/inventory";
import { costAccounts } from "@/modules/inventory/inventory-data";
import { archiveItemAction, updateItemAction } from "../../actions";
import { ItemFields } from "../../item-fields";
import { card, Notices, one, primary } from "../../shared";

export default function Page({ params, searchParams }: PageProps<"/inventory/items/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <Item params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Item({ params, searchParams }: { params: PageProps<"/inventory/items/[id]">["params"]; searchParams: PageProps<"/inventory/items/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const item = await db.inventoryItem.findFirst({
    where: { id, entity: { organizationId: organization.id } },
    include: { entity: { select: { currency: true } }, costs: { orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }], take: 50 }, recipeLines: { select: { recipe: { select: { id: true, name: true } } } } },
  });
  if (!item) notFound();
  const [accounts, vendors] = await Promise.all([
    costAccounts(item.entityId),
    db.contact.findMany({ where: { organizationId: organization.id, isVendor: true, OR: [{ archivedAt: null }, ...(item.vendorId ? [{ id: item.vendorId }] : [])] }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const fmt = (c: bigint) => formatMoney(money(c, item.entity.currency));
  const canEdit = hasRole(role, "MEMBER");
  const usedIn = [...new Map(item.recipeLines.map((l) => [l.recipe.id, l.recipe])).values()];

  return (
    <>
      <PageHeader title={item.name} description={`${fmt(item.unitCost)} a ${item.countUnit} · ${formatHc(baseUnitCostHc(item.unitCost, item.sizeMilli))} per ${item.baseUnit}`} />
      <div className="mt-6 flex flex-col gap-4">
        <Link href={`/inventory?entity=${item.entityId}`} className="text-sm underline">‹ Items</Link>
        <Notices error={one(query.error)} done={one(query.done)} />
        {item.archivedAt ? <p className="text-sm text-warn">Archived: left off new counts and ingredient lists.</p> : null}
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          {canEdit ? (
            <section className={`p-4 ${card}`}>
              <form action={updateItemAction} className="grid gap-3 text-sm sm:grid-cols-2">
                <input type="hidden" name="id" value={item.id} />
                <ItemFields
                  v={{
                    name: item.name,
                    category: item.category ?? "",
                    baseUnit: item.baseUnit,
                    countUnit: item.countUnit,
                    size: showQuantity(item.sizeMilli),
                    unitCost: toDecimalString(money(item.unitCost, item.entity.currency)),
                    par: item.parMilli === null ? "" : showQuantity(item.parMilli),
                    accountId: item.accountId ?? "",
                    vendorId: item.vendorId ?? "",
                  }}
                  accounts={accounts}
                  vendors={vendors}
                />
                <label className="sm:col-span-2">
                  <span className="font-medium">Why the cost changed (optional)</span>
                  <input name="costNote" className={inputClass} placeholder="e.g. Price list from the distributor, December" />
                </label>
                <div className="flex items-center gap-4 sm:col-span-2">
                  <button className={primary}>Save</button>
                </div>
              </form>
              <form action={archiveItemAction} className="mt-4 border-t border-zinc-200 pt-3 text-sm dark:border-zinc-800">
                <input type="hidden" name="id" value={item.id} />
                <input type="hidden" name="archive" value={item.archivedAt ? "no" : "yes"} />
                <button className="underline">{item.archivedAt ? "Restore" : "Archive (keep its history, leave it off new counts)"}</button>
              </form>
            </section>
          ) : null}
          <div className="flex flex-col gap-4">
            <section className={`p-4 text-sm ${card}`}>
              <h2 className="mb-2 font-semibold">Cost history</h2>
              <ul className="flex flex-col gap-1">
                {item.costs.map((c) => (
                  <li key={c.id} className="flex justify-between gap-3">
                    <span className="tabular-nums">{toDateInput(c.effectiveDate)}</span>
                    <span className="text-zinc-500">{c.note ?? ""}</span>
                    <span className="tabular-nums">{fmt(c.unitCost)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className={`p-4 text-sm ${card}`}>
              <h2 className="mb-2 font-semibold">Used in</h2>
              {usedIn.length === 0 ? (
                <p className="text-zinc-500">No recipes yet.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {usedIn.map((r) => <li key={r.id}><Link href={`/inventory/recipes/${r.id}`} className="underline">{r.name}</Link></li>)}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
