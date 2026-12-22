/**
 * Inventory and recipes: the database side. Item costs keep a history (rows only added);
 * finishing a count can record the change in stock value (kind INVENTORY), which only
 * reopening the count undoes.
 */
import type { Prisma } from "@/generated/prisma/client";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { typeOfGroup } from "@/modules/finance/accounts";
import { PostingError, postEntry, reverseEntry } from "@/modules/finance/post-entry";
import {
  countValue,
  inventoryEntryLines,
  makesLoop,
  readQuantity,
  usageBetweenCounts,
  wasteByShop,
  whyNotFinish,
  type CostItem,
  type CostRecipe,
  type ItemValues,
} from "./inventory";

type Tx = Prisma.TransactionClient;
export const INVENTORY_CODE = "1300";
const dayText = (d: Date) => d.toISOString().slice(0, 10);

/** The accounts an item's purchases can go to: cost of sales and expenses. */
export async function costAccounts(entityId: string) {
  return db.ledgerAccount.findMany({
    where: { entityId, archivedAt: null, group: { in: ["COST_OF_SALES", "OPERATING_EXPENSE"] } },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true },
  });
}

async function checkVendor(tx: Tx, organizationId: string, vendorId: string | null) {
  if (!vendorId) return null;
  const v = await tx.contact.findFirst({ where: { id: vendorId, organizationId, isVendor: true }, select: { id: true } });
  if (!v) throw new PostingError("Vendor not found.");
  return v.id;
}

async function checkAccount(tx: Tx, entityId: string, accountId: string | null) {
  if (!accountId) return null;
  const a = await tx.ledgerAccount.findFirst({
    where: { id: accountId, entityId, archivedAt: null, group: { in: ["COST_OF_SALES", "OPERATING_EXPENSE"] } },
    select: { id: true },
  });
  if (!a) throw new PostingError("Choose a cost account (cost of sales or expense).");
  return a.id;
}

// ─── Items ──────────────────────────────────────────────────────────────────

export async function createItem(organizationId: string, actorId: string, entityId: string, values: ItemValues, accountId: string | null, vendorId: string | null = null) {
  return db.$transaction(async (tx) => {
    const entity = await tx.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true } });
    if (!entity) throw new PostingError("Company not found.");
    const account = await checkAccount(tx, entity.id, accountId);
    if (await tx.inventoryItem.count({ where: { entityId: entity.id, name: values.name } })) throw new PostingError(`There is already an item called ${values.name}.`);
    const vendor = await checkVendor(tx, organizationId, vendorId);
    const item = await tx.inventoryItem.create({ data: { entityId: entity.id, ...values, accountId: account, vendorId: vendor } });
    await tx.inventoryItemCost.create({ data: { itemId: item.id, unitCost: values.unitCost, effectiveDate: new Date(dayText(new Date())), note: "First cost", createdById: actorId } });
    await recordAudit(tx, { organizationId, actorId, action: "create", objectType: "InventoryItem", objectId: item.id, after: auditJson(values) });
    return item;
  });
}

/** Saves an item; a changed cost is added to its history (dated today, with the note). */
export async function updateItem(organizationId: string, actorId: string, itemId: string, values: ItemValues, accountId: string | null, note: string, vendorId: string | null = null) {
  return db.$transaction(async (tx) => {
    const item = await tx.inventoryItem.findFirst({ where: { id: itemId, entity: { organizationId } } });
    if (!item) throw new PostingError("Item not found.");
    const account = await checkAccount(tx, item.entityId, accountId);
    if (values.name !== item.name && (await tx.inventoryItem.count({ where: { entityId: item.entityId, name: values.name } }))) {
      throw new PostingError(`There is already an item called ${values.name}.`);
    }
    const vendor = await checkVendor(tx, organizationId, vendorId);
    await tx.inventoryItem.update({ where: { id: item.id }, data: { ...values, accountId: account, vendorId: vendor } });
    if (values.unitCost !== item.unitCost) {
      await tx.inventoryItemCost.create({
        data: { itemId: item.id, unitCost: values.unitCost, effectiveDate: new Date(dayText(new Date())), note: note.trim().slice(0, 200) || null, createdById: actorId },
      });
    }
    await recordAudit(tx, {
      organizationId,
      actorId,
      action: "update",
      objectType: "InventoryItem",
      objectId: item.id,
      before: auditJson({ name: item.name, unitCost: item.unitCost, sizeMilli: item.sizeMilli, countUnit: item.countUnit, baseUnit: item.baseUnit }),
      after: auditJson(values),
    });
  });
}

export async function setItemArchived(organizationId: string, actorId: string, itemId: string, archive: boolean) {
  const item = await db.inventoryItem.findFirst({ where: { id: itemId, entity: { organizationId } }, select: { id: true } });
  if (!item) throw new PostingError("Item not found.");
  await db.$transaction(async (tx) => {
    await tx.inventoryItem.update({ where: { id: item.id }, data: { archivedAt: archive ? new Date() : null } });
    await recordAudit(tx, { organizationId, actorId, action: archive ? "archive" : "restore", objectType: "InventoryItem", objectId: item.id });
  });
}

// ─── Counts ─────────────────────────────────────────────────────────────────

export async function startCount(organizationId: string, actorId: string, entityId: string, locationId: string, date: Date) {
  const location = await db.location.findFirst({ where: { id: locationId, entityId, entity: { organizationId }, archivedAt: null }, select: { id: true, name: true } });
  if (!location) throw new PostingError("Choose a shop.");
  const existing = await db.inventoryCount.findUnique({ where: { locationId_date: { locationId: location.id, date } }, select: { id: true } });
  if (existing) return existing;
  return db.$transaction(async (tx) => {
    const count = await tx.inventoryCount.create({ data: { entityId, locationId: location.id, date, createdById: actorId } });
    await recordAudit(tx, { organizationId, actorId, action: "create", objectType: "InventoryCount", objectId: count.id, after: { shop: location.name, date: dayText(date) } });
    return count;
  });
}

async function draftCount(tx: Tx, organizationId: string, countId: string) {
  const count = await tx.inventoryCount.findFirst({ where: { id: countId, entity: { organizationId } } });
  if (!count) throw new PostingError("Count not found.");
  await tx.$queryRaw`SELECT id FROM inventory_counts WHERE id = ${count.id}::uuid FOR UPDATE`;
  const fresh = await tx.inventoryCount.findUniqueOrThrow({ where: { id: count.id } });
  if (fresh.status !== "DRAFT") throw new PostingError("This count is finished. Reopen it to change it.");
  return fresh;
}

/**
 * Saves the typed quantities ("qty_<itemId>"): empty boxes are left out, zero is kept.
 * Each line takes the item's cost today.
 */
export async function saveCountLines(organizationId: string, countId: string, quantities: ReadonlyMap<string, string>) {
  await db.$transaction(async (tx) => {
    const count = await draftCount(tx, organizationId, countId);
    const items = await tx.inventoryItem.findMany({ where: { entityId: count.entityId }, select: { id: true, name: true, unitCost: true } });
    const byId = new Map(items.map((i) => [i.id, i]));
    const lines: { itemId: string; quantityMilli: bigint; unitCost: bigint }[] = [];
    for (const [itemId, text] of quantities) {
      const item = byId.get(itemId);
      if (!item || text.trim() === "") continue;
      const q = readQuantity(text);
      if (q === null) throw new PostingError(`${item.name}: "${text}" isn't a quantity.`);
      lines.push({ itemId, quantityMilli: q, unitCost: item.unitCost });
    }
    await tx.inventoryCountLine.deleteMany({ where: { countId: count.id } });
    if (lines.length) await tx.inventoryCountLine.createMany({ data: lines.map((l) => ({ countId: count.id, ...l })) });
  });
}

/** The books' inventory balance for one shop through a date. */
async function booksInventory(tx: Tx, accountId: string, locationId: string, date: Date): Promise<bigint> {
  const sum = await tx.journalLine.aggregate({
    where: { accountId, locationId, entry: { date: { lte: date } } },
    _sum: { debit: true, credit: true },
  });
  return (sum._sum.debit ?? 0n) - (sum._sum.credit ?? 0n);
}

/** The inventory asset account, added (audited) if the company doesn't have one. */
async function inventoryAccount(tx: Tx, organizationId: string, entityId: string, actorId: string) {
  const found = await tx.ledgerAccount.findFirst({ where: { entityId, code: INVENTORY_CODE }, select: { id: true, archivedAt: true } });
  if (found) {
    if (found.archivedAt) throw new PostingError(`Account ${INVENTORY_CODE} (inventory) is archived. Restore it on Chart of accounts first.`);
    return found.id;
  }
  const created = await tx.ledgerAccount.create({
    data: { entityId, code: INVENTORY_CODE, name: "Inventory", group: "CURRENT_ASSET", type: typeOfGroup("CURRENT_ASSET"), description: "Stock on hand, from inventory counts." },
  });
  await recordAudit(tx, { organizationId, actorId, action: "create", objectType: "LedgerAccount", objectId: created.id, after: { code: INVENTORY_CODE, name: "Inventory", reason: "needed by inventory counts" } });
  return created.id;
}

/**
 * Finishes a count. With `costAccountId`, also records the change in stock value against
 * that cost account, dated the count's day. Only the newest count of a shop can be finished.
 */
export async function finishCount(organizationId: string, actorId: string, countId: string, costAccountId: string | null) {
  return db.$transaction(async (tx) => {
    const count = await draftCount(tx, organizationId, countId);
    const lines = await tx.inventoryCountLine.findMany({ where: { countId: count.id } });
    const why = whyNotFinish({ status: count.status, lines: lines.length });
    if (why) throw new PostingError(why);
    const later = await tx.inventoryCount.findFirst({ where: { locationId: count.locationId, status: "FINISHED", date: { gt: count.date } }, select: { date: true } });
    if (later) throw new PostingError(`This shop has a finished count on ${dayText(later.date)}. Counts are finished in date order.`);
    const value = countValue(lines);
    let entryId: string | null = null;
    if (costAccountId) {
      const cost = await checkAccount(tx, count.entityId, costAccountId);
      const inv = await inventoryAccount(tx, organizationId, count.entityId, actorId);
      const shop = await tx.location.findUniqueOrThrow({ where: { id: count.locationId }, select: { name: true } });
      const memo = `Inventory count · ${shop.name} · ${dayText(count.date)}`;
      const entryLines = inventoryEntryLines(value, await booksInventory(tx, inv, count.locationId, count.date), inv, cost!, count.locationId, memo);
      if (entryLines.length) {
        const entry = await postEntry(tx, {
          organizationId,
          entityId: count.entityId,
          date: count.date,
          memo,
          kind: "INVENTORY",
          source: "MANUAL",
          lines: entryLines,
          actorId,
          externalRef: `inventory:${count.id}`,
        });
        entryId = entry.id;
      }
    }
    await tx.inventoryCount.update({ where: { id: count.id }, data: { status: "FINISHED", value, finishedAt: new Date(), finishedById: actorId, entryId } });
    await recordAudit(tx, { organizationId, actorId, action: "close", objectType: "InventoryCount", objectId: count.id, after: { value: value.toString(), entry: entryId } });
    return { value, entryId };
  });
}

/** Reopens the newest finished count of a shop, reversing its entry (admins). */
export async function reopenCount(organizationId: string, actorId: string, countId: string, today: Date) {
  await db.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({ where: { id: countId, entity: { organizationId } } });
    if (!count) throw new PostingError("Count not found.");
    if (count.status !== "FINISHED") throw new PostingError("This count isn't finished.");
    const later = await tx.inventoryCount.findFirst({ where: { locationId: count.locationId, status: "FINISHED", date: { gt: count.date } }, select: { id: true } });
    if (later) throw new PostingError("Reopen the shop's newer count first.");
    const changed = await tx.inventoryCount.updateMany({ where: { id: count.id, status: "FINISHED" }, data: { status: "DRAFT", value: null, finishedAt: null, finishedById: null, entryId: null } });
    if (changed.count !== 1) throw new PostingError("Someone else changed this count. Reload the page.");
    let reversal: string | null = null;
    if (count.entryId) {
      const r = await reverseEntry(tx, { organizationId, entryId: count.entryId, date: today, actorId, allowDocument: true });
      reversal = r.id;
    }
    await recordAudit(tx, { organizationId, actorId, action: "reopen", objectType: "InventoryCount", objectId: count.id, after: { reversed: count.entryId, reversal } });
  });
}

export async function deleteDraftCount(organizationId: string, actorId: string, countId: string) {
  await db.$transaction(async (tx) => {
    const count = await draftCount(tx, organizationId, countId);
    await tx.inventoryCount.delete({ where: { id: count.id } });
    await recordAudit(tx, { organizationId, actorId, action: "delete", objectType: "InventoryCount", objectId: count.id, before: { date: dayText(count.date) } });
  });
}

/**
 * Usage between the shop's previous finished count and this one: purchases are what was
 * charged to the items' cost accounts at that shop in between (inventory entries left out),
 * sales the shop's net sales.
 */
export async function usageSincePrevious(count: { id: string; entityId: string; locationId: string; date: Date; value: bigint | null }) {
  if (count.value === null) return null;
  const prev = await db.inventoryCount.findFirst({
    where: { locationId: count.locationId, status: "FINISHED", date: { lt: count.date } },
    orderBy: { date: "desc" },
    select: { id: true, date: true, value: true },
  });
  if (!prev || prev.value === null) return null;
  const items = await db.inventoryItem.findMany({ where: { entityId: count.entityId, accountId: { not: null } }, select: { accountId: true } });
  const accountIds = [...new Set(items.map((i) => i.accountId!))];
  const after = new Date(prev.date.getTime() + 86_400_000);
  const window = { date: { gte: after, lte: count.date }, kind: { notIn: ["INVENTORY", "YEAR_END_CLOSE"] as ("INVENTORY" | "YEAR_END_CLOSE")[] } };
  const [bought, sold, wasted] = await Promise.all([
    accountIds.length
      ? db.journalLine.aggregate({ where: { accountId: { in: accountIds }, locationId: count.locationId, entry: window }, _sum: { debit: true, credit: true } })
      : null,
    db.journalLine.aggregate({
      where: { locationId: count.locationId, account: { group: { in: ["REVENUE", "CONTRA_REVENUE"] } }, entry: window },
      _sum: { debit: true, credit: true },
    }),
    db.inventoryMovement.findMany({
      where: { locationId: count.locationId, kind: "WASTE", undoneAt: null, date: { gte: after, lte: count.date } },
      select: { kind: true, locationId: true, quantityMilli: true, unitCost: true, undoneAt: true },
    }),
  ]);
  const waste = wasteByShop(wasted).get(count.locationId) ?? 0n;
  const purchases = (bought?._sum.debit ?? 0n) - (bought?._sum.credit ?? 0n);
  const sales = (sold._sum.credit ?? 0n) - (sold._sum.debit ?? 0n);
  return { previous: prev, purchases, sales, waste, accounts: accountIds, ...usageBetweenCounts({ start: prev.value, purchases, end: count.value, sales }) };
}

// ─── Recipes ────────────────────────────────────────────────────────────────

/** Every item and recipe of a company, ready for recipeCost. */
export async function costBook(entityId: string) {
  const [items, recipes] = await Promise.all([
    db.inventoryItem.findMany({ where: { entityId }, orderBy: { name: "asc" } }),
    db.recipe.findMany({ where: { entityId }, orderBy: { name: "asc" }, include: { lines: { orderBy: { position: "asc" } } } }),
  ]);
  const itemMap = new Map<string, CostItem>(items.map((i) => [i.id, { id: i.id, name: i.name, unitCost: i.unitCost, sizeMilli: i.sizeMilli, baseUnit: i.baseUnit }]));
  const recipeMap = new Map<string, CostRecipe>(
    recipes.map((r) => [r.id, { id: r.id, name: r.name, portionsMilli: r.portionsMilli, menuPrice: r.menuPrice, lines: r.lines.map((l) => ({ itemId: l.itemId, subRecipeId: l.subRecipeId, quantityMilli: l.quantityMilli })) }]),
  );
  return { items, recipes, itemMap, recipeMap };
}

export type RecipeValues = { name: string; category: string | null; menuPrice: bigint | null; portionsMilli: number; portionUnit: string };
export type RecipeLineInput = { kind: "item" | "recipe"; id: string; quantityMilli: bigint };

/** Creates a recipe (no id) or replaces one's details and lines. Refuses loops. */
export async function saveRecipe(organizationId: string, actorId: string, entityId: string, recipeId: string | null, values: RecipeValues, lines: RecipeLineInput[]) {
  if (lines.length > 60) throw new PostingError("Up to 60 lines.");
  return db.$transaction(async (tx) => {
    const entity = await tx.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true } });
    if (!entity) throw new PostingError("Company not found.");
    const existing = recipeId ? await tx.recipe.findFirst({ where: { id: recipeId, entityId: entity.id } }) : null;
    if (recipeId && !existing) throw new PostingError("Recipe not found.");
    const clash = await tx.recipe.findFirst({ where: { entityId: entity.id, name: values.name, ...(existing ? { id: { not: existing.id } } : {}) }, select: { id: true } });
    if (clash) throw new PostingError(`There is already a recipe called ${values.name}.`);
    const itemIds = lines.filter((l) => l.kind === "item").map((l) => l.id);
    const subIds = lines.filter((l) => l.kind === "recipe").map((l) => l.id);
    const [items, subs] = await Promise.all([
      tx.inventoryItem.count({ where: { id: { in: [...new Set(itemIds)] }, entityId: entity.id } }),
      tx.recipe.count({ where: { id: { in: [...new Set(subIds)] }, entityId: entity.id } }),
    ]);
    if (items !== new Set(itemIds).size || subs !== new Set(subIds).size) throw new PostingError("An ingredient wasn't found. Reload the page.");
    const recipe = existing
      ? await tx.recipe.update({ where: { id: existing.id }, data: values })
      : await tx.recipe.create({ data: { entityId: entity.id, ...values } });
    if (subIds.length) {
      const all = await tx.recipe.findMany({ where: { entityId: entity.id }, include: { lines: true } });
      const map = new Map<string, CostRecipe>(all.map((r) => [r.id, { id: r.id, name: r.name, portionsMilli: r.portionsMilli, menuPrice: r.menuPrice, lines: r.lines.map((l) => ({ itemId: l.itemId, subRecipeId: l.subRecipeId, quantityMilli: l.quantityMilli })) }]));
      for (const id of subIds) if (id === recipe.id || makesLoop(recipe.id, id, map)) throw new PostingError("A recipe can't be used inside itself (directly or through another recipe).");
    }
    await tx.recipeLine.deleteMany({ where: { recipeId: recipe.id } });
    if (lines.length) {
      await tx.recipeLine.createMany({
        data: lines.map((l, position) => ({ recipeId: recipe.id, position, itemId: l.kind === "item" ? l.id : null, subRecipeId: l.kind === "recipe" ? l.id : null, quantityMilli: l.quantityMilli })),
      });
    }
    await recordAudit(tx, {
      organizationId,
      actorId,
      action: existing ? "update" : "create",
      objectType: "Recipe",
      objectId: recipe.id,
      after: auditJson({ ...values, lines: lines.length }),
    });
    return recipe;
  });
}

export async function deleteRecipe(organizationId: string, actorId: string, recipeId: string) {
  await db.$transaction(async (tx) => {
    const recipe = await tx.recipe.findFirst({ where: { id: recipeId, entity: { organizationId } }, include: { usedIn: { select: { recipe: { select: { name: true } } } } } });
    if (!recipe) throw new PostingError("Recipe not found.");
    if (recipe.usedIn.length) throw new PostingError(`It's used in ${[...new Set(recipe.usedIn.map((u) => u.recipe.name))].join(", ")}. Take it out of those first.`);
    await tx.recipe.delete({ where: { id: recipe.id } });
    await recordAudit(tx, { organizationId, actorId, action: "delete", objectType: "Recipe", objectId: recipe.id, before: { name: recipe.name } });
  });
}

export async function setTargetFoodCost(organizationId: string, actorId: string, entityId: string, bp: number | null) {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true, targetFoodCostBp: true } });
  if (!entity) throw new PostingError("Company not found.");
  await db.$transaction(async (tx) => {
    await tx.entity.update({ where: { id: entity.id }, data: { targetFoodCostBp: bp } });
    await recordAudit(tx, { organizationId, actorId, action: "update", objectType: "Entity", objectId: entity.id, before: { targetFoodCostBp: entity.targetFoodCostBp }, after: { targetFoodCostBp: bp } });
  });
}
