import { describe, expect, test } from "vitest";
import { compareShops, type ShopNumbers } from "@/modules/finance/shop-compare";
import { variance } from "@/modules/finance/budgets";

// Whole dollars are enough for reading the sentences.
const fmt = (cents: bigint) => `${cents < 0n ? "-" : ""}$${(cents < 0n ? -cents : cents) / 100n}`;

/** A shop from dollar amounts: sales, food, labor, fees, profit. */
function shop(name: string, sales: number, food: number, labor: number, fees: number, profit: number): ShopNumbers {
  const c = (d: number) => BigInt(d) * 100n;
  return {
    name,
    costs: {
      netSales: c(sales),
      costOfSales: c(food),
      labor: c(labor),
      franchiseFees: c(fees),
      variableCosts: c(food + fees),
      fixedCosts: c(sales - food - fees - profit),
      netProfit: c(profit),
    },
  };
}

const lakeside = shop("Lakeside", 10_000, 2_500, 3_900, 800, 500);
const mall = shop("Mall", 20_000, 5_000, 6_000, 1_600, 3_000);
const downtown = shop("Downtown", 15_000, 3_750, 4_500, 1_200, 2_000);

describe("comparing shops", () => {
  test("two shops: both results, then the biggest difference", () => {
    const { answer, table } = compareShops([lakeside, mall], "July 2026", fmt);
    expect(answer).toBe(
      "In July 2026, Lakeside made $500 on $10000 of sales (5.0% margin) and Mall made $3000 on $20000 of sales (15.0% margin). " +
        "The biggest difference is labor: Lakeside 39.0% against Mall 30.0%.",
    );
    expect(table.columns).toEqual(["Lakeside", "Mall"]);
    const row = (key: string) => table.rows.find((r) => r.key === key)!;
    expect(row("labor").cells).toEqual([{ value: "39.0%", tone: "bad" }, { value: "30.0%" }]);
    expect(row("prime").cells[0].tone).toBe("bad");
    // Food cost is 25% at both: nothing stands out.
    expect(row("food").cells.every((c) => c.tone === undefined)).toBe(true);
    expect(row("fees").cells.every((c) => c.tone === undefined)).toBe(true);
    // No budgets given: no budget row.
    expect(table.rows.some((r) => r.key === "budget")).toBe(false);
  });

  test("three or more shops: the most and the least profit", () => {
    const { answer } = compareShops([lakeside, mall, downtown], "Q3 2026", fmt);
    expect(answer).toMatch(/^In Q3 2026, Mall made \$3000 \(15\.0% margin\), the most, and Lakeside made \$500 \(5\.0% margin\), the least\./);
    expect(answer).toContain("The biggest difference is labor: Lakeside 39.0% against Mall 30.0%.");
  });

  test("a missing franchise fee marks the lowest fee row", () => {
    const riverside = shop("Riverside", 12_000, 3_000, 3_600, 0, 2_400);
    const { answer, table } = compareShops([riverside, mall], "July 2026", fmt);
    expect(table.rows.find((r) => r.key === "fees")!.cells).toEqual([{ value: "0.0%", tone: "bad" }, { value: "8.0%" }]);
    expect(answer).toContain("The biggest difference is franchise fees: Mall 8.0% against Riverside 0.0%.");
  });

  test("a loss is red and said as a loss", () => {
    const losing = shop("Lakeside", 5_000, 1_250, 2_500, 400, -700);
    const { answer, table } = compareShops([losing, mall], "January 2026", fmt);
    expect(answer).toContain("Lakeside lost $700 on $5000 of sales (-14.0% margin)");
    expect(table.rows.find((r) => r.key === "profit")!.cells[0]).toEqual({ value: "-$700", tone: "bad" });
  });

  test("shops close together are said to be within a point", () => {
    const a = shop("Downtown", 10_000, 2_500, 3_000, 800, 1_500);
    const b = shop("Mall", 10_000, 2_540, 3_040, 800, 1_420);
    const { answer, table } = compareShops([a, b], "July 2026", fmt);
    expect(answer).toContain("Their food cost, labor and franchise fees are within a point of each other.");
    expect(table.rows.flatMap((r) => r.cells).some((c) => c.tone)).toBe(false);
  });

  test("shops without sales", () => {
    const empty = shop("Riverside", 0, 0, 0, 0, 0);
    expect(compareShops([empty, { ...empty, name: "Mall" }], "March 2025", fmt).answer).toBe(
      "None of these shops had sales recorded in March 2025.",
    );
    const { answer, table } = compareShops([lakeside, mall, empty], "July 2026", fmt);
    expect(answer).toContain("No sales were recorded for Riverside.");
    expect(table.rows.find((r) => r.key === "food")!.cells[2]).toEqual({ value: "–" });
    // One shop selling: its result alone, no comparison.
    expect(compareShops([lakeside, empty], "July 2026", fmt).answer).toBe(
      "In July 2026, Lakeside made $500 on $10000 of sales (5.0% margin). No sales were recorded for Riverside.",
    );
  });

  test("profit against budget gets its own row, green or red", () => {
    const withBudget = [
      { ...lakeside, budget: variance(150_000n, 50_000n, true) },
      { ...mall, budget: variance(250_000n, 300_000n, true) },
      downtown,
    ];
    const row = compareShops(withBudget, "July 2026", fmt).table.rows.find((r) => r.key === "budget")!;
    expect(row.label).toBe("Net profit vs budget");
    expect(row.cells[0]).toEqual({ value: "-$1000 (-66.7%)", tone: "bad" });
    expect(row.cells[1]).toEqual({ value: "+$500 (+20.0%)", tone: "good" });
    expect(row.cells[2]).toEqual({ value: "–" });
  });
});
