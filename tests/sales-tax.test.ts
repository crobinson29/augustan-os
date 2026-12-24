import { describe, expect, test } from "vitest";
import {
  dueDate,
  effectiveRate,
  filingLines,
  filingMatches,
  formatTaxRate,
  nextToFile,
  periodContaining,
  periodsBetween,
  periodStatus,
  rateSegments,
  rateOnDay,
  readFiling,
  readReturnName,
  returnShare,
  splitCollected,
  readRateChange,
  readTaxRate,
  readTaxSettings,
  shopPeriod,
  taxAt,
  tolerance,
  type DayTax,
} from "@/modules/finance/sales-tax";

describe("periods and due dates", () => {
  test("a day's period for each frequency", () => {
    expect(periodContaining("MONTHLY", "2026-02-14")).toEqual({ start: "2026-02-01", end: "2026-02-28", label: "February 2026" });
    expect(periodContaining("QUARTERLY", "2026-08-31")).toEqual({ start: "2026-07-01", end: "2026-09-30", label: "Q3 2026" });
    expect(periodContaining("ANNUAL", "2026-08-31")).toEqual({ start: "2026-01-01", end: "2026-12-31", label: "2026" });
  });

  test("periods between two days, newest first, with a limit", () => {
    expect(periodsBetween("MONTHLY", "2026-10-15", "2026-12-21").map((p) => p.label)).toEqual(["December 2026", "November 2026", "October 2026"]);
    expect(periodsBetween("QUARTERLY", "2025-12-01", "2026-12-21").map((p) => p.label)).toEqual(["Q4 2026", "Q3 2026", "Q2 2026", "Q1 2026", "Q4 2025"]);
    expect(periodsBetween("MONTHLY", "2020-01-01", "2026-12-21", 3)).toHaveLength(3);
  });

  test("due on the day of the next month, or its last day when shorter", () => {
    expect(dueDate("2026-10-31", 20)).toBe("2026-11-20");
    expect(dueDate("2026-12-31", 20)).toBe("2027-01-20");
    // Weekends and federal holidays move to the next weekday.
    expect(dueDate("2026-11-30", 20)).toBe("2026-12-21"); // Sunday
    expect(dueDate("2026-01-31", 31)).toBe("2026-03-02"); // Feb 28 is a Saturday
    expect(dueDate("2026-08-31", 7)).toBe("2026-09-08"); // Labor Day
    expect(dueDate("2026-03-31", 16)).toBe("2026-04-16"); // DC Emancipation Day only counts for the IRS
  });

  test("status: filed, still open, due, late", () => {
    const nov = periodContaining("MONTHLY", "2026-11-01");
    expect(periodStatus(nov, true, "2026-12-25", 20)).toEqual({ kind: "filed" });
    expect(periodStatus(nov, false, "2026-11-30", 20)).toEqual({ kind: "open", due: "2026-12-21" });
    expect(periodStatus(nov, false, "2026-12-15", 20)).toEqual({ kind: "due", due: "2026-12-21", daysLeft: 6 });
    expect(periodStatus(nov, false, "2026-12-22", 20)).toEqual({ kind: "late", due: "2026-12-21", daysLate: 1 });
  });

  test("the next return to file is the oldest finished one not filed", () => {
    const periods = periodsBetween("MONTHLY", "2026-09-01", "2026-12-21");
    expect(nextToFile(periods, new Set(["2026-09-01"]), "2026-12-21")?.label).toBe("October 2026");
    expect(nextToFile(periods, new Set(["2026-09-01", "2026-10-01", "2026-11-01"]), "2026-12-21")).toBeNull();
  });
});

describe("rates and tax", () => {
  test("tax rounds half away from zero; rates show without trailing zeros", () => {
    expect(taxAt(10_000n, 7000)).toBe(700n);
    expect(taxAt(1_050n, 9875)).toBe(104n); // 103.6875
    expect(taxAt(50n, 7000)).toBe(4n); // 3.5
    expect(taxAt(-50n, 7000)).toBe(-4n);
    expect(formatTaxRate(9875)).toBe("9.875%");
    expect(formatTaxRate(7000)).toBe("7%");
    expect(effectiveRate(700n, 10_000n)).toBe(7000);
    expect(effectiveRate(1n, 0n)).toBeNull();
  });

  test("a rate change in the middle of a period splits it", () => {
    const rates = [
      { fromDate: "2026-01-01", rateMilli: 7000 },
      { fromDate: "2026-07-15", rateMilli: 7250 },
    ];
    expect(rateSegments(rates, "2026-07-01", "2026-07-31")).toEqual([
      { from: "2026-07-01", to: "2026-07-14", rateMilli: 7000 },
      { from: "2026-07-15", to: "2026-07-31", rateMilli: 7250 },
    ]);
    expect(rateSegments([{ fromDate: "2026-07-10", rateMilli: 7000 }], "2026-07-01", "2026-07-31")[0]).toEqual({ from: "2026-07-01", to: "2026-07-09", rateMilli: null });
  });

  test("a shop's period: expected tax by the rate of each day, and the check", () => {
    const days = new Map<string, DayTax>([
      ["2026-07-01", { netSales: 100_000n, collected: 7_000n }],
      ["2026-07-20", { netSales: 100_000n, collected: 7_250n }],
      ["2026-08-01", { netSales: 999_999n, collected: 1n }],
    ]);
    const july = periodContaining("MONTHLY", "2026-07-01");
    const rates = [
      { fromDate: "2026-01-01", rateMilli: 7000 },
      { fromDate: "2026-07-15", rateMilli: 7250 },
    ];
    expect(shopPeriod(days, rates, july)).toEqual({ netSales: 200_000n, collected: 14_250n, expected: 14_250n, check: "ok", rateText: "7% then 7.25%" });
    const low = new Map([["2026-07-01", { netSales: 1_000_000n, collected: 60_000n }]]);
    expect(shopPeriod(low, rates, july).check).toBe("low");
    const high = new Map([["2026-07-01", { netSales: 1_000_000n, collected: 80_000n }]]);
    expect(shopPeriod(high, rates, july).check).toBe("high");
    expect(shopPeriod(low, [], july)).toMatchObject({ expected: null, check: "no-rate", rateText: "No rate" });
    expect(shopPeriod(new Map(), rates, july).check).toBe("no-sales");
  });

  test("rounding is not a problem: 2% of the expected tax, at least $5", () => {
    expect(tolerance(10_000n)).toBe(500n);
    expect(tolerance(100_000n)).toBe(2_000n);
  });
});

describe("filing entries and matches", () => {
  const accounts = { tax: "2200", bank: "1010", difference: "4950" };

  const one = [{ locationId: null, amount: 50_000n }];
  test("paid in full: each shop's tax account against the bank", () => {
    expect(filingLines(accounts, [{ locationId: "S1", amount: 30_000n }, { locationId: "S2", amount: 20_000n }], 50_000n)).toEqual([
      { accountId: "2200", locationId: "S1", debit: 30_000n, credit: 0n },
      { accountId: "2200", locationId: "S2", debit: 20_000n, credit: 0n },
      { accountId: "1010", locationId: null, debit: 0n, credit: 50_000n },
    ]);
  });

  test("a discount kept or a penalty paid goes to the difference account", () => {
    expect(filingLines(accounts, one, 49_125n)).toContainEqual({ accountId: "4950", locationId: null, debit: 0n, credit: 875n, memo: "Kept from the sales tax return (discount)" });
    expect(filingLines(accounts, one, 51_000n)).toContainEqual({ accountId: "4950", locationId: null, debit: 1_000n, credit: 0n, memo: "Paid over the tax collected (penalty or interest)" });
    expect(filingLines({ ...accounts, difference: null }, one, 49_000n)).toHaveProperty("error");
  });

  test("a return with nothing to pay makes no lines", () => {
    expect(filingLines(accounts, [], 0n)).toEqual([]);
  });

  test("payments already in the books: after the period, up to 30 days past due, exact first", () => {
    const nov = periodContaining("MONTHLY", "2026-11-01");
    const entries = [
      { id: "a", date: "2026-11-20", taxDebit: 50_000n }, // before the period ended
      { id: "b", date: "2026-12-19", taxDebit: 49_000n },
      { id: "c", date: "2026-12-22", taxDebit: 50_000n },
      { id: "d", date: "2027-01-25", taxDebit: 50_000n }, // too late
    ];
    expect(filingMatches(nov, "2026-12-20", 50_000n, entries).map((m) => [m.id, m.exact])).toEqual([
      ["c", true],
      ["b", false],
    ]);
  });
});

describe("reading forms", () => {
  test("rates: up to three decimals, 0 to 25%", () => {
    expect(readTaxRate("9.875")).toBe(9875);
    expect(readTaxRate("7%")).toBe(7000);
    expect(readTaxRate("0")).toBe(0);
    expect(readTaxRate("26")).toBeNull();
    expect(readTaxRate("7.1234")).toBeNull();
    expect(readRateChange({ fromDate: "2026-02-30", rate: "7" })).toHaveProperty("error");
  });

  test("settings: the start snaps to the start of its period", () => {
    expect(readTaxSettings({ frequency: "QUARTERLY", dueDay: "20", startDate: "2026-05-17", taxAccountId: "x" })).toEqual({ frequency: "QUARTERLY", dueDay: 20, startDate: "2026-04-01", taxAccountId: "x" });
    expect(readTaxSettings({ frequency: "WEEKLY", dueDay: "20", startDate: "2026-05-17", taxAccountId: "x" })).toHaveProperty("error");
    expect(readTaxSettings({ frequency: "MONTHLY", dueDay: "0", startDate: "2026-05-17", taxAccountId: "x" })).toHaveProperty("error");
  });

  test("the payment: an amount (0 allowed) and a date not in the future", () => {
    expect(readFiling({ paid: "$1,234.56", paidOn: "2026-12-20" }, "USD", "2026-12-21")).toEqual({ paid: 123_456n, paidOn: "2026-12-20" });
    expect(readFiling({ paid: "0", paidOn: "2026-12-20" }, "USD", "2026-12-21")).toEqual({ paid: 0n, paidOn: "2026-12-20" });
    expect(readFiling({ paid: "10", paidOn: "2026-12-22" }, "USD", "2026-12-21")).toHaveProperty("error");
    expect(readFiling({ paid: "-5", paidOn: "2026-12-20" }, "USD", "2026-12-21")).toHaveProperty("error");
  });
});

describe("several returns on one tax account", () => {
  test("splitCollected shares to the cent and adds up", () => {
    expect(splitCollected(1000n, [6250, 1250])).toEqual([833n, 167n]);
    expect(splitCollected(100n, [1, 1, 1])).toEqual([34n, 33n, 33n]);
    expect(splitCollected(-1000n, [6250, 1250])).toEqual([-833n, -167n]);
    expect(splitCollected(999n, [0, 0])).toEqual([999n, 0n]);
    expect(splitCollected(0n, [5, 5])).toEqual([0n, 0n]);
    expect(splitCollected(5n, [])).toEqual([]);
    for (const [a, w] of [[12345n, [7000, 1250, 375]], [-7n, [3, 4]], [1n, [1, 1]]] as const) {
      expect(splitCollected(a, w).reduce((t, x) => t + x, 0n)).toBe(a);
    }
  });

  test("rateOnDay takes the newest rate on or before the day", () => {
    const rates = [{ fromDate: "2026-07-01", rateMilli: 7250 }, { fromDate: "2026-01-01", rateMilli: 7000 }];
    expect(rateOnDay(rates, "2025-12-31")).toBeNull();
    expect(rateOnDay(rates, "2026-03-01")).toBe(7000);
    expect(rateOnDay(rates, "2026-07-01")).toBe(7250);
  });

  test("returnShare splits each shop-day by the returns' rates", () => {
    const days = new Map<string, Map<string, DayTax>>([
      ["s1", new Map([["2026-11-02", { netSales: 10_000n, collected: 750n }], ["2026-11-03", { netSales: 10_000n, collected: 625n }]])],
      ["none", new Map([["2026-11-02", { netSales: 0n, collected: 100n }]])],
    ]);
    const state = { id: "state", rates: new Map([["s1", [{ fromDate: "2026-01-01", rateMilli: 6250 }]]]) };
    // The city's tax starts on the 3rd: before that the state return takes it all.
    const city = { id: "city", rates: new Map([["s1", [{ fromDate: "2026-11-03", rateMilli: 1250 }]]]) };
    const mine = returnShare(days, [state, city], 0);
    const theirs = returnShare(days, [state, city], 1);
    expect(mine.get("s1")!.get("2026-11-02")!.collected).toBe(750n);
    expect(theirs.get("s1")!.get("2026-11-02")!.collected).toBe(0n);
    expect(mine.get("s1")!.get("2026-11-03")!.collected + theirs.get("s1")!.get("2026-11-03")!.collected).toBe(625n);
    expect(theirs.get("s1")!.get("2026-11-03")!.collected).toBe(104n);
    expect(mine.get("none")!.get("2026-11-02")!.collected).toBe(100n);
    expect(theirs.get("none")!.get("2026-11-02")!.collected).toBe(0n);
    // Net sales stay whole for each return: each checks its own rate against them.
    expect(theirs.get("s1")!.get("2026-11-03")!.netSales).toBe(10_000n);
    // One return alone keeps everything as it is.
    expect(returnShare(days, [state], 0).get("s1")!.get("2026-11-03")!.collected).toBe(625n);
  });

  test("readReturnName", () => {
    expect(readReturnName("  City   tax ")).toBe("City tax");
    expect(readReturnName("")).toEqual({ error: expect.stringContaining("name") });
    expect(readReturnName("x".repeat(41))).toEqual({ error: expect.stringContaining("40") });
  });
});
