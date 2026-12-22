/**
 * Inventory and recipe costing: pure calculations, no database.
 *
 * Money: item costs are cents per count unit (a case at $48.00 = 4800n). Recipe costs work
 * in hundredths of a cent ("hc", 1/10,000 of a dollar), because an ounce of something can
 * cost less than a cent; they are rounded to cents only for totals that reach the books.
 * Quantities are thousandths (1.5 cases = 1500).
 */
import type { LineDraft } from "@/modules/finance/journal";
import { ratioBps } from "@/modules/finance/calculators";

/** Rounds a ÷ b to the nearest whole number (half away from zero). b > 0. */
function divRound(a: bigint, b: bigint): bigint {
  return a >= 0n ? (a + b / 2n) / b : -((-a + b / 2n) / b);
}

/** "12", "1.5", "1,000.25" → thousandths; zero allowed (an empty shelf). Null if not a number. */
export function readQuantity(text: string): bigint | null {
  const m = /^(\d{0,9})(?:\.(\d{1,3}))?$/.exec(text.trim().replace(/,/g, ""));
  if (!m || (m[1] === "" && m[2] === undefined)) return null;
  return BigInt(m[1] || "0") * 1000n + BigInt((m[2] ?? "").padEnd(3, "0"));
}

/** 1500n → "1.5". */
export function showQuantity(milli: bigint | number): string {
  const m = BigInt(milli);
  const sign = m < 0n ? "-" : "";
  const a = m < 0n ? -m : m;
  const frac = String(a % 1000n).padStart(3, "0").replace(/0+$/, "");
  return `${sign}${a / 1000n}${frac ? `.${frac}` : ""}`;
}

/** Value of a counted quantity: quantity × cost per count unit, to the cent. */
export function lineValue(quantityMilli: bigint, unitCost: bigint): bigint {
  return divRound(quantityMilli * unitCost, 1000n);
}

/** Total value of a count. */
export function countValue(lines: readonly { quantityMilli: bigint; unitCost: bigint }[]): bigint {
  return lines.reduce((t, l) => t + lineValue(l.quantityMilli, l.unitCost), 0n);
}

/** Cost of one base unit (e.g. one oz) in hundredths of a cent. */
export function baseUnitCostHc(unitCost: bigint, sizeMilli: number): bigint {
  if (sizeMilli <= 0) return 0n;
  return divRound(unitCost * 100n * 1000n, BigInt(sizeMilli));
}

/** Hundredths of a cent as dollars with 4 decimals: 1250n → "$0.1250". */
export function formatHc(hc: bigint): string {
  const sign = hc < 0n ? "-" : "";
  const a = hc < 0n ? -hc : hc;
  return `${sign}$${(a / 10_000n).toLocaleString("en-US")}.${String(a % 10_000n).padStart(4, "0")}`;
}

/** Hundredths of a cent rounded to cents. */
export function hcToCents(hc: bigint): bigint {
  return divRound(hc, 100n);
}

// ─── Items ──────────────────────────────────────────────────────────────────

export type ItemText = {
  name: string;
  category: string;
  baseUnit: string;
  countUnit: string;
  size: string;
  unitCost: string;
  par: string;
};

export type ItemValues = {
  name: string;
  category: string | null;
  baseUnit: string;
  countUnit: string;
  sizeMilli: number;
  unitCost: bigint;
  parMilli: number | null;
};

/** Reads a cost like "48", "$48.00", "1,250.5" into cents. */
export function readCost(text: string): bigint | null {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/[$,\s]/g, ""));
  if (!m) return null;
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
}

const unitOk = (u: string) => /^[\p{L}\p{N} .#/-]{1,20}$/u.test(u);

/** Checks the item form; returns the values or the first problem in plain words. */
export function readItem(input: ItemText): { values: ItemValues } | { error: string } {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) return { error: "Enter the item's name (2 to 120 characters)." };
  const category = input.category.trim().replace(/\s+/g, " ");
  if (category.length > 60) return { error: "The category is too long (60 characters at most)." };
  const baseUnit = input.baseUnit.trim().toLowerCase();
  const countUnit = input.countUnit.trim().toLowerCase();
  if (!unitOk(baseUnit)) return { error: "Recipe unit: a short word such as oz, lb, each." };
  if (!unitOk(countUnit)) return { error: "Count unit: a short word such as case, tub, bag." };
  const size = readQuantity(input.size || (baseUnit === countUnit ? "1" : ""));
  if (size === null || size <= 0n || size > 1_000_000_000n) return { error: `Size: how many ${baseUnit || "recipe units"} are in one ${countUnit || "count unit"}?` };
  if (baseUnit === countUnit && size !== 1000n) return { error: "When both units are the same, the size is 1." };
  const unitCost = readCost(input.unitCost);
  if (unitCost === null) return { error: `Cost: what one ${countUnit} costs, e.g. 48.00.` };
  let parMilli: number | null = null;
  if (input.par.trim()) {
    const par = readQuantity(input.par);
    if (par === null || par > 1_000_000_000n) return { error: "Par: how many to keep on hand, e.g. 4." };
    parMilli = Number(par);
  }
  return { values: { name, category: category || null, baseUnit, countUnit, sizeMilli: Number(size), unitCost, parMilli } };
}

// ─── Counts ─────────────────────────────────────────────────────────────────

/**
 * The entry for a finished count: the books' inventory balance for the shop moves to the
 * counted value. More stock than the books say lowers costs; less raises them.
 */
export function inventoryEntryLines(
  counted: bigint,
  booksBalance: bigint,
  inventoryAccountId: string,
  costAccountId: string,
  locationId: string,
  memo: string,
): LineDraft[] {
  const change = counted - booksBalance;
  if (change === 0n) return [];
  const amount = change > 0n ? change : -change;
  const up = change > 0n;
  return [
    { accountId: inventoryAccountId, locationId, debit: up ? amount : 0n, credit: up ? 0n : amount, memo },
    { accountId: costAccountId, locationId, debit: up ? 0n : amount, credit: up ? amount : 0n, memo },
  ];
}

/** Why a count can't be finished, or null. */
export function whyNotFinish(count: { status: string; lines: number }): string | null {
  if (count.status !== "DRAFT") return "This count is already finished.";
  if (count.lines === 0) return "Enter at least one quantity first.";
  return null;
}

/**
 * Actual usage between two counts at a shop: what was on hand at the start, plus what was
 * bought, minus what's left. With sales, the actual cost of sales as a share of them.
 */
export function usageBetweenCounts(input: { start: bigint; purchases: bigint; end: bigint; sales: bigint }): { usage: bigint; costBp: number | null } {
  const usage = input.start + input.purchases - input.end;
  return { usage, costBp: ratioBps(usage, input.sales) };
}

/** Items at or below par: what to order, in count units (thousandths). */
export function belowPar(items: readonly { id: string; parMilli: number | null }[], onHand: ReadonlyMap<string, bigint>): { id: string; short: bigint }[] {
  return items
    .filter((i) => i.parMilli !== null)
    .map((i) => ({ id: i.id, short: BigInt(i.parMilli!) - (onHand.get(i.id) ?? 0n) }))
    .filter((x) => x.short > 0n);
}

// ─── Recipes ────────────────────────────────────────────────────────────────

export type CostItem = { id: string; name: string; unitCost: bigint; sizeMilli: number; baseUnit: string };
export type CostRecipe = {
  id: string;
  name: string;
  portionsMilli: number;
  menuPrice: bigint | null;
  lines: { itemId: string | null; subRecipeId: string | null; quantityMilli: bigint }[];
};
export type RecipeCost = {
  /** Whole recipe, in hundredths of a cent. */
  totalHc: bigint;
  /** One portion, in hundredths of a cent. */
  portionHc: bigint;
  /** Each line's cost (same order as the lines), in hundredths of a cent. */
  lineHc: bigint[];
  /** Food cost of a portion as a share of the menu price, basis points. */
  foodCostBp: number | null;
  problems: string[];
};

/** Line cost of an item used in base units. */
export function itemLineHc(quantityMilli: bigint, item: Pick<CostItem, "unitCost" | "sizeMilli">): bigint {
  if (item.sizeMilli <= 0) return 0n;
  return divRound(quantityMilli * item.unitCost * 100n, BigInt(item.sizeMilli));
}

/**
 * Costs a recipe from today's item costs. Sub-recipes are costed per portion; a recipe that
 * (through others) contains itself is reported, never looped.
 */
export function recipeCost(
  recipeId: string,
  recipes: ReadonlyMap<string, CostRecipe>,
  items: ReadonlyMap<string, CostItem>,
  path: readonly string[] = [],
): RecipeCost {
  const r = recipes.get(recipeId);
  if (!r) return { totalHc: 0n, portionHc: 0n, lineHc: [], foodCostBp: null, problems: ["Recipe not found."] };
  if (path.includes(recipeId)) return { totalHc: 0n, portionHc: 0n, lineHc: [], foodCostBp: null, problems: [`${r.name} is used inside itself.`] };
  const problems: string[] = [];
  const lineHc = r.lines.map((l) => {
    if (l.itemId) {
      const item = items.get(l.itemId);
      if (item) return itemLineHc(l.quantityMilli, item);
      problems.push("An item on this recipe is missing.");
      return 0n;
    }
    if (l.subRecipeId) {
      const sub = recipeCost(l.subRecipeId, recipes, items, [...path, recipeId]);
      problems.push(...sub.problems);
      return divRound(l.quantityMilli * sub.portionHc, 1000n);
    }
    return 0n;
  });
  const totalHc = lineHc.reduce((t, c) => t + c, 0n);
  const portionHc = r.portionsMilli > 0 ? divRound(totalHc * 1000n, BigInt(r.portionsMilli)) : 0n;
  const foodCostBp = r.menuPrice && r.menuPrice > 0n ? ratioBps(portionHc, r.menuPrice * 100n) : null;
  return { totalHc, portionHc, lineHc, foodCostBp, problems: [...new Set(problems)] };
}

/** Would using `subId` inside `recipeId` make a loop? */
export function makesLoop(recipeId: string, subId: string, recipes: ReadonlyMap<string, CostRecipe>): boolean {
  const seen = new Set<string>();
  const stack = [subId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === recipeId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const l of recipes.get(id)?.lines ?? []) if (l.subRecipeId) stack.push(l.subRecipeId);
  }
  return false;
}

/** The menu price that would hit the target food cost (to the cent), or null. */
export function priceForTarget(portionHc: bigint, targetBp: number): bigint | null {
  if (targetBp <= 0) return null;
  return divRound(portionHc * 10_000n, BigInt(targetBp) * 100n);
}

/** "30" or "28.5" (%) → basis points. */
export function readTargetPercent(text: string): number | { error: string } {
  const m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/%$/, ""));
  const bp = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN;
  if (!m || bp <= 0 || bp >= 10_000) return { error: "Target food cost: a percentage such as 28 or 30.5." };
  return bp;
}

// ─── Waste and transfers ────────────────────────────────────────────────────

export type MovementText = { kind: string; itemId: string; from: string; to: string; quantity: string; reason: string };
export type MovementValues = { kind: "WASTE" | "TRANSFER"; itemId: string; from: string; to: string | null; quantityMilli: bigint; reason: string | null };

/** Checks a waste or transfer line typed on Inventory → Waste & transfers. */
export function readMovement(t: MovementText): { values: MovementValues } | { error: string } {
  const kind = t.kind === "TRANSFER" ? "TRANSFER" : t.kind === "WASTE" ? "WASTE" : null;
  if (!kind) return { error: "Choose waste or a transfer." };
  if (!t.itemId) return { error: "Choose the item." };
  if (!t.from) return { error: kind === "WASTE" ? "Choose the shop." : "Choose the shop it left." };
  const to = kind === "TRANSFER" ? t.to : "";
  if (kind === "TRANSFER" && !to) return { error: "Choose the shop it went to." };
  if (kind === "TRANSFER" && to === t.from) return { error: "A transfer goes to a different shop." };
  const q = readQuantity(t.quantity);
  if (q === null || q <= 0n) return { error: "Enter how much, in the item's count unit (e.g. 1.5)." };
  if (q >= 1_000_000_000n) return { error: "That quantity is too large." };
  const reason = t.reason.trim().replace(/\s+/g, " ");
  if (reason.length > 200) return { error: "Keep the reason under 200 characters." };
  return { values: { kind, itemId: t.itemId, from: t.from, to: to || null, quantityMilli: q, reason: reason || null } };
}

/** A transfer's entry: the cost leaves one shop and arrives at the other, on the item's cost account. */
export function transferEntryLines(p: { accountId: string; from: string; to: string; value: bigint; memo: string }): LineDraft[] {
  if (p.value <= 0n) return [];
  return [
    { accountId: p.accountId, locationId: p.to, debit: p.value, credit: 0n, memo: p.memo },
    { accountId: p.accountId, locationId: p.from, debit: 0n, credit: p.value, memo: p.memo },
  ];
}

/** Waste value per shop (undone lines left out). */
export function wasteByShop(rows: readonly { kind: string; locationId: string; quantityMilli: bigint; unitCost: bigint; undoneAt: Date | null }[]): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const r of rows) {
    if (r.kind !== "WASTE" || r.undoneAt) continue;
    out.set(r.locationId, (out.get(r.locationId) ?? 0n) + lineValue(r.quantityMilli, r.unitCost));
  }
  return out;
}

const wordsOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((w) => w.length >= 3);

/**
 * The inventory item a bill line is probably for: the whole item name inside the line's
 * description wins (longest name first), else the item sharing the most words (at least half of
 * the item's words); the bill's vendor's usual items win ties. Null when nothing fits.
 */
export function guessItemForLine(description: string, items: readonly { id: string; name: string; vendorId: string | null }[], vendorId: string | null): string | null {
  const text = ` ${description.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const have = new Set(wordsOf(description));
  let best: { id: string; score: number } | null = null;
  for (const item of items) {
    const name = item.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const words = wordsOf(item.name);
    let score = 0;
    if (name && text.includes(` ${name} `)) score = 1000 + name.length;
    else if (words.length) {
      const shared = words.filter((w) => have.has(w)).length;
      if (shared > 0 && shared * 2 >= words.length) score = shared * 10;
    }
    if (!score) continue;
    if (vendorId && item.vendorId === vendorId) score += 5;
    if (!best || score > best.score) best = { id: item.id, score };
  }
  return best?.id ?? null;
}

export type BillCostRow = { itemId: string; quantityMilli: number; amount: bigint };
export type BillCostChange = { itemId: string; from: bigint; to: bigint; quantityMilli: number };

/**
 * New costs per count unit from bill lines matched to items: the line's amount over its quantity
 * (lines for the same item averaged by quantity), rounded half up to the cent. Quantities are in
 * the item's count unit. Lines with no quantity are left out; items whose cost is unchanged too.
 */
export function billCostChanges(rows: readonly BillCostRow[], currentCost: ReadonlyMap<string, bigint>): BillCostChange[] {
  const totals = new Map<string, { qty: number; amount: bigint }>();
  for (const r of rows) {
    if (r.quantityMilli <= 0 || r.amount < 0n) continue;
    const t = totals.get(r.itemId) ?? { qty: 0, amount: 0n };
    totals.set(r.itemId, { qty: t.qty + r.quantityMilli, amount: t.amount + r.amount });
  }
  const out: BillCostChange[] = [];
  for (const [itemId, t] of totals) {
    const from = currentCost.get(itemId);
    if (from === undefined) continue;
    const q = BigInt(t.qty);
    const to = (t.amount * 1000n * 2n + q) / (q * 2n);
    if (to !== from) out.push({ itemId, from, to, quantityMilli: t.qty });
  }
  return out;
}
