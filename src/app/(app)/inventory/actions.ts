"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { PostingError } from "@/modules/finance/post-entry";
import { readCost, readItem, readMovement, readQuantity, readTargetPercent, type ItemText } from "@/modules/inventory/inventory";
import { recordMovement, undoMovement } from "@/modules/inventory/movement-data";
import { hasRole } from "@/lib/roles";
import {
  createItem,
  deleteDraftCount,
  deleteRecipe,
  finishCount,
  reopenCount,
  saveCountLines,
  saveRecipe,
  setItemArchived,
  setTargetFoodCost,
  startCount,
  updateItem,
  type RecipeLineInput,
} from "@/modules/inventory/inventory-data";

const text = (form: FormData, k: string) => String(form.get(k) ?? "");
const go = (path: string, key: "error" | "done", message: string): never => {
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query);
  params.set(key, message);
  redirect(`${base}?${params}`);
};
const today = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
};

/** Runs the work; a PostingError goes back to `back` as a message, success to `done()`. */
async function attempt(back: string, work: () => Promise<{ path: string; message: string }>) {
  let result: { path: string; message: string };
  try {
    result = await work();
  } catch (e) {
    if (e instanceof PostingError) go(back, "error", e.message);
    throw e;
  }
  go(result.path, "done", result.message);
}

function itemText(form: FormData): ItemText {
  return { name: text(form, "name"), category: text(form, "category"), baseUnit: text(form, "baseUnit"), countUnit: text(form, "countUnit"), size: text(form, "size"), unitCost: text(form, "unitCost"), par: text(form, "par") };
}

export async function createItemAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entityId");
  await attempt(`/inventory?entity=${entity}`, async () => {
    const r = readItem(itemText(form));
    if ("error" in r) throw new PostingError(r.error);
    await createItem(ctx.organization.id, ctx.user.id, entity, r.values, text(form, "accountId") || null, text(form, "vendorId") || null);
    return { path: `/inventory?entity=${entity}`, message: `Added ${r.values.name}.` };
  });
}

export async function updateItemAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  await attempt(`/inventory/items/${id}`, async () => {
    const r = readItem(itemText(form));
    if ("error" in r) throw new PostingError(r.error);
    await updateItem(ctx.organization.id, ctx.user.id, id, r.values, text(form, "accountId") || null, text(form, "costNote"), text(form, "vendorId") || null);
    return { path: `/inventory/items/${id}`, message: "Saved." };
  });
}

export async function archiveItemAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  const archive = text(form, "archive") === "yes";
  await attempt(`/inventory/items/${id}`, async () => {
    await setItemArchived(ctx.organization.id, ctx.user.id, id, archive);
    return { path: `/inventory/items/${id}`, message: archive ? "Archived: it's left off new counts and lists." : "Restored." };
  });
}

export async function startCountAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entityId");
  await attempt(`/inventory/counts?entity=${entity}`, async () => {
    const date = parseEntryDate(text(form, "date"));
    if (!date) throw new PostingError("Enter the count's date.");
    const count = await startCount(ctx.organization.id, ctx.user.id, entity, text(form, "locationId"), date);
    return { path: `/inventory/counts/${count.id}`, message: "Enter what's on the shelves, then save." };
  });
}

export async function saveCountAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  await attempt(`/inventory/counts/${id}`, async () => {
    const quantities = new Map<string, string>();
    for (const [k, v] of form.entries()) if (k.startsWith("qty_")) quantities.set(k.slice(4), String(v));
    await saveCountLines(ctx.organization.id, id, quantities);
    if (text(form, "intent") === "finish") {
      const r = await finishCount(ctx.organization.id, ctx.user.id, id, form.get("record") === "on" ? text(form, "costAccountId") || null : null);
      return { path: `/inventory/counts/${id}`, message: r.entryId ? "Finished, and the change in stock value is in the books." : "Finished." };
    }
    return { path: `/inventory/counts/${id}`, message: "Saved." };
  });
}

export async function reopenCountAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  const id = text(form, "id");
  await attempt(`/inventory/counts/${id}`, async () => {
    await reopenCount(ctx.organization.id, ctx.user.id, id, today());
    return { path: `/inventory/counts/${id}`, message: "Reopened. Its entry was reversed." };
  });
}

export async function deleteCountAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  await attempt(`/inventory/counts/${id}`, async () => {
    await deleteDraftCount(ctx.organization.id, ctx.user.id, id);
    return { path: "/inventory/counts", message: "Draft count deleted." };
  });
}

export async function saveRecipeAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  const entity = text(form, "entityId");
  await attempt(id ? `/inventory/recipes/${id}` : `/inventory/recipes/new?entity=${entity}`, async () => {
    const name = text(form, "name").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) throw new PostingError("Enter the recipe's name (2 to 120 characters).");
    const priceText = text(form, "menuPrice").trim();
    const menuPrice = priceText ? readCost(priceText) : null;
    if (priceText && menuPrice === null) throw new PostingError("Menu price: an amount such as 4.50.");
    const portions = readQuantity(text(form, "portions") || "1");
    if (portions === null || portions <= 0n || portions > 1_000_000_000n) throw new PostingError("Portions: how many the recipe makes, e.g. 1 or 16.");
    const portionUnit = text(form, "portionUnit").trim().toLowerCase() || "portion";
    if (portionUnit.length > 20) throw new PostingError("Portion name: a short word such as scoop or portion.");
    const category = text(form, "category").trim().replace(/\s+/g, " ").slice(0, 60) || null;
    const ingredients = form.getAll("ingredient").map(String);
    const quantities = form.getAll("quantity").map(String);
    const lines: RecipeLineInput[] = [];
    ingredients.forEach((ref, i) => {
      if (!ref) return;
      const [kind, refId] = ref.split(":");
      const q = readQuantity(quantities[i] ?? "");
      if ((kind !== "item" && kind !== "recipe") || !refId) throw new PostingError("An ingredient wasn't found. Reload the page.");
      if (q === null || q <= 0n) throw new PostingError(`Line ${i + 1}: enter how much is used.`);
      lines.push({ kind, id: refId, quantityMilli: q });
    });
    const recipe = await saveRecipe(ctx.organization.id, ctx.user.id, entity, id || null, { name, category, menuPrice, portionsMilli: Number(portions), portionUnit }, lines);
    return { path: `/inventory/recipes/${recipe.id}`, message: "Saved." };
  });
}

export async function deleteRecipeAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = text(form, "id");
  await attempt(`/inventory/recipes/${id}`, async () => {
    await deleteRecipe(ctx.organization.id, ctx.user.id, id);
    return { path: "/inventory/recipes", message: "Recipe deleted." };
  });
}

export async function targetAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entityId");
  await attempt(`/inventory/recipes?entity=${entity}`, async () => {
    const t = text(form, "target").trim();
    let bp: number | null = null;
    if (t) {
      const r = readTargetPercent(t);
      if (typeof r !== "number") throw new PostingError(r.error);
      bp = r;
    }
    await setTargetFoodCost(ctx.organization.id, ctx.user.id, entity, bp);
    return { path: `/inventory/recipes?entity=${entity}`, message: bp ? "Target saved." : "Target removed." };
  });
}

/** Logs waste at a shop, or moves stock between shops (members). */
export async function movementAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entityId");
  const back = `/inventory/movements?entity=${entity}`;
  await attempt(back, async () => {
    const date = parseEntryDate(text(form, "date"));
    if (!date) throw new PostingError("Enter the date.");
    if (date > today()) throw new PostingError("The date can't be in the future.");
    const r = readMovement({ kind: text(form, "kind"), itemId: text(form, "itemId"), from: text(form, "from"), to: text(form, "to"), quantity: text(form, "quantity"), reason: text(form, "reason") });
    if ("error" in r) throw new PostingError(r.error);
    const done = await recordMovement(ctx.organization.id, ctx.user.id, entity, date, r.values);
    return { path: back, message: r.values.kind === "WASTE" ? `Waste of ${done.item} logged.` : `Transfer of ${done.item} recorded${done.entryId ? ", and its cost moved between the shops" : ""}.` };
  });
}

/** Undoes a waste line (members) or a transfer (admins: it reverses an entry). */
export async function undoMovementAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entityId");
  const back = `/inventory/movements?entity=${entity}`;
  await attempt(back, async () => {
    await undoMovement(ctx.organization.id, ctx.user.id, text(form, "id"), today(), hasRole(ctx.role, "ADMIN"));
    return { path: back, message: "Undone." };
  });
}
