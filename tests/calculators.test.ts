import { describe, expect, test } from "vitest";
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import {
  averagePerDay,
  breakEvenSales,
  cashRunway,
  comparisonPeriod,
  costBreakdown,
  daysInclusive,
  divRound,
  formatBps,
  isLaborCode,
  isWholeMonth,
  percentChange,
  previousPeriod,
  priorYearPeriod,
  ratioBps,
  scaleBy,
  seasonalForecast,
  shiftMonth,
  shopRatios,
  yearEarlier,
  trailingAverageForecast,
  whatIf,
} from "@/modules/finance/calculators";
import type { AccountTotal } from "@/modules/finance/reports";

const t = (code: string, type: AccountType, group: AccountGroup, debit: number, credit: number): AccountTotal => ({
  code,
  name: `Account ${code}`,
  type,
  group,
  column: "shopA",
  debit: BigInt(debit),
  credit: BigInt(credit),
});

/**
 * One shop's month, in cents, using the food & beverage franchise chart:
 * $1,000 sales; $250 food and packaging; $200 labor; $80 franchise fees (6% + 2%);
 * $26 card fees; $300 rent. Net profit = 1,000 − 250 − 200 − 80 − 26 − 300 = $144.
 */
const month = [
  t("4000", "INCOME", "REVENUE", 0, 100000),
  t("5000", "EXPENSE", "COST_OF_SALES", 20000, 0),
  t("5100", "EXPENSE", "COST_OF_SALES", 5000, 0),
  t("6000", "EXPENSE", "OPERATING_EXPENSE", 18000, 0),
  t("6050", "EXPENSE", "OPERATING_EXPENSE", 2000, 0),
  t("6100", "EXPENSE", "OPERATING_EXPENSE", 6000, 0),
  t("6110", "EXPENSE", "OPERATING_EXPENSE", 2000, 0),
  t("6300", "EXPENSE", "OPERATING_EXPENSE", 2600, 0),
  t("6200", "EXPENSE", "OPERATING_EXPENSE", 30000, 0),
];

describe("rounding helpers", () => {
  test("divRound rounds to the nearest whole number, halves away from zero", () => {
    expect(divRound(7n, 3n)).toBe(2n); // 2.33
    expect(divRound(5n, 2n)).toBe(3n); // 2.5
    expect(divRound(-5n, 2n)).toBe(-3n); // -2.5
    expect(divRound(-7n, 3n)).toBe(-2n); // -2.33
    expect(() => divRound(1n, 0n)).toThrow();
  });

  test("scaleBy changes an amount by a percentage", () => {
    expect(scaleBy(10000n, 500)).toBe(10500n); // +5%
    expect(scaleBy(999n, -1000)).toBe(899n); // −10% of $9.99 = $8.991 → $8.99
    expect(scaleBy(12345n, 0)).toBe(12345n);
  });
});

describe("percentages", () => {
  test("ratioBps gives a share in basis points, rounded", () => {
    expect(ratioBps(2500n, 10000n)).toBe(2500); // 25%
    expect(ratioBps(1n, 3n)).toBe(3333); // 33.33%
    expect(ratioBps(2n, 3n)).toBe(6667); // 66.67%
  });

  test("ratioBps refuses to divide by zero or negative sales", () => {
    expect(ratioBps(100n, 0n)).toBeNull();
    expect(ratioBps(100n, -5n)).toBeNull();
  });

  test("formatBps shows a percentage for screens", () => {
    expect(formatBps(2805)).toBe("28.1%");
    expect(formatBps(800)).toBe("8.0%");
    expect(formatBps(-250)).toBe("-2.5%");
    expect(formatBps(625, 2)).toBe("6.25%");
  });

  test("percentChange compares with the earlier number", () => {
    expect(percentChange(1250n, 1000n)).toBe(2500); // up 25%
    expect(percentChange(750n, 1000n)).toBe(-2500); // down 25%
    expect(percentChange(-50n, -100n)).toBe(5000); // a loss halving is an improvement
    expect(percentChange(100n, 0n)).toBeNull();
  });
});

describe("cost breakdown and shop ratios", () => {
  const costs = costBreakdown(month);

  test("sorts costs into the right buckets", () => {
    expect(costs.netSales).toBe(100000n);
    expect(costs.costOfSales).toBe(25000n); // food + packaging
    expect(costs.labor).toBe(20000n); // wages + payroll tax
    expect(costs.franchiseFees).toBe(8000n); // royalty + brand fund
    expect(costs.variableCosts).toBe(35600n); // cost of sales + franchise fees + card fees
    expect(costs.fixedCosts).toBe(50000n); // labor + rent
    expect(costs.netProfit).toBe(14400n);
  });

  test("variable and fixed costs add up to all costs", () => {
    expect(costs.netSales - costs.variableCosts - costs.fixedCosts).toBe(costs.netProfit);
  });

  test("works out the standard ratios", () => {
    expect(shopRatios(costs)).toEqual({
      foodCostBps: 2500, // 25%
      laborBps: 2000, // 20%
      primeCostBps: 4500, // 45%
      franchiseFeesBps: 800, // 8%, matching 6% + 2%
      netMarginBps: 1440, // 14.4%
    });
  });

  test("refunds and discounts reduce net sales before ratios are worked out", () => {
    const withRefunds = costBreakdown([...month, t("4900", "INCOME", "CONTRA_REVENUE", 20000, 0)]);
    expect(withRefunds.netSales).toBe(80000n);
    expect(shopRatios(withRefunds).foodCostBps).toBe(3125); // 250 ÷ 800
  });

  test("ratios are empty, not zero, when there are no sales", () => {
    const ratios = shopRatios(costBreakdown([t("6200", "EXPENSE", "OPERATING_EXPENSE", 30000, 0)]));
    expect(ratios.foodCostBps).toBeNull();
    expect(ratios.primeCostBps).toBeNull();
  });

  test("labor means accounts 6000 to 6099 only", () => {
    expect(isLaborCode("6000")).toBe(true);
    expect(isLaborCode("6060")).toBe(true);
    expect(isLaborCode("6100")).toBe(false); // royalties
    expect(isLaborCode("5999")).toBe(false);
  });
});

describe("break-even", () => {
  test("finds the sales where profit is zero, rounded up to the cent", () => {
    // 50,000 × 100,000 ÷ (100,000 − 35,600) = 77,639.75 → 77,640
    const breakEven = breakEvenSales(costBreakdown(month));
    expect(breakEven).toBe(77640n);
    // Check: at that level of sales, profit is zero or a fraction of a cent above.
    const profit = breakEven! - (breakEven! * 35600n) / 100000n - 50000n;
    expect(profit >= 0n && profit < 100n).toBe(true);
  });

  test("is zero when there are no fixed costs", () => {
    expect(breakEvenSales({ netSales: 1000n, variableCosts: 400n, fixedCosts: 0n })).toBe(0n);
  });

  test("is empty when it can't be worked out", () => {
    expect(breakEvenSales({ netSales: 0n, variableCosts: 0n, fixedCosts: 500n })).toBeNull();
    // Variable costs eat every dollar of sales: selling more never helps.
    expect(breakEvenSales({ netSales: 1000n, variableCosts: 1000n, fixedCosts: 500n })).toBeNull();
  });
});

describe("daily averages", () => {
  test("counts both the first and last day", () => {
    expect(daysInclusive("2026-11-01", "2026-11-30")).toBe(30);
    expect(daysInclusive("2028-02-01", "2028-02-29")).toBe(29); // leap year
    expect(daysInclusive("2026-11-05", "2026-11-05")).toBe(1);
  });

  test("refuses periods that end before they start, or bad dates", () => {
    expect(daysInclusive("2026-11-30", "2026-11-01")).toBeNull();
    expect(daysInclusive("not a date", "2026-11-01")).toBeNull();
  });

  test("spreads an amount evenly over the days", () => {
    expect(averagePerDay(3000000n, "2026-11-01", "2026-11-30")).toBe(100000n); // $30,000 → $1,000/day
    expect(averagePerDay(100n, "2026-11-01", "2026-11-03")).toBe(33n); // $1.00 over 3 days
  });
});

describe("periods", () => {
  test("recognises a whole calendar month", () => {
    expect(isWholeMonth("2026-11-01", "2026-11-30")).toBe(true);
    expect(isWholeMonth("2028-02-01", "2028-02-29")).toBe(true); // leap year
    expect(isWholeMonth("2026-11-01", "2026-11-29")).toBe(false);
    expect(isWholeMonth("2026-11-02", "2026-11-30")).toBe(false);
    expect(isWholeMonth("2026-11-01", "2026-12-31")).toBe(false);
  });

  test("compares a whole month with the whole month before", () => {
    expect(previousPeriod("2026-11-01", "2026-11-30")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(previousPeriod("2026-03-01", "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(previousPeriod("2026-01-01", "2026-01-31")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });

  test("compares any other period with the same number of days just before", () => {
    expect(previousPeriod("2026-12-01", "2026-12-18")).toEqual({ from: "2026-11-13", to: "2026-11-30" });
    expect(previousPeriod("2026-11-15", "2026-11-15")).toEqual({ from: "2026-11-14", to: "2026-11-14" });
    expect(previousPeriod("2026-11-30", "2026-11-01")).toBeNull();
  });
});

describe("comparing only with recorded days", () => {
  // The demo's books start with opening balances on 2025-11-30.
  const start = "2025-11-30";

  test("compares when the books cover the whole earlier period", () => {
    expect(comparisonPeriod("2026-11-01", "2026-11-30", start)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(comparisonPeriod("2026-12-01", "2026-12-18", start)).toEqual({ from: "2026-11-13", to: "2026-11-30" });
    // Starting exactly on the first day counts.
    expect(comparisonPeriod("2025-12-01", "2025-12-01", start)).toEqual({ from: "2025-11-30", to: "2025-11-30" });
  });

  test("no comparison when the earlier period starts before the books do", () => {
    // "2026 so far" against the same number of days in 2025: almost all before the books.
    expect(comparisonPeriod("2026-01-01", "2026-12-18", start)).toBeNull();
    // The first whole month has no whole month before it.
    expect(comparisonPeriod("2025-12-01", "2025-12-31", start)).toBeNull();
  });

  test("no comparison without any entries, or for an invalid period", () => {
    expect(comparisonPeriod("2026-11-01", "2026-11-30", null)).toBeNull();
    expect(comparisonPeriod("2026-11-30", "2026-11-01", start)).toBeNull();
  });
});

describe("comparing with last year", () => {
  // The demo's books start with opening balances on 2024-11-30.
  const start = "2024-11-30";

  test("the same day a year earlier, keeping a month's last day the last day", () => {
    expect(yearEarlier("2026-07-15")).toBe("2025-07-15");
    expect(yearEarlier("2025-02-28")).toBe("2024-02-29");
    expect(yearEarlier("2024-02-29")).toBe("2023-02-28");
    expect(yearEarlier("2026-01-01")).toBe("2025-01-01");
    expect(yearEarlier("not a day")).toBeNull();
  });

  test("a whole month is compared with the same whole month last year", () => {
    expect(priorYearPeriod("2026-07-01", "2026-07-31", start)).toEqual({ from: "2025-07-01", to: "2025-07-31" });
    expect(priorYearPeriod("2025-02-01", "2025-02-28", "2020-01-01")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  });

  test("any other period is compared with the same days last year", () => {
    expect(priorYearPeriod("2026-12-01", "2026-12-18", start)).toEqual({ from: "2025-12-01", to: "2025-12-18" });
    expect(priorYearPeriod("2026-01-01", "2026-11-30", start)).toEqual({ from: "2025-01-01", to: "2025-11-30" });
  });

  test("nothing to compare when the books don't reach back a year", () => {
    expect(priorYearPeriod("2025-11-01", "2025-11-30", start)).toBeNull();
    // Starting exactly on the first day counts.
    expect(priorYearPeriod("2025-11-30", "2025-12-31", start)).toEqual({ from: "2024-11-30", to: "2024-12-31" });
    expect(priorYearPeriod("2026-07-01", "2026-07-31", null)).toBeNull();
    expect(priorYearPeriod("2026-07-31", "2026-07-01", start)).toBeNull();
  });
});

describe("cash runway", () => {
  test("months of cash left at the average monthly burn", () => {
    // Average loss $2,000/month; $12,000 in the bank → 6 months.
    expect(cashRunway(1200000n, [-100000n, -200000n, -300000n])).toEqual({ burnPerMonth: 200000n, months: 6 });
  });

  test("rounds down to one decimal, never sounding better than it is", () => {
    // $10,000 ÷ $3,000/month = 3.33 → 3.3
    expect(cashRunway(1000000n, [-300000n]).months).toBe(3.3);
  });

  test("no runway figure when cash is going up or there is no history", () => {
    expect(cashRunway(1000000n, [100000n, -50000n])).toEqual({ burnPerMonth: 0n, months: null });
    expect(cashRunway(1000000n, [])).toEqual({ burnPerMonth: 0n, months: null });
  });

  test("zero months when cash has already run out", () => {
    expect(cashRunway(0n, [-100000n]).months).toBe(0);
  });
});

describe("forecast", () => {
  test("repeats the average of the last few months", () => {
    // Average of 200, 300, 600 = 366.67 → 367
    expect(trailingAverageForecast([100n, 200n, 300n, 600n], 3, 2)).toEqual([367n, 367n]);
  });

  test("uses all the history when there is less than the window", () => {
    expect(trailingAverageForecast([100n, 300n], 6, 1)).toEqual([200n]);
  });

  test("gives nothing without history", () => {
    expect(trailingAverageForecast([], 3, 2)).toEqual([]);
    expect(trailingAverageForecast([100n], 3, 0)).toEqual([]);
  });
});

describe("seasonal forecast", () => {
  const months = (start: string, values: number[]) =>
    values.map((v, i) => ({ month: shiftMonth(start, i), value: BigInt(v) }));

  test("shiftMonth moves across years", () => {
    expect(shiftMonth("2026-12", -12)).toBe("2025-12");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 2)).toBe("2027-01");
  });

  test("last year's month scaled by how the business is running against last year", () => {
    // Sep–Nov 2025: 100, 80, 60 (sum 240). Sep–Nov 2026: 110, 88, 66 (sum 264) → 10% ahead.
    const history = [
      ...months("2025-09", [100, 80, 60, 50, 40, 45, 70, 90, 120, 160, 170, 150]),
      ...months("2026-09", [110, 88, 66]),
    ];
    const f = seasonalForecast(history, ["2026-12", "2027-01"]);
    expect(f.trendBps).toBe(11000);
    expect(f.months).toEqual([
      { month: "2026-12", value: 55n, lastYear: 50n, basis: "trend" }, // 50 × 1.10
      { month: "2027-01", value: 44n, lastYear: 40n, basis: "trend" }, // 40 × 1.10
    ]);
  });

  test("with only one year of history, uses last year's month as it was", () => {
    const history = months("2025-12", [79, 65, 71, 105, 130, 176, 223, 252, 231, 155, 121, 89]);
    const f = seasonalForecast(history, ["2026-12", "2027-01", "2027-02"]);
    expect(f.trendBps).toBeNull();
    expect(f.months.map((m) => [m.value, m.basis])).toEqual([
      [79n, "last_year"],
      [65n, "last_year"],
      [71n, "last_year"],
    ]);
  });

  test("falls back to the recent average without last year's month", () => {
    const f = seasonalForecast(months("2026-09", [90, 120, 150]), ["2026-12"]);
    expect(f.months).toEqual([{ month: "2026-12", value: 120n, lastYear: null, basis: "average" }]);
  });

  test("months with nothing recorded count as no data", () => {
    const history = [...months("2025-12", [0]), ...months("2026-09", [90, 120, 150])];
    expect(seasonalForecast(history, ["2026-12"]).months[0].basis).toBe("average");
    expect(seasonalForecast([], ["2026-12"])).toEqual({ months: [], trendBps: null });
  });
});

describe("what if", () => {
  const base = costBreakdown(month); // sales 100,000; profit 14,400

  test("no changes gives back the same profit", () => {
    const result = whatIf(base, {});
    expect(result.profit).toBe(14400n);
    expect(result.profitChange).toBe(0n);
  });

  test("raising prices raises sales and the fees charged on sales, not food costs", () => {
    // Sales 110,000; food 25,000; fees 10,600 → 11,660; fixed 50,000.
    const result = whatIf(base, { priceBps: 1000 });
    expect(result.netSales).toBe(110000n);
    expect(result.variableCosts).toBe(36660n);
    expect(result.profit).toBe(23340n);
    expect(result.profitChange).toBe(8940n);
  });

  test("fewer customers lowers sales, food costs and fees together", () => {
    // Sales 90,000; food 22,500; fees 9,540 → profit 7,960.
    const result = whatIf(base, { volumeBps: -1000 });
    expect(result.netSales).toBe(90000n);
    expect(result.variableCosts).toBe(32040n);
    expect(result.profit).toBe(7960n);
    expect(result.profitChange).toBe(-6440n);
  });

  test("ingredient and fixed cost changes", () => {
    expect(whatIf(base, { variableCostBps: 800 }).profitChange).toBe(-2000n); // food 25,000 → 27,000
    expect(whatIf(base, { fixedCostBps: 500 }).profitChange).toBe(-2500n); // fixed 50,000 → 52,500
  });
});
