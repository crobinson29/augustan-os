import { describe, expect, test } from "vitest";
import {
  attentionAnswer,
  feeFindings,
  monthFindings,
  shopFindings,
  sortFindings,
  type Finding,
} from "@/modules/finance/attention";
import type { CostBreakdown } from "@/modules/finance/calculators";
import type { FeeCheckRow } from "@/modules/finance/fee-check";

// Whole dollars are enough for reading the sentences.
const fmt = (cents: bigint) => `$${cents / 100n}`;
const d = (dollars: number) => BigInt(dollars) * 100n;

/** Costs from dollar amounts: sales, food, labor. The rest doesn't matter here. */
function costs(sales: number, food: number, labor: number): CostBreakdown {
  return {
    netSales: d(sales),
    costOfSales: d(food),
    labor: d(labor),
    franchiseFees: 0n,
    variableCosts: d(food),
    fixedCosts: d(labor),
    netProfit: d(sales - food - labor),
  };
}

/** A shop's fee check: sales, then royalty and brand fund recorded (6% and 2% due). */
function fees(name: string, sales: number, royalty: number, fund: number): FeeCheckRow {
  return {
    locationId: name,
    locationName: name,
    netSales: d(sales),
    royaltyExpected: d((sales * 6) / 100),
    royaltyRecorded: d(royalty),
    brandFundExpected: d((sales * 2) / 100),
    brandFundRecorded: d(fund),
  };
}

describe("franchise fees recorded short", () => {
  test("a missing royalty is named on its own", () => {
    const found = feeFindings([{ month: "2026-07", label: "July 2026", rows: [fees("Downtown", 50_000, 3_000, 1_000), fees("Riverside", 50_000, 0, 1_000)] }], fmt);
    expect(found).toEqual([
      {
        severity: "bad",
        title: "Riverside's July 2026 royalty was not recorded",
        detail: "$3000 is missing: nothing was recorded against $3000 due on $50000 of sales.",
        amount: d(3_000),
        source: { kind: "fees", month: "2026-07" },
      },
    ]);
  });

  test("both fees short, and part payments", () => {
    const [both] = feeFindings([{ month: "2026-03", label: "March 2026", rows: [fees("Mall", 10_000, 0, 0)] }], fmt);
    expect(both.title).toBe("Mall's March 2026 franchise fees were not recorded");
    expect(both.amount).toBe(d(800));
    const [part] = feeFindings([{ month: "2026-03", label: "March 2026", rows: [fees("Mall", 10_000, 300, 200)] }], fmt);
    expect(part.title).toBe("Mall's March 2026 royalty is short");
    expect(part.detail).toBe("$300 is missing: $300 was recorded against $600 due on $10000 of sales.");
  });

  test("rounding gaps and fees paid in full are not problems", () => {
    const rows = [
      fees("Downtown", 50_000, 3_000, 1_000),
      { ...fees("Lakeside", 50_000, 3_000, 1_000), royaltyRecorded: d(3_000) - 99n }, // 99 cents short
      fees("Quiet", 0, 0, 0),
    ];
    expect(feeFindings([{ month: "2026-07", label: "July 2026", rows }], fmt)).toEqual([]);
  });
});

describe("a shop's costs well above the others", () => {
  const shops = [
    { id: "s1", name: "Downtown", costs: costs(40_000, 11_200, 12_000) }, // labor 30%
    { id: "s2", name: "Riverside", costs: costs(30_000, 8_400, 9_000) }, // 30%
    { id: "s4", name: "Lakeside", costs: costs(20_000, 5_600, 7_800) }, // 39%
  ];

  test("high labor, with what the gap cost", () => {
    expect(shopFindings(shops, fmt)).toEqual([
      {
        severity: "warn",
        title: "Lakeside's labor is high",
        detail: "Labor was 39.0% of sales at Lakeside against 30.0% at the other shops, about $1800 more.",
        amount: d(1_800),
        source: { kind: "shop", shopId: "s4", account: "labor" },
      },
    ]);
  });

  test("high food cost too, and nothing when shops are close", () => {
    const foodHeavy = [...shops.slice(0, 2), { id: "s3", name: "Mall", costs: costs(20_000, 6_400, 6_000) }]; // food 32% vs 28%
    expect(shopFindings(foodHeavy, fmt).map((f) => f.title)).toEqual(["Mall's food cost is high"]);
    const close = [...shops.slice(0, 2), { id: "s3", name: "Mall", costs: costs(20_000, 6_100, 6_500) }]; // 30.5%, 32.5%
    expect(shopFindings(close, fmt)).toEqual([]);
  });

  test("needs two shops with sales", () => {
    expect(shopFindings([shops[2]], fmt)).toEqual([]);
    expect(shopFindings([shops[2], { id: "s9", name: "Closed", costs: costs(0, 0, 500) }], fmt)).toEqual([]);
  });
});

describe("a month whose food cost jumped", () => {
  const month = (m: string, label: string, sales: number, food: number) => ({ month: m, label, costs: costs(sales, food, 0) });
  const months = [
    month("2026-06", "June 2026", 100_000, 28_000),
    month("2026-07", "July 2026", 120_000, 33_600), // 28%
    month("2026-08", "August 2026", 110_000, 35_640), // 32.4%
    month("2026-09", "September 2026", 80_000, 22_640), // 28.3%
  ];

  test("compared with the middle month, with what it cost", () => {
    expect(monthFindings(months, fmt)).toEqual([
      {
        severity: "warn",
        title: "Food cost jumped in August 2026",
        detail: "Food cost was 32.4% of sales in August 2026 against 28.1% in a usual month, about $4675 more.",
        amount: d(4_675),
        source: { kind: "month", month: "2026-08" },
      },
    ]);
  });

  test("steady months, too few months, or months without sales", () => {
    expect(monthFindings([months[0], months[1], months[3]], fmt)).toEqual([]);
    expect(monthFindings(months.slice(1, 3), fmt)).toEqual([]);
    expect(monthFindings([...months.slice(0, 2), month("2026-10", "October 2026", 0, 500)], fmt)).toEqual([]);
  });
});

describe("the answer", () => {
  const warn = (title: string, amount: number): Finding => ({ severity: "warn", title, detail: "Detail.", amount: d(amount), source: { kind: "month", month: "2026-08" } });
  const bad = (title: string, amount: number): Finding => ({ severity: "bad", title, detail: "Detail.", amount: d(amount), source: { kind: "fees", month: "2026-07" } });

  test("missing money first, then the biggest amounts", () => {
    const sorted = sortFindings([warn("Small", 100), bad("Missing", 50), warn("Big", 9_000)]);
    expect(sorted.map((f) => f.title)).toEqual(["Missing", "Big", "Small"]);
  });

  test("a numbered list, or nothing stands out", () => {
    expect(attentionAnswer([bad("Riverside's July 2026 royalty was not recorded", 50), warn("Food cost jumped in August 2026", 9)], "Last 12 months")).toBe(
      "2 things need attention in the last 12 months:\n1. Riverside's July 2026 royalty was not recorded. Detail.\n2. Food cost jumped in August 2026. Detail.",
    );
    expect(attentionAnswer([warn("One", 1)], "July 2026")).toBe("One thing needs attention in July 2026:\n1. One. Detail.");
    expect(attentionAnswer([], "July 2026")).toMatch(/^Nothing stands out in July 2026: franchise fees are recorded in full/);
  });
});
