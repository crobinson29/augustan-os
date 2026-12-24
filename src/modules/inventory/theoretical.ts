// Theoretical vs actual usage: what the menu items sold should have used (recipes), against what the counts and
// deliveries show was used. Pure: no database. Quantities are thousandths (milli) of a unit; money is cents, and
// recipe costs hundredths of a cent, as in inventory.ts.

import { findColumn } from "@/lib/csv";
import { parseImportAmount, parseImportDate } from "@/modules/finance/imports";
import { lineValue, type CostRecipe } from "./inventory";

/** One menu item's sales in a day (or in a file), as the POS names it. */
export type PosItemSale = { posItemId: string; name: string; quantityMilli: bigint; netCents: bigint };

/** POS item ids are kept short and plain; a name stands in when the POS gives no id. */
export function posItemKey(id: string | null | undefined, name: string): string {
  const clean = (id ?? "").trim();
  if (clean) return clean.slice(0, 120);
  return `name:${name.trim().toLowerCase().replace(/\s+/g, " ")}`.slice(0, 120);
}

/** Adds up sales of the same item (same key). */
export function mergeItemSales(sales: Iterable<PosItemSale>): PosItemSale[] {
  const by = new Map<string, PosItemSale>();
  for (const s of sales) {
    const had = by.get(s.posItemId);
    if (had) {
      had.quantityMilli += s.quantityMilli;
      had.netCents += s.netCents;
    } else by.set(s.posItemId, { ...s });
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A number of portions / units as text from the POS ("2", 1.5, "0.25") → thousandths. Bad or negative → null. */
export function quantityMilli(value: number | string | null | undefined): bigint | null {
  if (value === null || value === undefined || value === "") return 1000n;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0) return null;
  return BigInt(Math.round(n * 1000));
}

const divRound = (a: bigint, b: bigint) => (b === 0n ? 0n : a >= 0n ? (2n * a + b) / (2n * b) : -((2n * -a + b) / (2n * b)));

/**
 * The ingredients the sold portions should have used: item id → base units (oz, each) in thousandths.
 * Sub-recipes are broken down too; a recipe that contains itself is skipped (recipes refuse that on save anyway).
 */
export function theoreticalByItem(sold: readonly { recipeId: string; quantityMilli: bigint }[], recipes: ReadonlyMap<string, CostRecipe>): Map<string, bigint> {
  const out = new Map<string, bigint>();
  const add = (recipeId: string, portionsMilli: bigint, path: readonly string[]) => {
    const r = recipes.get(recipeId);
    if (!r || r.portionsMilli <= 0 || path.includes(recipeId)) return;
    for (const l of r.lines) {
      // This line's amount for the portions sold: line × portions / portions the recipe makes.
      const amount = divRound(l.quantityMilli * portionsMilli, BigInt(r.portionsMilli));
      if (l.itemId) out.set(l.itemId, (out.get(l.itemId) ?? 0n) + amount);
      else if (l.subRecipeId) add(l.subRecipeId, amount, [...path, recipeId]);
    }
  };
  for (const s of sold) add(s.recipeId, s.quantityMilli, []);
  return out;
}

export type UsageItem = { id: string; name: string; countUnit: string; baseUnit: string; sizeMilli: number; unitCost: bigint };

export type UsageRow = {
  itemId: string;
  name: string;
  countUnit: string;
  /** Count units, thousandths. */
  theoretical: bigint;
  /** Start + received + transferred in − out − end; null when it can't be worked out. */
  actual: bigint | null;
  variance: bigint | null;
  waste: bigint;
  theoreticalCents: bigint;
  varianceCents: bigint | null;
};

/**
 * Per ingredient between two counts. `actual` needs a count at both ends; `knowDeliveries` false (nothing received
 * on purchase orders) leaves actual out, since deliveries bought another way aren't known by quantity.
 */
export function usageRows(input: {
  items: readonly UsageItem[];
  theoreticalBase: ReadonlyMap<string, bigint>;
  start: ReadonlyMap<string, bigint>;
  end: ReadonlyMap<string, bigint>;
  received: ReadonlyMap<string, bigint>;
  transferIn: ReadonlyMap<string, bigint>;
  transferOut: ReadonlyMap<string, bigint>;
  waste: ReadonlyMap<string, bigint>;
  knowDeliveries: boolean;
}): UsageRow[] {
  const rows: UsageRow[] = [];
  for (const item of input.items) {
    const base = input.theoreticalBase.get(item.id) ?? 0n;
    const counted = input.start.has(item.id) && input.end.has(item.id);
    if (base === 0n && !counted) continue;
    const theoretical = item.sizeMilli > 0 ? divRound(base * 1000n, BigInt(item.sizeMilli)) : 0n;
    const actual =
      counted && input.knowDeliveries
        ? input.start.get(item.id)! + (input.received.get(item.id) ?? 0n) + (input.transferIn.get(item.id) ?? 0n) - (input.transferOut.get(item.id) ?? 0n) - input.end.get(item.id)!
        : null;
    const variance = actual === null ? null : actual - theoretical;
    rows.push({
      itemId: item.id,
      name: item.name,
      countUnit: item.countUnit,
      theoretical,
      actual,
      variance,
      waste: input.waste.get(item.id) ?? 0n,
      theoreticalCents: lineValue(theoretical, item.unitCost),
      varianceCents: variance === null ? null : signedValue(variance, item.unitCost),
    });
  }
  // Biggest money first: where the difference matters most.
  return rows.sort((a, b) => abs(b.varianceCents ?? 0n) - abs(a.varianceCents ?? 0n) || Number(b.theoreticalCents - a.theoreticalCents) || a.name.localeCompare(b.name));
}

const abs = (n: bigint) => Number(n < 0n ? -n : n);
const signedValue = (milli: bigint, unitCost: bigint) => (milli < 0n ? -lineValue(-milli, unitCost) : lineValue(milli, unitCost));

/**
 * The dollar comparison: theoretical food cost (portions sold × recipe cost) against actual usage from the books
 * (start + purchases − end). Variance > 0 means more was used than the recipes explain.
 */
export function usageSummary(p: { theoreticalCents: bigint; actualCents: bigint | null; sales: bigint }) {
  const variance = p.actualCents === null ? null : p.actualCents - p.theoreticalCents;
  const pct = (c: bigint | null) => (c === null || p.sales <= 0n ? null : Number(divRound(c * 10_000n, p.sales)));
  return { variance, theoreticalBp: pct(p.theoreticalCents), actualBp: pct(p.actualCents), varianceBp: pct(variance) };
}

// ─── Product mix files (any POS) ─────────────────────────────────────────────

const NAME_COLUMNS = ["menu item", "item", "item name", "name", "product", "product name", "menu item name"];
const QTY_COLUMNS = ["quantity", "qty", "item qty", "quantity sold", "qty sold", "sold", "count", "items sold", "units sold"];
const SALES_COLUMNS = ["net sales", "net amount", "net", "sales", "amount", "total", "gross sales"];
const DATE_COLUMNS = ["date", "business date", "sale date", "day"];
const ID_COLUMNS = ["item id", "menu item id", "item guid", "sku", "plu", "catalog object id", "token"];

/** Most files list more than one row per item; a real menu rarely has more than this many items a day. */
export const MAX_MIX_ROWS = 20_000;

/**
 * A product-mix (item sales) export from any POS: one row per item (and day, when the file has a date column).
 * Without a date column every row is dated `fileDate`. Totals and blank rows are skipped; rows that can't be read are
 * listed. Returns sales per day.
 */
export function readProductMix(rows: readonly string[][], fileDate: string | null, currency: string): { days: Map<string, PosItemSale[]>; problems: string[] } | { error: string } {
  if (rows.length < 2) return { error: "The file has no rows under its headings." };
  if (rows.length > MAX_MIX_ROWS) return { error: `The file has more than ${MAX_MIX_ROWS.toLocaleString("en-US")} rows: export fewer days at a time.` };
  const head = rows[0];
  const col = { name: findColumn(head, NAME_COLUMNS), qty: findColumn(head, QTY_COLUMNS), sales: findColumn(head, SALES_COLUMNS), date: findColumn(head, DATE_COLUMNS), id: findColumn(head, ID_COLUMNS) };
  if (col.name < 0) return { error: "No item name column found (e.g. \"Menu item\" or \"Item\")." };
  if (col.qty < 0) return { error: "No quantity column found (e.g. \"Quantity\" or \"Qty sold\")." };
  if (col.date < 0 && !fileDate) return { error: "The file has no date column: choose the day these sales are for." };
  const days = new Map<string, PosItemSale[]>();
  const problems: string[] = [];
  rows.slice(1).forEach((r, i) => {
    const name = (r[col.name] ?? "").trim();
    if (!name || /^(grand )?totals?:?$/i.test(name)) return;
    const line = i + 2;
    const date = col.date >= 0 ? parseImportDate(r[col.date] ?? "") : fileDate;
    if (!date) return void problems.push(`Row ${line} (${name}): the date can't be read.`);
    const qtyText = (r[col.qty] ?? "").replace(/,/g, "").trim();
    const qty = qtyText === "" ? null : quantityMilli(qtyText);
    if (qty === null) return void problems.push(`Row ${line} (${name}): the quantity can't be read.`);
    const net = col.sales >= 0 ? parseImportAmount(r[col.sales] ?? "", currency) : 0n;
    if (net === null) return void problems.push(`Row ${line} (${name}): the sales amount can't be read.`);
    const list = days.get(date) ?? [];
    list.push({ posItemId: posItemKey(col.id >= 0 ? r[col.id] : null, name), name: name.slice(0, 200), quantityMilli: qty, netCents: net });
    days.set(date, list);
  });
  for (const [d, list] of days) days.set(d, mergeItemSales(list));
  if (days.size === 0) return { error: problems[0] ?? "No item sales found in the file." };
  return { days, problems };
}

/** Sold items grouped by how they're linked: to a recipe, marked not food, or not linked yet. */
export function linkSales(
  sales: readonly PosItemSale[],
  links: ReadonlyMap<string, { recipeId: string | null; ignored: boolean }>,
): { linked: (PosItemSale & { recipeId: string })[]; ignored: PosItemSale[]; unlinked: PosItemSale[] } {
  const linked: (PosItemSale & { recipeId: string })[] = [];
  const ignored: PosItemSale[] = [];
  const unlinked: PosItemSale[] = [];
  for (const s of sales) {
    const l = links.get(s.posItemId);
    if (l?.recipeId) linked.push({ ...s, recipeId: l.recipeId });
    else if (l?.ignored) ignored.push(s);
    else unlinked.push(s);
  }
  return { linked, ignored, unlinked };
}
