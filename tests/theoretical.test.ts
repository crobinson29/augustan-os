import { describe, expect, test } from "vitest";
import { toastItemSales, type ToastOrder } from "@/modules/finance/toast-api";
import { squareItemSales, type SquareOrder } from "@/modules/finance/square-api";
import type { CostRecipe } from "@/modules/inventory/inventory";
import { linkSales, mergeItemSales, posItemKey, quantityMilli, readProductMix, theoreticalByItem, usageRows, usageSummary } from "@/modules/inventory/theoretical";

describe("POS item sales", () => {
  test("Toast: per item, voided and gift cards left out, quantities added", () => {
    const orders: ToastOrder[] = [
      {
        checks: [
          {
            selections: [
              { item: { guid: "g-cone" }, displayName: "Single cone", quantity: 2, price: 8.5 },
              { item: { guid: "g-cone" }, displayName: "Single cone", quantity: 1, price: 4.25 },
              { item: { guid: "g-sundae" }, displayName: "Sundae", quantity: 1, price: 7.5, voided: true },
              { displayName: "Gift card", quantity: 1, price: 25, deferred: true },
            ],
          },
        ],
      },
      { voided: true, checks: [{ selections: [{ item: { guid: "g-cone" }, displayName: "Single cone", quantity: 5, price: 21.25 }] }] },
    ];
    expect(toastItemSales(orders)).toEqual([{ posItemId: "g-cone", name: "Single cone", quantityMilli: 3000n, netCents: 1275n }]);
  });
  test("Square: variations named, discounts off, gift cards out", () => {
    const orders: SquareOrder[] = [
      {
        state: "COMPLETED",
        line_items: [
          { item_type: "ITEM", name: "Cone", variation_name: "Waffle", catalog_object_id: "V1", quantity: "2", gross_sales_money: { amount: 1350 }, total_discount_money: { amount: 100 } },
          { item_type: "ITEM", name: "Cup", variation_name: "Regular", catalog_object_id: "V2", quantity: "1", gross_sales_money: { amount: 350 } },
          { item_type: "GIFT_CARD", name: "Gift card", quantity: "1", gross_sales_money: { amount: 2500 } },
        ],
      },
    ];
    expect(squareItemSales(orders)).toEqual([
      { posItemId: "V1", name: "Cone (Waffle)", quantityMilli: 2000n, netCents: 1250n },
      { posItemId: "V2", name: "Cup", quantityMilli: 1000n, netCents: 350n },
    ]);
  });
  test("keys and quantities", () => {
    expect(posItemKey(null, "  Hot  Fudge ")).toBe("name:hot fudge");
    expect(quantityMilli("1.5")).toBe(1500n);
    expect(quantityMilli(null)).toBe(1000n);
    expect(quantityMilli("-1")).toBeNull();
    expect(mergeItemSales([{ posItemId: "a", name: "A", quantityMilli: 1000n, netCents: 1n }, { posItemId: "a", name: "A", quantityMilli: 500n, netCents: 2n }])).toEqual([
      { posItemId: "a", name: "A", quantityMilli: 1500n, netCents: 3n },
    ]);
  });
});

describe("product mix files", () => {
  test("with a date column", () => {
    const r = readProductMix(
      [
        ["Date", "Menu Item", "Qty Sold", "Net Sales"],
        ["12/01/2026", "Single cone", "40", "$170.00"],
        ["12/01/2026", "Sundae", "10", "75.00"],
        ["12/02/2026", "Single cone", "35", "148.75"],
        ["", "Total", "85", "393.75"],
      ],
      null,
      "USD",
    );
    if ("error" in r) throw new Error(r.error);
    expect([...r.days.keys()]).toEqual(["2026-12-01", "2026-12-02"]);
    expect(r.days.get("2026-12-01")![0]).toEqual({ posItemId: "name:single cone", name: "Single cone", quantityMilli: 40_000n, netCents: 17_000n });
    expect(r.problems).toEqual([]);
  });
  test("without a date column needs the day chosen; bad rows listed", () => {
    expect(readProductMix([["Item", "Quantity"], ["Cone", "3"]], null, "USD")).toEqual({ error: "The file has no date column: choose the day these sales are for." });
    const r = readProductMix([["Item", "Quantity"], ["Cone", "3"], ["Cup", "lots"]], "2026-12-05", "USD");
    if ("error" in r) throw new Error(r.error);
    expect(r.days.get("2026-12-05")).toEqual([{ posItemId: "name:cone", name: "Cone", quantityMilli: 3000n, netCents: 0n }]);
    expect(r.problems).toEqual(["Row 3 (Cup): the quantity can't be read."]);
  });
  test("missing columns", () => {
    expect(readProductMix([["Foo", "Bar"], ["a", "b"]], "2026-12-05", "USD")).toMatchObject({ error: expect.stringContaining("item name") });
  });
});

describe("theoretical usage", () => {
  const recipes = new Map<string, CostRecipe>([
    ["topping", { id: "topping", name: "Topping", portionsMilli: 10_000, menuPrice: null, lines: [{ itemId: "fudge", subRecipeId: null, quantityMilli: 20_000n }] }],
    ["sundae", { id: "sundae", name: "Sundae", portionsMilli: 1000, menuPrice: 750n, lines: [{ itemId: "vanilla", subRecipeId: null, quantityMilli: 8000n }, { itemId: null, subRecipeId: "topping", quantityMilli: 1000n }] }],
    ["loop", { id: "loop", name: "Loop", portionsMilli: 1000, menuPrice: null, lines: [{ itemId: null, subRecipeId: "loop", quantityMilli: 1000n }] }],
  ]);
  test("breaks sub-recipes down to items", () => {
    // 10 sundaes: 80 oz vanilla; 10 topping portions = whole topping recipe = 20 oz fudge.
    const t = theoreticalByItem([{ recipeId: "sundae", quantityMilli: 10_000n }], recipes);
    expect(t.get("vanilla")).toBe(80_000n);
    expect(t.get("fudge")).toBe(20_000n);
    expect(theoreticalByItem([{ recipeId: "loop", quantityMilli: 1000n }], recipes).size).toBe(0);
  });
  test("rows: theoretical in count units, actual from counts and deliveries, variance valued", () => {
    const items = [{ id: "vanilla", name: "Vanilla", countUnit: "tub", baseUnit: "oz", sizeMilli: 384_000, unitCost: 3840n }];
    const rows = usageRows({
      items,
      theoreticalBase: new Map([["vanilla", 768_000n]]), // 2 tubs
      start: new Map([["vanilla", 5000n]]),
      end: new Map([["vanilla", 4000n]]),
      received: new Map([["vanilla", 2000n]]),
      transferIn: new Map(),
      transferOut: new Map(),
      waste: new Map([["vanilla", 500n]]),
      knowDeliveries: true,
    });
    // Actual 5 + 2 − 4 = 3 tubs; theoretical 2; 1 tub over = $38.40.
    expect(rows[0]).toMatchObject({ theoretical: 2000n, actual: 3000n, variance: 1000n, varianceCents: 3840n, theoreticalCents: 7680n, waste: 500n });
    const noDeliveries = usageRows({ items, theoreticalBase: new Map([["vanilla", 768_000n]]), start: new Map([["vanilla", 5000n]]), end: new Map([["vanilla", 4000n]]), received: new Map(), transferIn: new Map(), transferOut: new Map(), waste: new Map(), knowDeliveries: false });
    expect(noDeliveries[0]).toMatchObject({ actual: null, variance: null, varianceCents: null });
  });
  test("summary in dollars and share of sales", () => {
    expect(usageSummary({ theoreticalCents: 25_000n, actualCents: 30_000n, sales: 100_000n })).toEqual({ variance: 5_000n, theoreticalBp: 2500, actualBp: 3000, varianceBp: 500 });
    expect(usageSummary({ theoreticalCents: 25_000n, actualCents: null, sales: 0n })).toEqual({ variance: null, theoreticalBp: null, actualBp: null, varianceBp: null });
  });
  test("linking", () => {
    const s = (id: string) => ({ posItemId: id, name: id, quantityMilli: 1000n, netCents: 1n });
    const r = linkSales([s("a"), s("b"), s("c")], new Map([["a", { recipeId: "sundae", ignored: false }], ["b", { recipeId: null, ignored: true }]]));
    expect(r.linked.map((x) => x.posItemId)).toEqual(["a"]);
    expect(r.ignored.map((x) => x.posItemId)).toEqual(["b"]);
    expect(r.unlinked.map((x) => x.posItemId)).toEqual(["c"]);
  });
});
