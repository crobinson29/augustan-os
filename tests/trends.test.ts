import { describe, expect, test } from "vitest";
import type { CostBreakdown } from "@/modules/finance/calculators";
import {
  costLineTrends,
  findTrends,
  median,
  ratioTrends,
  salesTrends,
  sortTrends,
  trendsAnswer,
  type Trend,
  type TrendGroup,
} from "@/modules/finance/trends";

const fmt = (cents: bigint) => `$${(Number(cents) / 100).toFixed(2)}`;

/** A period's numbers from dollars: sales, food, labor and other costs. */
function costs(sales: number, food: number, labor: number, other = 0): CostBreakdown {
  const c = (d: number) => BigInt(Math.round(d * 100));
  return {
    netSales: c(sales),
    costOfSales: c(food),
    labor: c(labor),
    franchiseFees: 0n,
    variableCosts: c(food),
    fixedCosts: c(labor + other),
    netProfit: c(sales - food - labor - other),
  };
}

/**
 * A shop (or the business) over 12 months: every month the same, this year's numbers
 * against last year's. `lastThree` replaces this year's last 3 months.
 */
function group(
  id: string | null,
  name: string,
  now: [number, number, number, number?],
  then: [number, number, number, number?],
  lastThree?: [number, number, number, number?],
): TrendGroup {
  const months = Array.from({ length: 12 }, (_, i) => ({
    label: `M${i + 1}`,
    now: i >= 9 && lastThree ? costs(...lastThree) : costs(...now),
    then: costs(...then),
  }));
  const total = (side: "now" | "then") =>
    months.reduce(
      (t, m) => ({
        netSales: t.netSales + m[side].netSales,
        costOfSales: t.costOfSales + m[side].costOfSales,
        labor: t.labor + m[side].labor,
        franchiseFees: 0n,
        variableCosts: t.variableCosts + m[side].variableCosts,
        fixedCosts: t.fixedCosts + m[side].fixedCosts,
        netProfit: t.netProfit + m[side].netProfit,
      }),
      costs(0, 0, 0),
    );
  return { id, name, now: total("now"), then: total("then"), months };
}

const titles = (trends: readonly Trend[]) => trends.map((t) => t.title);

describe("the middle value", () => {
  test("odd and even counts", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("sales against last year", () => {
  test("the business growing or falling 2% or more is said", () => {
    const up = group(null, "All shops", [10_800, 0, 0], [10_000, 0, 0]);
    expect(salesTrends(up, [], fmt)).toMatchObject([{ direction: "better", title: "All shops' sales grew 8.0% on last year", change: "+8.0%" }]);
    const down = group(null, "All shops", [9_700, 0, 0], [10_000, 0, 0]);
    expect(salesTrends(down, [], fmt)[0]).toMatchObject({ direction: "worse", change: "−3.0%", amount: 360_000n });
    const flat = group(null, "All shops", [10_100, 0, 0], [10_000, 0, 0]);
    expect(salesTrends(flat, [], fmt)).toEqual([]);
  });

  test("a shop that falls, or grows 5 points slower than the business, is worth addressing", () => {
    const shops = [
      group("1", "Downtown", [11_000, 0, 0], [10_000, 0, 0]),
      group("2", "Riverside", [10_100, 0, 0], [10_000, 0, 0]), // +1% while the business grew
      group("3", "Mall", [9_600, 0, 0], [10_000, 0, 0]), // −4%
      group("4", "Lakeside", [12_400, 0, 0], [10_000, 0, 0]), // +24%: grew fastest
    ];
    const whole = group(null, "All shops", [43_100, 0, 0], [40_000, 0, 0]); // +7.75%
    const found = salesTrends(whole, shops, fmt);
    expect(titles(found)).toEqual([
      "Sales grew 7.8% on last year",
      "Riverside's sales are falling behind",
      "Mall's sales fell 4.0% on last year",
      "Lakeside's sales grew fastest",
    ]);
    // Riverside's shortfall: last year's sales × (7.75% − 1%).
    expect(found[1].amount).toBe(8_100_00n);
    expect(found[1].detail).toContain("+1.0%");
  });

  test("growth slowing down in the last 3 months is worth addressing", () => {
    const whole = group(null, "All shops", [10_800, 0, 0], [10_000, 0, 0], [10_000, 0, 0]);
    const slowed = salesTrends(whole, [], fmt).find((t) => t.source.kind === "group" && t.source.metric === "momentum");
    expect(slowed).toMatchObject({
      direction: "worse",
      title: "Sales growth slowed in the last 3 months",
      change: "+0.0% lately",
    });
    expect(slowed!.detail).toContain("M10–M12");
  });

  test("a short period doesn't look at the last 3 months", () => {
    const whole = group(null, "All shops", [10_800, 0, 0], [10_000, 0, 0], [10_000, 0, 0]);
    const short = { ...whole, months: whole.months.slice(-5) };
    expect(salesTrends(short, [], fmt).some((t) => t.source.kind === "group" && t.source.metric === "momentum")).toBe(false);
  });
});

describe("cost ratios against last year", () => {
  test("a shop whose labor rose while the others fell is said, the others aren't", () => {
    const shops = [
      group("1", "Downtown", [10_000, 2_800, 3_050], [10_000, 2_800, 3_200]), // −1.5 pts
      group("2", "Riverside", [10_000, 2_800, 3_050], [10_000, 2_800, 3_200]), // −1.5 pts
      group("3", "Mall", [10_000, 2_800, 3_100], [10_000, 2_800, 3_200]), // −1.0 pt
      group("4", "Lakeside", [10_000, 2_800, 3_900], [10_000, 2_800, 3_600]), // +3.0 pts
    ];
    const whole = group(null, "All shops", [40_000, 11_200, 13_100], [40_000, 11_200, 13_200]);
    const found = ratioTrends(whole, shops, fmt);
    expect(titles(found)).toEqual(["Labor at Lakeside is up 3.0 points"]);
    expect(found[0]).toMatchObject({ direction: "worse", change: "+3.0 pts", amount: 3_600_00n });
    expect(found[0].detail).toBe(
      "39.0% of sales against 36.0% in the same months last year. Higher than last year in 12 of 12 months. That's about $3600.00 more than last year's rate would have cost.",
    );
  });

  test("news that's true of every shop is said once, for the business", () => {
    const shop = (id: string) => group(id, id, [10_000, 2_800, 3_000], [10_000, 2_800, 3_200]);
    const whole = group(null, "All shops", [40_000, 11_200, 12_000], [40_000, 11_200, 12_800]);
    const found = ratioTrends(whole, [shop("1"), shop("2"), shop("3")], fmt);
    expect(titles(found)).toEqual(["Labor is down 2.0 points", "Net margin is up 2.0 points"]);
    expect(found.map((t) => t.direction)).toEqual(["better", "better"]);
  });

  test("prime cost is said only when food and labor aren't", () => {
    // Food and labor each up 0.6 points: neither counts alone, but prime cost is up 1.2.
    const whole = group(null, "Lakeside", [10_000, 2_860, 3_060], [10_000, 2_800, 3_000]);
    expect(titles(ratioTrends(whole, [], fmt))).toEqual(["Prime cost at Lakeside is up 1.2 points", "Net margin at Lakeside is down 1.2 points"]);
    const labor = group(null, "Lakeside", [10_000, 2_800, 3_200], [10_000, 2_800, 3_000]);
    expect(titles(ratioTrends(labor, [], fmt))).toEqual(["Labor at Lakeside is up 2.0 points", "Net margin at Lakeside is down 2.0 points"]);
  });

  test("moves under 1 point aren't trends", () => {
    const whole = group(null, "All shops", [10_000, 2_840, 3_040], [10_000, 2_800, 3_000]); // +0.4, +0.4, prime +0.8
    expect(ratioTrends(whole, [], fmt)).toEqual([]);
  });
});

describe("cost lines against last year", () => {
  const line = (name: string, now: number, then: number) => ({ code: "6500", name, now: BigInt(now * 100), then: BigInt(then * 100) });

  test("a line growing much faster than sales, or new, is worth addressing", () => {
    const found = costLineTrends([line("Repairs", 4_350, 3_000), line("Software", 1_500, 0)], 800, fmt);
    expect(found).toMatchObject([
      { direction: "worse", title: "Repairs is up 45.0%", change: "+45.0%", amount: 1_350_00n },
      { direction: "worse", title: "New cost: Software", amount: 1_500_00n },
    ]);
    expect(found[0].detail).toContain("while sales changed +8.0%");
  });

  test("small changes, and growth close to sales growth, aren't", () => {
    expect(costLineTrends([line("Supplies", 900, 400)], 800, fmt)).toEqual([]); // only $500 more
    expect(costLineTrends([line("Utilities", 11_500, 10_000)], 800, fmt)).toEqual([]); // +15%, 7 points faster
    expect(costLineTrends([line("Rent", 22_000, 20_000)], 800, fmt)).toEqual([]); // +10%
  });

  test("a line that fell 15% or more is going well", () => {
    expect(costLineTrends([line("Interest", 8_000, 10_000)], 800, fmt)).toMatchObject([{ direction: "better", title: "Interest is down 20.0%", amount: 2_000_00n }]);
  });
});

describe("putting it together", () => {
  const t = (direction: Trend["direction"], title: string, amount: bigint): Trend => ({
    direction,
    title,
    detail: "",
    change: "",
    amount,
    source: { kind: "account", code: "6500" },
  });

  test("what's worth addressing comes first, biggest first, then what's going well", () => {
    const sorted = sortTrends([t("better", "B small", 1n), t("worse", "W small", 5n), t("better", "B big", 9n), t("worse", "W big", 7n)]);
    expect(titles(sorted)).toEqual(["W big", "W small", "B big", "B small"]);
  });

  test("the answer names up to three of each", () => {
    const trends = [t("worse", "Labor at Lakeside is up 3.0 points", 3n), t("better", "Sales grew 8.0% on last year", 2n)];
    expect(trendsAnswer(trends, "Last 12 months")).toBe(
      "Compared with the same months last year (last 12 months): worth addressing: labor at Lakeside is up 3.0 points. Going well: sales grew 8.0% on last year.",
    );
    const many = ["A", "B", "C", "D", "E"].map((x) => t("worse", `Sales at ${x}`, 1n));
    expect(trendsAnswer(many, "July 2026")).toBe(
      "Compared with the same months last year (July 2026): worth addressing: sales at A; sales at B; sales at C, and 2 more.",
    );
    // Shop names keep their capital.
    expect(trendsAnswer([t("better", "Mall's sales grew fastest", 1n)], "Q3")).toContain("Going well: Mall's sales grew fastest.");
    expect(trendsAnswer([t("better", "Interest is down 20.0%", 1n)], "Q3")).toContain("nothing is getting worse.");
    expect(trendsAnswer([], "Last 12 months")).toBe(
      "Compared with the same months last year, nothing has moved much in last 12 months: sales, food cost, labor and the other costs are all close to last year.",
    );
  });

  test("findTrends uses the business's sales growth for the cost lines", () => {
    const whole = group(null, "All shops", [10_800, 2_800, 3_000], [10_000, 2_800, 3_000]);
    const found = findTrends({ whole, shops: [], lines: [{ code: "6500", name: "Repairs", now: 400_000n, then: 300_000n }] }, fmt);
    // Repairs +33% against sales +8%: counts.
    expect(found.some((x) => x.title === "Repairs is up 33.3%")).toBe(true);
    expect(found[0].direction).toBe("worse");
  });
});
