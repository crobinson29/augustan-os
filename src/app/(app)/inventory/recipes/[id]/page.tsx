import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatBps } from "@/modules/finance/calculators";
import { baseUnitCostHc, formatHc, priceForTarget, recipeCost, showQuantity } from "@/modules/inventory/inventory";
import { costBook } from "@/modules/inventory/inventory-data";
import { deleteRecipeAction, saveRecipeAction } from "../../actions";
import { card, Notices, one, primary } from "../../shared";
import { RecipeLines, type Ingredient } from "./recipe-editor";

export default function Page({ params, searchParams }: PageProps<"/inventory/recipes/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <RecipePage params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function RecipePage({ params, searchParams }: { params: PageProps<"/inventory/recipes/[id]">["params"]; searchParams: PageProps<"/inventory/recipes/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const isNew = id === "new";
  const recipe = isNew ? null : await db.recipe.findFirst({ where: { id, entity: { organizationId: organization.id } }, include: { lines: { orderBy: { position: "asc" } } } });
  if (!isNew && !recipe) notFound();
  const entity = await db.entity.findFirst({
    where: { organizationId: organization.id, archivedAt: null, ...(recipe ? { id: recipe.entityId } : one(query.entity) ? { id: one(query.entity) } : {}) },
    orderBy: { name: "asc" },
    select: { id: true, currency: true, targetFoodCostBp: true },
  });
  if (!entity) notFound();
  const book = await costBook(entity.id);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const canEdit = hasRole(role, "MEMBER");
  const cost = recipe ? recipeCost(recipe.id, book.recipeMap, book.itemMap) : null;
  const choices: Ingredient[] = [
    ...book.items
      .filter((i) => !i.archivedAt || recipe?.lines.some((l) => l.itemId === i.id))
      .map((i) => ({ ref: `item:${i.id}`, label: i.name, unit: i.baseUnit, hcPerUnit: String(baseUnitCostHc(i.unitCost, i.sizeMilli)) })),
    ...book.recipes
      .filter((r) => r.id !== recipe?.id)
      .map((r) => ({ ref: `recipe:${r.id}`, label: `${r.name} (recipe)`, unit: r.portionUnit, hcPerUnit: "" })),
  ];
  const lineName = (l: { itemId: string | null; subRecipeId: string | null }) =>
    l.itemId ? book.items.find((i) => i.id === l.itemId) : book.recipes.find((r) => r.id === l.subRecipeId);
  const target = entity.targetFoodCostBp;

  return (
    <>
      <PageHeader title={recipe ? recipe.name : "New recipe"} description={cost ? `${formatHc(cost.portionHc)} a ${recipe!.portionUnit}${cost.foodCostBp !== null ? ` · food cost ${formatBps(cost.foodCostBp)}` : ""}` : "Name it, then add what goes in."} />
      <div className="mt-6 flex flex-col gap-4">
        <Link href={`/inventory/recipes?entity=${entity.id}`} className="text-sm underline">‹ Recipes</Link>
        <Notices error={one(query.error)} done={one(query.done)} />
        {cost?.problems.map((p) => <p key={p} className="text-sm text-bad">{p}</p>)}

        {recipe && cost ? (
          <section className={`overflow-x-auto ${card}`}>
            <table className="w-full text-sm">
              <thead className="text-xs text-zinc-500">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Ingredient</th>
                  <th className="py-2 pr-4 text-right font-medium">Amount</th>
                  <th className="py-2 pr-4 text-right font-medium">Cost</th>
                  <th className="py-2 pr-4 text-right font-medium">Share</th>
                </tr>
              </thead>
              <tbody>
                {recipe.lines.map((l, i) => {
                  const what = lineName(l);
                  const unit = l.itemId ? book.items.find((x) => x.id === l.itemId)?.baseUnit : book.recipes.find((x) => x.id === l.subRecipeId)?.portionUnit;
                  return (
                    <tr key={l.id} className="border-t border-zinc-100 dark:border-zinc-900">
                      <td className="px-4 py-2">
                        {what ? <Link href={l.itemId ? `/inventory/items/${l.itemId}` : `/inventory/recipes/${l.subRecipeId}`} className="underline">{what.name}</Link> : "–"}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">{showQuantity(l.quantityMilli)} {unit}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatHc(cost.lineHc[i] ?? 0n)}</td>
                      <td className="py-2 pr-4 text-right tabular-nums text-zinc-500">{cost.totalHc > 0n ? formatBps(Number(((cost.lineHc[i] ?? 0n) * 10_000n) / cost.totalHc)) : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-zinc-200 font-medium dark:border-zinc-800">
                  <td className="px-4 py-2">Whole recipe ({showQuantity(recipe.portionsMilli)} {recipe.portionUnit}{recipe.portionsMilli === 1000 ? "" : "s"})</td>
                  <td />
                  <td className="py-2 pr-4 text-right tabular-nums">{formatHc(cost.totalHc)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
            {recipe.menuPrice !== null ? (
              <p className="px-4 pb-3 pt-1 text-sm text-zinc-600 dark:text-zinc-400">
                Menu price {fmt(recipe.menuPrice)}: food cost {cost.foodCostBp === null ? "–" : formatBps(cost.foodCostBp)}
                {target ? ` (target ${formatBps(target)}; the price that would hit it is ${fmt(priceForTarget(cost.portionHc, target) ?? 0n)})` : ""}.
              </p>
            ) : null}
          </section>
        ) : null}

        {canEdit ? (
          <section className={`p-4 ${card}`}>
            <form action={saveRecipeAction} className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <input type="hidden" name="id" value={recipe?.id ?? ""} />
              <input type="hidden" name="entityId" value={entity.id} />
              <label className="sm:col-span-2">
                <span className="font-medium">Name</span>
                <input name="name" required defaultValue={recipe?.name ?? ""} className={inputClass} placeholder="e.g. Single scoop cone" />
              </label>
              <label>
                <span className="font-medium">Category (optional)</span>
                <input name="category" defaultValue={recipe?.category ?? ""} className={inputClass} placeholder="e.g. Cones" />
              </label>
              <label>
                <span className="font-medium">Menu price (blank for prep)</span>
                <input name="menuPrice" inputMode="decimal" defaultValue={recipe?.menuPrice != null ? toDecimalString(money(recipe.menuPrice, entity.currency)) : ""} className={inputClass} placeholder="4.50" />
              </label>
              <label>
                <span className="font-medium">Makes</span>
                <input name="portions" inputMode="decimal" defaultValue={recipe ? showQuantity(recipe.portionsMilli) : "1"} className={inputClass} />
              </label>
              <label>
                <span className="font-medium">Called a</span>
                <input name="portionUnit" defaultValue={recipe?.portionUnit ?? "portion"} className={inputClass} placeholder="portion, scoop, batch" />
              </label>
              <RecipeLines
                choices={choices}
                initial={(recipe?.lines ?? []).map((l) => ({ ref: l.itemId ? `item:${l.itemId}` : `recipe:${l.subRecipeId}`, quantity: showQuantity(l.quantityMilli) }))}
              />
              <p className="text-xs text-zinc-500 sm:col-span-2 lg:col-span-4">Amounts are in each item&apos;s recipe unit (oz, each…), or in portions of another recipe.</p>
              <div className="sm:col-span-2 lg:col-span-4"><button className={primary}>Save recipe</button></div>
            </form>
            {recipe ? (
              <form action={deleteRecipeAction} className="mt-4 border-t border-zinc-200 pt-3 text-sm dark:border-zinc-800">
                <input type="hidden" name="id" value={recipe.id} />
                <button className="text-bad underline">Delete this recipe</button>
              </form>
            ) : null}
          </section>
        ) : null}
      </div>
    </>
  );
}
