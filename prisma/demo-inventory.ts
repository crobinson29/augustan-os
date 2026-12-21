/**
 * Demo inventory for the fictional Demo Creamery: items, recipes and two month-end counts
 * per shop. Pure (no database) so it can be tested; seed.ts saves it. The counts are left
 * out of the books (finished without an entry), so every other demo number stays the same.
 */
import { countValue } from "../src/modules/inventory/inventory";

export type DemoItem = {
  key: string;
  name: string;
  category: string;
  baseUnit: string;
  countUnit: string;
  sizeMilli: number;
  /** Cents per count unit, from June 2026. */
  firstCost: bigint;
  /** A newer cost from October 2026, when the price went up. */
  newCost?: bigint;
  account: "5000" | "5100";
  parMilli: number;
  /** Roughly what a shop has on hand at a month end, in count units (thousandths). */
  onHandMilli: number;
};

export const demoItems: DemoItem[] = [
  { key: "vanilla", name: "Vanilla ice cream base", category: "Ice cream", baseUnit: "oz", countUnit: "tub", sizeMilli: 384_000, firstCost: 3648n, newCost: 3840n, account: "5000", parMilli: 8000, onHandMilli: 9000 },
  { key: "chocolate", name: "Chocolate ice cream base", category: "Ice cream", baseUnit: "oz", countUnit: "tub", sizeMilli: 384_000, firstCost: 4128n, account: "5000", parMilli: 6000, onHandMilli: 7000 },
  { key: "strawberry", name: "Strawberry ice cream base", category: "Ice cream", baseUnit: "oz", countUnit: "tub", sizeMilli: 384_000, firstCost: 4224n, account: "5000", parMilli: 4000, onHandMilli: 4500 },
  { key: "cakeCone", name: "Cake cones", category: "Cones & cups", baseUnit: "each", countUnit: "case", sizeMilli: 1_000_000, firstCost: 6400n, account: "5000", parMilli: 2000, onHandMilli: 2500 },
  { key: "waffleCone", name: "Waffle cones", category: "Cones & cups", baseUnit: "each", countUnit: "case", sizeMilli: 240_000, firstCost: 7200n, account: "5000", parMilli: 3000, onHandMilli: 3500 },
  { key: "cup", name: "8 oz cups", category: "Cones & cups", baseUnit: "each", countUnit: "case", sizeMilli: 1_000_000, firstCost: 5200n, account: "5100", parMilli: 2000, onHandMilli: 2200 },
  { key: "spoon", name: "Tasting and sundae spoons", category: "Cones & cups", baseUnit: "each", countUnit: "case", sizeMilli: 1_000_000, firstCost: 1800n, account: "5100", parMilli: 1000, onHandMilli: 1500 },
  { key: "napkin", name: "Napkins", category: "Cones & cups", baseUnit: "each", countUnit: "case", sizeMilli: 6_000_000, firstCost: 3600n, account: "5100", parMilli: 1000, onHandMilli: 1200 },
  { key: "fudge", name: "Hot fudge", category: "Toppings", baseUnit: "oz", countUnit: "can", sizeMilli: 128_000, firstCost: 2240n, account: "5000", parMilli: 4000, onHandMilli: 5000 },
  { key: "whip", name: "Whipped cream", category: "Toppings", baseUnit: "oz", countUnit: "case", sizeMilli: 180_000, firstCost: 4500n, account: "5000", parMilli: 2000, onHandMilli: 2500 },
  { key: "sprinkles", name: "Rainbow sprinkles", category: "Toppings", baseUnit: "oz", countUnit: "bag", sizeMilli: 80_000, firstCost: 1600n, account: "5000", parMilli: 2000, onHandMilli: 3000 },
  { key: "cherries", name: "Cherries", category: "Toppings", baseUnit: "each", countUnit: "jar", sizeMilli: 300_000, firstCost: 1920n, account: "5000", parMilli: 2000, onHandMilli: 2500 },
];

export type DemoRecipe = {
  key: string;
  name: string;
  category: string;
  menuPrice: bigint | null;
  portionsMilli: number;
  portionUnit: string;
  lines: { item?: string; recipe?: string; quantityMilli: bigint }[];
};

export const demoRecipes: DemoRecipe[] = [
  {
    key: "topping",
    name: "Fudge and whip topping",
    category: "Prep",
    menuPrice: null,
    portionsMilli: 10_000,
    portionUnit: "portion",
    lines: [{ item: "fudge", quantityMilli: 20_000n }, { item: "whip", quantityMilli: 15_000n }, { item: "cherries", quantityMilli: 10_000n }],
  },
  {
    key: "single",
    name: "Single scoop cone",
    category: "Cones",
    menuPrice: 425n,
    portionsMilli: 1000,
    portionUnit: "cone",
    lines: [{ item: "vanilla", quantityMilli: 4000n }, { item: "cakeCone", quantityMilli: 1000n }, { item: "napkin", quantityMilli: 2000n }],
  },
  {
    key: "double",
    name: "Double scoop waffle cone",
    category: "Cones",
    menuPrice: 675n,
    portionsMilli: 1000,
    portionUnit: "cone",
    lines: [{ item: "vanilla", quantityMilli: 4000n }, { item: "chocolate", quantityMilli: 4000n }, { item: "waffleCone", quantityMilli: 1000n }, { item: "napkin", quantityMilli: 2000n }],
  },
  {
    key: "sundae",
    name: "Hot fudge sundae",
    category: "Sundaes",
    menuPrice: 750n,
    portionsMilli: 1000,
    portionUnit: "sundae",
    lines: [
      { item: "vanilla", quantityMilli: 8000n },
      { recipe: "topping", quantityMilli: 1000n },
      { item: "sprinkles", quantityMilli: 250n },
      { item: "cup", quantityMilli: 1000n },
      { item: "spoon", quantityMilli: 1000n },
      { item: "napkin", quantityMilli: 2000n },
    ],
  },
  {
    key: "kids",
    name: "Kid's cup",
    category: "Cups",
    menuPrice: 350n,
    portionsMilli: 1000,
    portionUnit: "cup",
    lines: [{ item: "strawberry", quantityMilli: 3000n }, { item: "sprinkles", quantityMilli: 250n }, { item: "cup", quantityMilli: 1000n }, { item: "spoon", quantityMilli: 1000n }],
  },
];

/** The demo's two suppliers (fictional): food from one, paper goods from the other. */
export const demoSuppliers = {
  "5000": { name: "Creamline Dairy Distributors", terms: 14 },
  "5100": { name: "Paper & Pack Supply", terms: 30 },
} as const;

export const DEMO_TARGET_FOOD_COST_BP = 2500;
export const demoCountDates = ["2026-10-31", "2026-11-30"] as const;

/** The item's cost on a date (the October rise counts from 2026-10-01). */
export function demoCostOn(item: DemoItem, date: string): bigint {
  return item.newCost && date >= "2026-10-01" ? item.newCost : item.firstCost;
}

/**
 * What each shop has on hand at each count: the usual amount, more for the busier shops,
 * a little less in November (sales are slowing), rounded to a quarter of a unit.
 */
export function demoCountLines(shopIndex: number, date: string): { key: string; quantityMilli: bigint; unitCost: bigint }[] {
  const shopFactor = [1.0, 0.85, 1.2, 0.95][shopIndex % 4];
  const monthFactor = date === "2026-11-30" ? 0.8 : 1;
  return demoItems.map((item, i) => {
    const wobble = 1 + (((i * 7 + shopIndex * 3) % 5) - 2) / 20; // ±10%, fixed
    const quarters = Math.max(1, Math.round((item.onHandMilli / 250) * shopFactor * monthFactor * wobble));
    return { key: item.key, quantityMilli: BigInt(quarters * 250), unitCost: demoCostOn(item, date) };
  });
}

export function demoCountValue(shopIndex: number, date: string): bigint {
  return countValue(demoCountLines(shopIndex, date));
}
