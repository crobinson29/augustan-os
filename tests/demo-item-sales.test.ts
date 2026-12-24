import { describe, expect, test } from "vitest";
import { demoItemSales, demoMenu } from "../prisma/demo-item-sales";
import { demoRecipes } from "../prisma/demo-inventory";

describe("demo item sales", () => {
  test("shares add up to 100% and recipes exist", () => {
    expect(demoMenu.reduce((t, m) => t + m.shareBp, 0)).toBe(10_000);
    for (const m of demoMenu) if (m.recipe) expect(demoRecipes.some((r) => r.key === m.recipe)).toBe(true);
  });
  test("a $1,000 day", () => {
    const s = demoItemSales(100_000n);
    // Single cones: 38% of $1,000 = $380 at $4.25 → 89 cones.
    expect(s.find((x) => x.posItemId === "demo-single-cone")).toEqual({ posItemId: "demo-single-cone", name: "Single Cone", quantityMilli: 89_000n, netCents: 37_825n });
    const total = s.reduce((t, x) => t + x.netCents, 0n);
    expect(total > 99_000n && total < 101_000n).toBe(true);
  });
  test("nothing on a day without sales; same every time", () => {
    expect(demoItemSales(0n)).toEqual([]);
    expect(demoItemSales(54_321n)).toEqual(demoItemSales(54_321n));
  });
});
