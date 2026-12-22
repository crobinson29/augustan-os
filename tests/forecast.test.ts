import { describe, expect, it } from "vitest";
import { shiftMonth } from "@/modules/finance/calculators";
import {
  budgetYears,
  cashForecast,
  cashLow,
  cashMonths,
  forecastAccounts,
  forecastAmounts,
  forecastMonths,
  forecastSummary,
  isNonCash,
  plAmount,
  readChange,
  type MonthTotals,
} from "@/modules/finance/forecast";
import type { AccountTotal } from "@/modules/finance/reports";

const income = (code: string, name: string, group: AccountTotal["group"], amount: bigint): AccountTotal =>
  amount >= 0n
    ? { code, name, type: "INCOME", group, column: null, debit: 0n, credit: amount }
    : { code, name, type: "INCOME", group, column: null, debit: -amount, credit: 0n };
const expense = (code: string, name: string, group: AccountTotal["group"], amount: bigint): AccountTotal => ({
  code,
  name,
  type: "EXPENSE",
  group,
  column: null,
  debit: amount,
  credit: 0n,
});

/** 24 months (Dec 2024 – Nov 2026): sales 1,000 a month in year one and 1,100 in year two (10% up), July double. */
function history(): MonthTotals[] {
  return Array.from({ length: 24 }, (_, i) => {
    const month = shiftMonth("2024-12", i);
    const base = i < 12 ? 100_000n : 110_000n;
    const sales = month.endsWith("-07") ? base * 2n : base;
    return {
      month,
      totals: [
        income("4000", "Sales", "REVENUE", sales),
        income("4900", "Discounts", "CONTRA_REVENUE", -sales / 20n),
        expense("5000", "Food", "COST_OF_SALES", (sales * 3n) / 10n),
        expense("6000", "Wages", "OPERATING_EXPENSE", (sales * 3n) / 10n),
        expense("6400", "Rent", "OPERATING_EXPENSE", 20_000n),
        ...(month.endsWith("-03") ? [expense("6600", "Insurance", "OPERATING_EXPENSE", 12_000n)] : []),
        expense("6900", "Depreciation", "OPERATING_EXPENSE", 5_000n),
      ],
    };
  });
}

const targets = forecastMonths("2026-12-20");

describe("forecastMonths and readChange", () => {
  it("starts with this month", () => {
    expect(targets[0]).toBe("2026-12");
    expect(targets.at(-1)).toBe("2027-11");
    expect(targets).toHaveLength(12);
  });
  it("reads percent changes", () => {
    expect(readChange("3", "Sales")).toEqual({ bps: 300 });
    expect(readChange("-2.5%", "Sales")).toEqual({ bps: -250 });
    expect(readChange("", "Sales")).toEqual({ bps: 0 });
    expect(readChange("lots", "Sales")).toHaveProperty("error");
    expect(readChange("-100", "Sales")).toHaveProperty("error");
  });
});

describe("forecastAccounts", () => {
  const rows = forecastAccounts(history(), targets);
  const byCode = (code: string) => rows.find((r) => r.code === code)!;

  it("forecasts sales by season, running 10% ahead of last year", () => {
    const sales = byCode("4000");
    expect(sales.method).toBe("seasonal");
    expect(sales.months[0]).toBe(121_000n); // Dec 2025 (110,000) × 1.10
    expect(sales.months[7]).toBe(242_000n); // July
    expect(sales.lastYear[0]).toBe(110_000n);
  });
  it("keeps discounts, food and labor at their share of sales", () => {
    expect(byCode("4900").method).toBe("share of sales");
    expect(byCode("4900").months[0]).toBe(-6_050n);
    expect(byCode("5000").months[0]).toBe(36_300n); // same share of net sales as before: 30% of gross 121,000
    expect(byCode("6000").months[7]).toBe(72_600n);
  });
  it("averages fixed costs over 12 months, spreading a yearly bill", () => {
    expect(byCode("6400").months).toEqual(targets.map(() => 20_000n));
    expect(byCode("6600").method).toBe("monthly average");
    expect(byCode("6600").months[0]).toBe(1_000n);
  });
  it("goes two years back for months more than a year ahead", () => {
    const year = Array.from({ length: 12 }, (_, i) => shiftMonth("2027-01", i));
    const sales = forecastAccounts(history(), year).find((r) => r.code === "4000")!;
    expect(sales.months[11]).toBe(133_100n); // Dec 2027: Dec 2026 isn't in yet, so Dec 2025 (110,000) × 1.10 × 1.10
    expect(sales.months[0]).toBe(121_000n); // Jan 2027 from Jan 2026
  });
  it("applies the assumptions", () => {
    const changed = forecastAccounts(history(), targets, { salesBps: 1000, foodBps: 500, laborBps: 0, otherBps: -1000 });
    const pick = (code: string) => changed.find((r) => r.code === code)!.months[0];
    expect(pick("4000")).toBe(133_100n);
    expect(pick("5000")).toBe(41_927n); // 126,445 × 30/95 = 39,930 × 1.05
    expect(pick("6400")).toBe(18_000n);
  });
  it("leaves out accounts with nothing in the last 12 months", () => {
    const old = history();
    old[0].totals = [...old[0].totals, expense("6700", "Old account", "OPERATING_EXPENSE", 9_999n)];
    expect(forecastAccounts(old, targets).some((r) => r.code === "6700")).toBe(false);
  });
  it("returns nothing without history", () => {
    expect(forecastAccounts([], targets)).toEqual([]);
  });
});

describe("forecastSummary and forecastAmounts", () => {
  const rows = forecastAccounts(history(), targets);
  it("adds up net sales, costs and profit per month", () => {
    const [dec] = forecastSummary(rows, targets);
    expect(dec.netSales).toBe(114_950n);
    expect(dec.costOfSales).toBe(36_300n);
    expect(dec.labor).toBe(36_300n);
    expect(dec.netProfit).toBe(114_950n - 36_300n - 36_300n - 20_000n - 1_000n - 5_000n);
    expect(dec.otherCosts).toBe(26_000n);
    expect(dec.lastYearNetSales).toBe(104_500n);
  });
  it("becomes one budget amount per account per month", () => {
    const amounts = forecastAmounts(rows, targets);
    expect(amounts).toHaveLength(rows.length * 12);
    expect(amounts.find((a) => a.code === "4000" && a.month === "2027-07")?.amount).toBe(242_000n);
  });
});

describe("cash forecast", () => {
  it("leaves out depreciation and adds other income back", () => {
    expect(isNonCash("Depreciation")).toBe(true);
    expect(isNonCash("Amortisation of franchise fee")).toBe(true);
    expect(isNonCash("Rent")).toBe(false);
    const rows = forecastAccounts(history(), targets);
    const [dec] = cashMonths(rows, targets);
    expect(dec.netSales).toBe(114_950n);
    expect(dec.cashCosts).toBe(36_300n + 36_300n + 20_000n + 1_000n);
  });
  it("shares months out by days, takes bills and invoices by due date", () => {
    const weeks = cashForecast({
      today: "2026-12-27",
      openingCash: 100_000n,
      weeks: 2,
      months: [
        { month: "2026-12", netSales: 31_000n, cashCosts: 15_500n },
        { month: "2027-01", netSales: 62_000n, cashCosts: 31_000n },
      ],
      bills: [{ due: "2026-12-01", amount: 5_000n }, { due: "2027-01-08", amount: 7_000n }, { due: "2027-03-01", amount: 1n }],
      invoices: [{ due: "2027-01-05", amount: 2_000n }],
    });
    // Week 1: Dec 28–Jan 3 = 4 December days (1,000 sales, 500 costs a day) + 3 January days (2,000 / 1,000).
    expect(weeks[0]).toMatchObject({ from: "2026-12-28", to: "2027-01-03", sales: 10_000n, costs: 5_000n, bills: 5_000n, invoices: 0n, net: 0n, closing: 100_000n });
    expect(weeks[1]).toMatchObject({ from: "2027-01-04", sales: 14_000n, costs: 7_000n, bills: 7_000n, invoices: 2_000n, net: 2_000n, closing: 102_000n });
  });
  it("takes loan principal in the week it's due (never moved forward like overdue bills)", () => {
    const weeks = cashForecast({
      today: "2026-12-01",
      openingCash: 10_000n,
      weeks: 2,
      months: [],
      bills: [],
      invoices: [],
      loans: [{ due: "2026-11-20", amount: 999n }, { due: "2026-12-05", amount: 1_800n }, { due: "2026-12-12", amount: 1_700n }],
    });
    expect(weeks.map((w) => [w.loans, w.closing])).toEqual([
      [1_800n, 8_200n],
      [1_700n, 6_500n],
    ]);
  });
  it("finds the lowest week and the first below zero", () => {
    const weeks = cashForecast({ today: "2026-12-01", openingCash: 1_000n, weeks: 3, months: [{ month: "2026-12", netSales: 0n, cashCosts: 3_100n }], bills: [], invoices: [] });
    expect(weeks.map((w) => w.closing)).toEqual([300n, -400n, -1_100n]);
    const low = cashLow(weeks);
    expect(low.lowest?.closing).toBe(-1_100n);
    expect(low.firstBelowZero?.from).toBe("2026-12-09");
  });
});

describe("plAmount", () => {
  it("shows income and costs as positive and discounts as negative", () => {
    expect(plAmount(income("4000", "Sales", "REVENUE", 500n))).toBe(500n);
    expect(plAmount(income("4900", "Discounts", "CONTRA_REVENUE", -50n))).toBe(-50n);
    expect(plAmount(expense("5000", "Food", "COST_OF_SALES", 70n))).toBe(70n);
  });
});

describe("budgetYears", () => {
  it("allows next year, and this year only in January", () => {
    expect(budgetYears("2026-12-20")).toEqual([2027]);
    expect(budgetYears("2027-01-10")).toEqual([2027, 2028]);
  });
});

describe("saved scenarios", () => {
  it("reads names and writes changes back as typed", async () => {
    const { readScenarioName, changeText, describeScenario, readChange } = await import("@/modules/finance/forecast");
    expect(readScenarioName("  Busy   summer ")).toEqual({ name: "Busy summer" });
    expect(readScenarioName(" ")).toEqual({ error: "Give the scenario a name." });
    expect("error" in readScenarioName("x".repeat(61))).toBe(true);
    for (const [bps, text] of [[300, "3"], [-250, "-2.5"], [0, ""], [5, "0.05"], [1210, "12.1"], [-10, "-0.1"]] as const) {
      expect(changeText(bps)).toBe(text);
      if (text) expect(readChange(text, "x")).toEqual({ bps });
    }
    expect(describeScenario({ salesBps: 300, foodBps: 0, laborBps: -250, otherBps: 0 })).toBe("Sales +3%, labor -2.5%");
    expect(describeScenario({ salesBps: 0, foodBps: 500, laborBps: 0, otherBps: 0 })).toBe("Food cost +5%");
    expect(describeScenario({ salesBps: 0, foodBps: 0, laborBps: 0, otherBps: 0 })).toBe("No changes");
  });
});
