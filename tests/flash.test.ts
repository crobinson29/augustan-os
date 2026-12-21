import { describe, expect, it } from "vitest";
import {
  addDays,
  budgetToDay,
  earliestNeeded,
  flashNotes,
  flashPeriods,
  flashReport,
  flashTrend,
  isDay,
  weekStart,
  type Daily,
  type DayFigures,
} from "@/modules/finance/flash";

const fig = (netSales: number, extra: Partial<DayFigures> = {}): DayFigures => ({
  netSales: BigInt(netSales),
  discounts: 0n,
  tips: 0n,
  overShort: 0n,
  ...extra,
});

describe("dates", () => {
  it("adds days and checks them", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("2026-12-19")).toBe(true);
  });
  it("starts weeks on Monday", () => {
    expect(weekStart("2026-12-19")).toBe("2026-12-14"); // Saturday → Monday
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
    expect(weekStart("2026-12-20")).toBe("2026-12-14"); // Sunday
  });
  it("compares the same weekday a year earlier and the same dates for the month", () => {
    const p = flashPeriods("2026-12-19");
    expect(p.lastWeek).toBe("2026-12-12");
    expect(p.lastYear).toBe("2025-12-20"); // also a Saturday
    expect(p.weekLastYear).toEqual({ from: "2025-12-15", to: "2025-12-20" });
    expect(p.monthLastYear).toEqual({ from: "2025-12-01", to: "2025-12-19" });
    expect(earliestNeeded(p)).toBe("2025-12-01");
  });
});

describe("budgetToDay", () => {
  it("shares a month's budget by days, to the cent", () => {
    expect(budgetToDay(310000n, "2026-12", 1)).toBe(10000n);
    expect(budgetToDay(100000n, "2026-02", 14)).toBe(50000n);
    expect(budgetToDay(100n, "2026-12", 1)).toBe(3n);
  });
});

describe("flashReport", () => {
  const day = "2026-12-19";
  const daily: Daily = new Map([
    ["n", new Map([
      [day, fig(120000, { discounts: 500n, tips: 3000n, overShort: 2500n })],
      ["2026-12-12", fig(100000)],
      ["2025-12-20", fig(80000)],
      ["2026-12-14", fig(50000)],
      ["2025-12-15", fig(40000)],
      ["2026-12-01", fig(70000)],
      ["2025-12-01", fig(60000)],
    ])],
    ["l", new Map([["2026-12-12", fig(30000)]])],
  ]);
  const report = flashReport({
    day,
    shops: [{ id: "n", name: "North" }, { id: "l", name: "Lake" }],
    daily,
    orders: new Map([["n", new Map([[day, 100]])]]),
    monthBudget: new Map([["n", 3100000n]]),
  });
  const north = report.rows[0];
  const lake = report.rows[1];

  it("compares a shop with last week, last year and its budget", () => {
    expect(north.netSales).toBe(120000n);
    expect(north.vsLastWeekBps).toBe(2000);
    expect(north.vsLastYearBps).toBe(5000);
    expect(north.budget).toBe(100000n);
    expect(north.vsBudget).toBe(20000n);
    expect(north.avgCheck).toBe(1200n);
    expect(north.tips).toBe(3000n);
  });

  it("adds up week and month to date", () => {
    expect(north.weekToDate).toBe(170000n);
    expect(north.weekLastYear).toBe(120000n);
    expect(north.monthToDate).toBe(340000n);
    expect(north.monthLastYear).toBe(100000n);
    expect(north.monthBudget).toBe(1900000n);
  });

  it("marks a shop with nothing for the day", () => {
    expect(lake.recorded).toBe(false);
    expect(lake.vsLastWeekBps).toBeNull();
    expect(lake.budget).toBeNull();
  });

  it("totals every shop; no orders total when a shop that sold has none", () => {
    expect(report.total.netSales).toBe(120000n);
    expect(report.total.lastWeek).toBe(130000n);
    expect(report.total.orders).toBe(100);
    expect(report.total.budget).toBe(100000n);
  });

  it("leaves the total's orders out when a selling shop didn't report them", () => {
    const r = flashReport({
      day,
      shops: [{ id: "n", name: "North" }, { id: "l", name: "Lake" }],
      daily: new Map([...daily, ["l", new Map([[day, fig(1000)]])]]),
      orders: new Map([["n", new Map([[day, 100]])]]),
      monthBudget: new Map(),
    });
    expect(r.total.orders).toBeNull();
    expect(r.total.avgCheck).toBeNull();
    expect(r.total.budget).toBeNull();
  });

  it("writes notes for missing shops, big moves and cash short", () => {
    const notes = flashNotes(report.rows, (c) => `$${Number(c) / 100}`);
    expect(notes[0]).toBe("No sales recorded yet for Lake.");
    expect(notes[1]).toContain("North sold $1200, up 50.0%");
    expect(notes[2]).toBe("North's cash was short by $25.");
  });
});

describe("flashTrend", () => {
  it("gives 14 days with the same weekday last year", () => {
    const daily: Daily = new Map([["n", new Map([["2026-12-19", fig(5)], ["2025-12-20", fig(3)]])]]);
    const t = flashTrend(daily, "2026-12-19");
    expect(t).toHaveLength(14);
    expect(t[0].date).toBe("2026-12-06");
    expect(t[13]).toEqual({ date: "2026-12-19", thisYear: 5n, lastYear: 3n });
  });
});
