import { describe, expect, it } from "vitest";
import { demoCountDates, demoCountLines, demoCountValue, demoItems, demoRecipes } from "../prisma/demo-inventory";
import { recipeCost, type CostItem, type CostRecipe } from "@/modules/inventory/inventory";

const items = new Map<string, CostItem>(demoItems.map((i) => [i.key, { id: i.key, name: i.name, unitCost: i.newCost ?? i.firstCost, sizeMilli: i.sizeMilli, baseUnit: i.baseUnit }]));
const recipes = new Map<string, CostRecipe>(
  demoRecipes.map((r) => [r.key, { id: r.key, name: r.name, portionsMilli: r.portionsMilli, menuPrice: r.menuPrice, lines: r.lines.map((l) => ({ itemId: l.item ?? null, subRecipeId: l.recipe ?? null, quantityMilli: l.quantityMilli })) }]),
);

describe("demo inventory", () => {
  it("uses only items and recipes that exist, prep recipes first", () => {
    const seen = new Set<string>();
    for (const r of demoRecipes) {
      for (const l of r.lines) {
        if (l.item) expect(items.has(l.item)).toBe(true);
        if (l.recipe) expect(seen.has(l.recipe)).toBe(true);
      }
      seen.add(r.key);
    }
  });
  it("gives menu items a believable food cost", () => {
    for (const r of demoRecipes.filter((x) => x.menuPrice)) {
      const c = recipeCost(r.key, recipes, items);
      expect(c.problems).toEqual([]);
      expect(c.foodCostBp).toBeGreaterThan(1000);
      expect(c.foodCostBp).toBeLessThan(3500);
    }
  });
  it("makes the same counts every time, smaller in November", () => {
    expect(demoCountLines(2, "2026-10-31")).toEqual(demoCountLines(2, "2026-10-31"));
    for (let shop = 0; shop < 4; shop++) {
      expect(demoCountValue(shop, demoCountDates[1])).toBeLessThan(demoCountValue(shop, demoCountDates[0]));
      expect(demoCountValue(shop, demoCountDates[0])).toBeGreaterThan(50_000n);
    }
  });
});
