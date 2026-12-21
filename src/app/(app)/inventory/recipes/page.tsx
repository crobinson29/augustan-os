import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatBps } from "@/modules/finance/calculators";
import { formatHc, hcToCents, priceForTarget, recipeCost } from "@/modules/inventory/inventory";
import { costBook } from "@/modules/inventory/inventory-data";
import { targetAction } from "../actions";
import { card, EntitySwitch, InventoryTabs, Notices, one, pickEntity, primary } from "../shared";

export default function Page({ searchParams }: PageProps<"/inventory/recipes">) {
  return (
    <>
      <PageHeader title="Inventory & recipes" description="Recipes: what each menu item costs to make, from today's item costs." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Recipes searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Recipes({ searchParams }: { searchParams: PageProps<"/inventory/recipes">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const book = await costBook(entity.id);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const target = entity.targetFoodCostBp;
  const rows = book.recipes
    .filter((r) => !r.archivedAt)
    .map((r) => ({ r, c: recipeCost(r.id, book.recipeMap, book.itemMap) }))
    .sort((a, b) => (b.c.foodCostBp ?? -1) - (a.c.foodCostBp ?? -1));
  const menu = rows.filter((x) => x.r.menuPrice !== null);
  const prep = rows.filter((x) => x.r.menuPrice === null);

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InventoryTabs active="recipes" entity={entity.id} />
        <EntitySwitch entities={entities} current={entity.id} path="/inventory/recipes" />
      </div>
      <Notices error={one(params.error)} done={one(params.done)} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        {hasRole(role, "ADMIN") ? (
          <form action={targetAction} className="flex items-end gap-2 text-sm">
            <input type="hidden" name="entityId" value={entity.id} />
            <label>
              <span className="font-medium">Target food cost (%)</span>
              <input name="target" defaultValue={target ? String(target / 100) : ""} placeholder="e.g. 28" className={`${inputClass} w-28`} />
            </label>
            <button className="rounded-md border border-zinc-300 px-3 py-2 dark:border-zinc-700">Save</button>
          </form>
        ) : <span className="text-sm text-zinc-600">{target ? `Target food cost: ${formatBps(target)}` : null}</span>}
        {hasRole(role, "MEMBER") ? <Link href={`/inventory/recipes/new?entity=${entity.id}`} className={primary}>New recipe</Link> : null}
      </div>

      <section className={`overflow-x-auto ${card}`}>
        <h2 className="px-4 pt-3 font-semibold">Menu items</h2>
        <table className="mt-2 w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Recipe</th>
              <th className="py-2 pr-4 text-right font-medium">Cost a portion</th>
              <th className="py-2 pr-4 text-right font-medium">Menu price</th>
              <th className="py-2 pr-4 text-right font-medium">Food cost</th>
              <th className="py-2 pr-4 text-right font-medium">Profit a portion</th>
              {target ? <th className="py-2 pr-4 text-right font-medium">Price for {formatBps(target)}</th> : null}
            </tr>
          </thead>
          <tbody>
            {menu.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-3 text-zinc-500">No menu items yet. A recipe with a menu price is a menu item.</td></tr>
            ) : (
              menu.map(({ r, c }) => {
                const over = target !== null && c.foodCostBp !== null && c.foodCostBp > target;
                const suggested = target ? priceForTarget(c.portionHc, target) : null;
                return (
                  <tr key={r.id} className="border-t border-zinc-100 dark:border-zinc-900">
                    <td className="px-4 py-2">
                      <Link href={`/inventory/recipes/${r.id}`} className="underline">{r.name}</Link>
                      {c.problems.length ? <span className="ml-2 text-xs text-bad">{c.problems[0]}</span> : null}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">{formatHc(c.portionHc)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{fmt(r.menuPrice!)}</td>
                    <td className={`py-2 pr-4 text-right tabular-nums ${over ? "font-medium text-bad" : ""}`}>{c.foodCostBp === null ? "–" : formatBps(c.foodCostBp)}{over ? " ▲" : ""}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{fmt(r.menuPrice! - hcToCents(c.portionHc))}</td>
                    {target ? <td className="py-2 pr-4 text-right tabular-nums text-zinc-600 dark:text-zinc-400">{suggested === null ? "–" : fmt(suggested)}</td> : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>

      <section className={`overflow-x-auto ${card}`}>
        <h2 className="px-4 pt-3 font-semibold">Prep recipes</h2>
        <table className="mt-2 w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Recipe</th>
              <th className="py-2 pr-4 text-right font-medium">Whole batch</th>
              <th className="py-2 pr-4 text-right font-medium">Each</th>
            </tr>
          </thead>
          <tbody>
            {prep.length === 0 ? (
              <tr><td colSpan={3} className="px-4 py-3 text-zinc-500">None. A recipe with no menu price (a sauce, a batch) is used inside others.</td></tr>
            ) : (
              prep.map(({ r, c }) => (
                <tr key={r.id} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-2"><Link href={`/inventory/recipes/${r.id}`} className="underline">{r.name}</Link></td>
                  <td className="py-2 pr-4 text-right tabular-nums">{formatHc(c.totalHc)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{formatHc(c.portionHc)} / {r.portionUnit}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-zinc-500">Costs use each item&apos;s newest cost. Change a cost on the item&apos;s page and every recipe using it updates.</p>
    </div>
  );
}
