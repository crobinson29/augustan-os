import { describe, expect, it } from "vitest";
import {
  baseUnitCostHc,
  belowPar,
  countValue,
  formatHc,
  hcToCents,
  inventoryEntryLines,
  itemLineHc,
  lineValue,
  makesLoop,
  priceForTarget,
  readCost,
  readItem,
  readQuantity,
  readTargetPercent,
  recipeCost,
  showQuantity,
  usageBetweenCounts,
  whyNotFinish,
  type CostItem,
  type CostRecipe,
} from "@/modules/inventory/inventory";

describe("quantities and costs", () => {
  it("reads and shows thousandths", () => {
    expect(readQuantity("12")).toBe(12000n);
    expect(readQuantity("1,000.25")).toBe(1000250n);
    expect(readQuantity("0")).toBe(0n);
    expect(readQuantity(".5")).toBe(500n);
    expect(readQuantity("1.2345")).toBeNull();
    expect(readQuantity("-1")).toBeNull();
    expect(showQuantity(1500n)).toBe("1.5");
    expect(showQuantity(2000)).toBe("2");
  });
  it("reads costs in cents", () => {
    expect(readCost("$48.00")).toBe(4800n);
    expect(readCost("1,250.5")).toBe(125050n);
    expect(readCost("abc")).toBeNull();
  });
  it("values a count to the cent", () => {
    expect(lineValue(1500n, 4801n)).toBe(7202n); // 72.015 rounds up
    expect(countValue([{ quantityMilli: 2000n, unitCost: 4800n }, { quantityMilli: 333n, unitCost: 100n }])).toBe(9633n);
  });
  it("costs a base unit in hundredths of a cent", () => {
    // $48.00 a case of 384 oz = $0.125 an oz
    expect(baseUnitCostHc(4800n, 384000)).toBe(1250n);
    expect(formatHc(1250n)).toBe("$0.1250");
    expect(formatHc(123456789n)).toBe("$12,345.6789");
    expect(hcToCents(1250n)).toBe(13n);
  });
});

describe("readItem", () => {
  const base = { name: " Vanilla  mix ", category: "Dairy", baseUnit: "Oz", countUnit: "case", size: "384", unitCost: "48", par: "4" };
  it("cleans up the values", () => {
    expect(readItem(base)).toEqual({
      values: { name: "Vanilla mix", category: "Dairy", baseUnit: "oz", countUnit: "case", sizeMilli: 384000, unitCost: 4800n, parMilli: 4000 },
    });
  });
  it("lets the same unit have size 1 and refuses mistakes", () => {
    expect(readItem({ ...base, baseUnit: "each", countUnit: "each", size: "" })).toMatchObject({ values: { sizeMilli: 1000 } });
    expect(readItem({ ...base, baseUnit: "each", countUnit: "each", size: "12" })).toHaveProperty("error");
    expect(readItem({ ...base, size: "0" })).toHaveProperty("error");
    expect(readItem({ ...base, unitCost: "" })).toHaveProperty("error");
    expect(readItem({ ...base, name: "x" })).toHaveProperty("error");
    expect(readItem({ ...base, par: "" })).toMatchObject({ values: { parMilli: null } });
  });
});

describe("counts", () => {
  it("moves the books' inventory to the counted value", () => {
    expect(inventoryEntryLines(150000n, 100000n, "inv", "cost", "s1", "m")).toEqual([
      { accountId: "inv", locationId: "s1", debit: 50000n, credit: 0n, memo: "m" },
      { accountId: "cost", locationId: "s1", debit: 0n, credit: 50000n, memo: "m" },
    ]);
    expect(inventoryEntryLines(80000n, 100000n, "inv", "cost", "s1", "m")).toEqual([
      { accountId: "inv", locationId: "s1", debit: 0n, credit: 20000n, memo: "m" },
      { accountId: "cost", locationId: "s1", debit: 20000n, credit: 0n, memo: "m" },
    ]);
    expect(inventoryEntryLines(5n, 5n, "inv", "cost", "s1", "m")).toEqual([]);
  });
  it("says why a count can't be finished", () => {
    expect(whyNotFinish({ status: "FINISHED", lines: 3 })).toBe("This count is already finished.");
    expect(whyNotFinish({ status: "DRAFT", lines: 0 })).toBe("Enter at least one quantity first.");
    expect(whyNotFinish({ status: "DRAFT", lines: 1 })).toBeNull();
  });
  it("works out usage between counts", () => {
    expect(usageBetweenCounts({ start: 200000n, purchases: 500000n, end: 250000n, sales: 1500000n })).toEqual({ usage: 450000n, costBp: 3000 });
    expect(usageBetweenCounts({ start: 0n, purchases: 0n, end: 0n, sales: 0n }).costBp).toBeNull();
  });
  it("lists what's below par", () => {
    const onHand = new Map([["a", 1000n], ["b", 5000n]]);
    expect(belowPar([{ id: "a", parMilli: 3000 }, { id: "b", parMilli: 4000 }, { id: "c", parMilli: null }, { id: "d", parMilli: 500 }], onHand)).toEqual([
      { id: "a", short: 2000n },
      { id: "d", short: 500n },
    ]);
  });
});

describe("recipeCost", () => {
  const items = new Map<string, CostItem>([
    ["mix", { id: "mix", name: "Mix", unitCost: 4800n, sizeMilli: 384000, baseUnit: "oz" }], // $0.125/oz
    ["cone", { id: "cone", name: "Cone", unitCost: 3600n, sizeMilli: 200000, baseUnit: "each" }], // $0.18 each
    ["fudge", { id: "fudge", name: "Fudge", unitCost: 2000n, sizeMilli: 128000, baseUnit: "oz" }], // $0.15625/oz
  ]);
  const recipes = new Map<string, CostRecipe>([
    ["sauce", { id: "sauce", name: "Fudge sauce", portionsMilli: 16000, menuPrice: null, lines: [{ itemId: "fudge", subRecipeId: null, quantityMilli: 32000n }] }],
    ["cone1", { id: "cone1", name: "Single cone", portionsMilli: 1000, menuPrice: 450n, lines: [
      { itemId: "mix", subRecipeId: null, quantityMilli: 4000n },
      { itemId: "cone", subRecipeId: null, quantityMilli: 1000n },
      { itemId: null, subRecipeId: "sauce", quantityMilli: 500n },
    ] }],
    ["loopA", { id: "loopA", name: "Loop A", portionsMilli: 1000, menuPrice: 100n, lines: [{ itemId: null, subRecipeId: "loopB", quantityMilli: 1000n }] }],
    ["loopB", { id: "loopB", name: "Loop B", portionsMilli: 1000, menuPrice: null, lines: [{ itemId: null, subRecipeId: "loopA", quantityMilli: 1000n }] }],
  ]);
  it("adds items and sub-recipes per portion", () => {
    // sauce: 32 oz × $0.15625 = $5.00 for 16 portions = $0.3125 each
    expect(recipeCost("sauce", recipes, items).portionHc).toBe(3125n);
    const c = recipeCost("cone1", recipes, items);
    // 4 oz mix $0.50 + cone $0.18 + half a sauce portion $0.15625 → $0.1563 (rounded)
    expect(c.lineHc).toEqual([5000n, 1800n, 1563n]);
    expect(c.portionHc).toBe(8363n);
    expect(c.foodCostBp).toBe(1858); // $0.8363 of $4.50
    expect(c.problems).toEqual([]);
  });
  it("reports a recipe inside itself instead of looping", () => {
    expect(recipeCost("loopA", recipes, items).problems).toEqual(["Loop A is used inside itself."]);
    expect(makesLoop("sauce", "cone1", recipes)).toBe(true); // cone1 uses sauce
    expect(makesLoop("cone1", "sauce", recipes)).toBe(false);
  });
  it("prices for a target food cost", () => {
    expect(itemLineHc(4000n, items.get("mix")!)).toBe(5000n);
    expect(priceForTarget(8363n, 2500)).toBe(335n); // $3.3452 → $3.35
    expect(readTargetPercent("28.5")).toBe(2850);
    expect(readTargetPercent("30%")).toBe(3000);
    expect(readTargetPercent("0")).toHaveProperty("error");
  });
});

describe("waste and transfers", () => {
  const base = { kind: "WASTE", itemId: "i", from: "a", to: "", quantity: "1.5", reason: "  dropped   tub " };
  it("reads waste", async () => {
    const { readMovement } = await import("@/modules/inventory/inventory");
    expect(readMovement(base)).toEqual({ values: { kind: "WASTE", itemId: "i", from: "a", to: null, quantityMilli: 1500n, reason: "dropped tub" } });
  });
  it("refuses bad lines", async () => {
    const { readMovement } = await import("@/modules/inventory/inventory");
    expect(readMovement({ ...base, quantity: "0" })).toHaveProperty("error");
    expect(readMovement({ ...base, kind: "TRANSFER" })).toEqual({ error: "Choose the shop it went to." });
    expect(readMovement({ ...base, kind: "TRANSFER", to: "a" })).toEqual({ error: "A transfer goes to a different shop." });
    expect(readMovement({ ...base, kind: "x" })).toHaveProperty("error");
  });
  it("a transfer moves the cost between shops", async () => {
    const { transferEntryLines } = await import("@/modules/inventory/inventory");
    const lines = transferEntryLines({ accountId: "food", from: "a", to: "b", value: 4200n, memo: "m" });
    expect(lines).toEqual([
      { accountId: "food", locationId: "b", debit: 4200n, credit: 0n, memo: "m" },
      { accountId: "food", locationId: "a", debit: 0n, credit: 4200n, memo: "m" },
    ]);
    expect(transferEntryLines({ accountId: "food", from: "a", to: "b", value: 0n, memo: "m" })).toEqual([]);
  });
  it("adds waste per shop, leaving out transfers and undone lines", async () => {
    const { wasteByShop } = await import("@/modules/inventory/inventory");
    const m = wasteByShop([
      { kind: "WASTE", locationId: "a", quantityMilli: 2000n, unitCost: 1000n, undoneAt: null },
      { kind: "WASTE", locationId: "a", quantityMilli: 500n, unitCost: 1000n, undoneAt: null },
      { kind: "WASTE", locationId: "a", quantityMilli: 500n, unitCost: 1000n, undoneAt: new Date() },
      { kind: "TRANSFER", locationId: "a", quantityMilli: 500n, unitCost: 1000n, undoneAt: null },
    ]);
    expect(m.get("a")).toBe(2500n);
  });
});

describe("costs from bills", () => {
  const items = [
    { id: "a", name: "Vanilla ice cream base", vendorId: null },
    { id: "b", name: "Waffle cones", vendorId: "v1" },
    { id: "c", name: "Cones", vendorId: null },
  ];
  it("guesses the item from the description", async () => {
    const { guessItemForLine } = await import("@/modules/inventory/inventory");
    expect(guessItemForLine("VANILLA ICE CREAM BASE 2.5 GAL", items, null)).toBe("a");
    expect(guessItemForLine("Waffle cones, case of 200", items, null)).toBe("b");
    expect(guessItemForLine("Sugar cones", items, null)).toBe("c");
    expect(guessItemForLine("Vanilla base tub", items, null)).toBe("a"); // 2 of 4 words
    expect(guessItemForLine("Delivery fee", items, null)).toBeNull();
  });
  it("prefers the vendor's usual item on a tie", async () => {
    const { guessItemForLine } = await import("@/modules/inventory/inventory");
    const two = [{ id: "x", name: "Napkins", vendorId: null }, { id: "y", name: "Napkins", vendorId: "v2" }];
    expect(guessItemForLine("napkins", two, "v2")).toBe("y");
  });
  it("works out the cost per unit, averaging lines and rounding half up", async () => {
    const { billCostChanges } = await import("@/modules/inventory/inventory");
    const now = new Map([["a", 4000n], ["b", 3000n], ["c", 999n]]);
    const out = billCostChanges(
      [
        { itemId: "a", quantityMilli: 2000, amount: 8400n },
        { itemId: "b", quantityMilli: 1000, amount: 3000n },
        { itemId: "c", quantityMilli: 2000, amount: 1001n },
        { itemId: "c", quantityMilli: 1000, amount: 500n },
        { itemId: "a", quantityMilli: 0, amount: 100n },
      ],
      now,
    );
    expect(out).toEqual([
      { itemId: "a", from: 4000n, to: 4200n, quantityMilli: 2000 },
      { itemId: "c", from: 999n, to: 500n, quantityMilli: 3000 },
    ]);
    expect(billCostChanges([{ itemId: "c", quantityMilli: 3000, amount: 1000n }], now)[0].to).toBe(333n);
    expect(billCostChanges([{ itemId: "c", quantityMilli: 2000, amount: 1001n }], now)[0].to).toBe(501n);
  });
});
