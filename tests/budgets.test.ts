import { describe, expect, test } from "vitest";
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import {
  biggestMisses,
  budgetForPeriod,
  budgetAnswer,
  budgetRows,
  budgetStandout,
  budgetText,
  completedPeriod,
  describeMiss,
  nothingRecorded,
  keyCosts,
  roundToDollar,
  signedBps,
  spreadTotal,
  budgetVsActual,
  daysInMonth,
  monthsInPeriod,
  parseBudgetInput,
  rollForward,
  spreadYearly,
  variance,
  type BudgetAmount,
} from "@/modules/finance/budgets";
import type { AccountTotal } from "@/modules/finance/reports";

const SALES = { code: "4000", name: "Sales", type: "INCOME" as AccountType, group: "REVENUE" as AccountGroup };
const DISCOUNTS = { code: "4900", name: "Discounts", type: "INCOME" as AccountType, group: "CONTRA_REVENUE" as AccountGroup };
const FOOD = { code: "5000", name: "Food cost", type: "EXPENSE" as AccountType, group: "COST_OF_SALES" as AccountGroup };
const RENT = { code: "6200", name: "Rent", type: "EXPENSE" as AccountType, group: "OPERATING_EXPENSE" as AccountGroup };

const b = (account: typeof SALES, month: string, amount: number): BudgetAmount => ({
  ...account,
  month,
  amount: BigInt(amount),
});
const actual = (account: typeof SALES, debit: number, credit: number): AccountTotal => ({
  ...account,
  column: "shop",
  debit: BigInt(debit),
  credit: BigInt(credit),
});
const amountOf = (t: AccountTotal) => (t.type === "EXPENSE" ? t.debit - t.credit : t.credit - t.debit);

describe("months and periods", () => {
  test("days in a month, including leap years", () => {
    expect(daysInMonth("2026-01")).toBe(31);
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
    expect(daysInMonth("2026-04")).toBe(30);
  });

  test("a whole month", () => {
    expect(monthsInPeriod("2026-07-01", "2026-07-31")).toEqual([{ month: "2026-07", days: 31, of: 31 }]);
  });

  test("part months at both ends, across a year end", () => {
    expect(monthsInPeriod("2025-12-20", "2026-02-10")).toEqual([
      { month: "2025-12", days: 12, of: 31 },
      { month: "2026-01", days: 31, of: 31 },
      { month: "2026-02", days: 10, of: 28 },
    ]);
  });

  test("a single day, and a backwards period", () => {
    expect(monthsInPeriod("2026-03-05", "2026-03-05")).toEqual([{ month: "2026-03", days: 1, of: 31 }]);
    expect(monthsInPeriod("2026-03-05", "2026-03-01")).toEqual([]);
  });
});

describe("budgetForPeriod", () => {
  const budget = [
    b(SALES, "2026-06", 900_00),
    b(SALES, "2026-07", 3100_00),
    b(SALES, "2026-08", 3100_00),
    b(FOOD, "2026-07", 930_00),
    b(DISCOUNTS, "2026-07", -31_00),
  ];

  test("whole months count in full and add up per account", () => {
    const totals = budgetForPeriod(budget, "2026-07-01", "2026-08-31");
    const byCode = new Map(totals.map((t) => [t.code, amountOf(t)]));
    expect(byCode.get("4000")).toBe(6200_00n);
    expect(byCode.get("5000")).toBe(930_00n);
    expect(byCode.get("4900")).toBe(-31_00n);
    expect(totals.every((t) => t.column === "budget")).toBe(true);
  });

  test("months outside the period are left out", () => {
    const totals = budgetForPeriod(budget, "2026-06-01", "2026-06-30");
    expect(totals.map((t) => [t.code, amountOf(t)])).toEqual([["4000", 900_00n]]);
  });

  test("a part month gets its share by days", () => {
    // 10 of July's 31 days: 3,100 × 10/31 = 1,000; food 930 × 10/31 = 300.
    const totals = budgetForPeriod(budget, "2026-07-01", "2026-07-10");
    const byCode = new Map(totals.map((t) => [t.code, amountOf(t)]));
    expect(byCode.get("4000")).toBe(1000_00n);
    expect(byCode.get("5000")).toBe(300_00n);
    expect(byCode.get("4900")).toBe(-10_00n);
  });

  test("shares are rounded to the nearest cent", () => {
    // 100.00 × 1/31 = 3.2258… → 3.23
    const totals = budgetForPeriod([b(RENT, "2026-07", 100_00)], "2026-07-31", "2026-07-31");
    expect(amountOf(totals[0])).toBe(3_23n);
  });

  test("expense budgets are debits, income budgets credits, contra revenue debits", () => {
    const totals = budgetForPeriod(budget, "2026-07-01", "2026-07-31");
    const byCode = new Map(totals.map((t) => [t.code, t]));
    expect(byCode.get("5000")).toMatchObject({ debit: 930_00n, credit: 0n });
    expect(byCode.get("4000")).toMatchObject({ debit: 0n, credit: 3100_00n });
    expect(byCode.get("4900")).toMatchObject({ debit: 31_00n, credit: 0n });
  });
});

describe("variance", () => {
  test("sales above budget are good news", () => {
    expect(variance(1000_00n, 1100_00n, true)).toEqual({
      budget: 1000_00n,
      actual: 1100_00n,
      difference: 100_00n,
      differenceBps: 1000,
      favorable: true,
    });
  });

  test("costs above budget are bad news", () => {
    const v = variance(300_00n, 390_00n, false);
    expect(v.difference).toBe(90_00n);
    expect(v.differenceBps).toBe(3000);
    expect(v.favorable).toBe(false);
  });

  test("costs below budget are good news", () => {
    expect(variance(300_00n, 270_00n, false)).toMatchObject({ difference: -30_00n, differenceBps: -1000, favorable: true });
  });

  test("on budget is neither good nor bad", () => {
    expect(variance(500n, 500n, true).favorable).toBeNull();
  });

  test("no budget means no percentage", () => {
    expect(variance(0n, 250_00n, false)).toMatchObject({ differenceBps: null, favorable: false });
  });

  test("a budgeted loss that came in smaller is measured against its size", () => {
    // Budget −1,000 profit, actual −500: 500 better = +50%.
    expect(variance(-1000_00n, -500_00n, true)).toMatchObject({ difference: 500_00n, differenceBps: 5000, favorable: true });
  });
});

describe("budgetVsActual", () => {
  const budget = budgetForPeriod(
    [b(SALES, "2026-07", 10_000_00), b(DISCOUNTS, "2026-07", -100_00), b(FOOD, "2026-07", 3_000_00), b(RENT, "2026-07", 2_000_00)],
    "2026-07-01",
    "2026-07-31",
  );
  const actuals = [
    actual(SALES, 0, 11_000_00),
    actual(DISCOUNTS, 200_00, 0),
    actual(FOOD, 3_600_00, 0),
    actual(RENT, 2_000_00, 0),
  ];
  const report = budgetVsActual(budget, actuals);

  test("each account compares budget with actual", () => {
    expect(report.revenue.rows).toEqual([
      { code: "4000", name: "Sales", budget: 10_000_00n, actual: 11_000_00n, difference: 1_000_00n, differenceBps: 1000, favorable: true },
    ]);
    expect(report.costOfSales.rows[0]).toMatchObject({ budget: 3_000_00n, actual: 3_600_00n, differenceBps: 2000, favorable: false });
    expect(report.operatingExpenses.rows[0]).toMatchObject({ difference: 0n, favorable: null });
  });

  test("more discounts than planned is bad news", () => {
    expect(report.contraRevenue.rows[0]).toMatchObject({ budget: -100_00n, actual: -200_00n, difference: -100_00n, favorable: false });
  });

  test("subtotals follow the profit & loss", () => {
    // Net sales: budget 9,900, actual 10,800. Gross profit: 6,900 vs 7,200.
    // Net profit: 4,900 vs 5,200.
    expect(report.netSales).toMatchObject({ budget: 9_900_00n, actual: 10_800_00n, favorable: true });
    expect(report.grossProfit).toMatchObject({ budget: 6_900_00n, actual: 7_200_00n });
    expect(report.operatingProfit).toMatchObject({ budget: 4_900_00n, actual: 5_200_00n });
    expect(report.netProfit).toMatchObject({ budget: 4_900_00n, actual: 5_200_00n, difference: 300_00n, favorable: true });
    expect(report.hasBudget).toBe(true);
  });

  test("an account with actuals but no budget still shows", () => {
    const r = budgetVsActual(budget, [...actuals, actual({ ...RENT, code: "6300", name: "Repairs" }, 50_00, 0)]);
    expect(r.operatingExpenses.rows.find((x) => x.code === "6300")).toMatchObject({
      budget: 0n,
      actual: 50_00n,
      differenceBps: null,
      favorable: false,
    });
  });

  test("an account with a budget but no actuals shows the whole budget unspent", () => {
    const r = budgetVsActual(budget, actuals.filter((a) => a.code !== "6200"));
    expect(r.operatingExpenses.rows[0]).toMatchObject({ budget: 2_000_00n, actual: 0n, differenceBps: -10000, favorable: true });
  });

  test("no budget in the period", () => {
    const r = budgetVsActual([], actuals);
    expect(r.hasBudget).toBe(false);
    expect(r.netProfit.budget).toBe(0n);
    expect(r.netProfit.actual).toBe(5_200_00n);
  });
});

describe("rollForward", () => {
  test("moves each month a year ahead and applies the change", () => {
    const rows = [
      { account: "a", month: "2025-07", amount: 10_000_00n },
      { account: "b", month: "2025-12", amount: -333n },
    ];
    expect(rollForward(rows, 500)).toEqual([
      { account: "a", month: "2026-07", amount: 10_500_00n },
      { account: "b", month: "2026-12", amount: -350n },
    ]);
  });

  test("no change, a cut, and two years", () => {
    expect(rollForward([{ month: "2025-01", amount: 1000n }], 0)[0]).toEqual({ month: "2026-01", amount: 1000n });
    expect(rollForward([{ month: "2025-01", amount: 1000n }], -1000)[0].amount).toBe(900n);
    expect(rollForward([{ month: "2024-03", amount: 1000n }], 0, 2)[0].month).toBe("2026-03");
  });
});

describe("spreadYearly", () => {
  const sum = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);

  test("equal months when no weights are given", () => {
    expect(spreadYearly(1200_00n)).toEqual(Array.from({ length: 12 }, () => 100_00n));
  });

  test("left-over cents go to the earliest months when shares are equal", () => {
    const months = spreadYearly(100n);
    expect(sum(months)).toBe(100n);
    expect(months.slice(0, 4)).toEqual([9n, 9n, 9n, 9n]);
    expect(months.slice(4)).toEqual(Array.from({ length: 8 }, () => 8n));
  });

  test("weights follow the seasons", () => {
    // July sells 4× January.
    const weights = [1n, 1n, 2n, 2n, 3n, 3n, 4n, 3n, 2n, 2n, 1n, 1n];
    const months = spreadYearly(25_000_00n, weights);
    expect(months[0]).toBe(1_000_00n);
    expect(months[6]).toBe(4_000_00n);
    expect(sum(months)).toBe(25_000_00n);
  });

  test("always adds up exactly, and negatives stay negative", () => {
    const weights = [7n, 3n, 0n, 11n, 5n, 5n, 13n, 2n, 9n, 1n, 4n, 6n];
    for (const total of [1n, 999_99n, 123_456_789n, -1_000_01n]) {
      const months = spreadYearly(total, weights);
      expect(sum(months)).toBe(total);
      expect(months[2]).toBe(0n);
    }
    expect(spreadYearly(-1200n).every((m) => m === -100n)).toBe(true);
  });

  test("all-zero weights fall back to equal months; negative weights count by size", () => {
    expect(spreadYearly(1200n, Array.from({ length: 12 }, () => 0n))).toEqual(Array.from({ length: 12 }, () => 100n));
    expect(spreadYearly(1200n, Array.from({ length: 12 }, () => -5n))).toEqual(Array.from({ length: 12 }, () => 100n));
  });

  test("refuses the wrong number of weights", () => {
    expect(() => spreadYearly(100n, [1n, 2n])).toThrow();
  });
});

describe("parseBudgetInput", () => {
  test.each([
    ["1200", 1200_00n],
    ["1,200.50", 1200_50n],
    ["$1,200.5", 1200_50n],
    [" 75 ", 75_00n],
    ["-50", -50_00n],
    ["(50)", -50_00n],
    ["0.99", 99n],
    ["", 0n],
    ["   ", 0n],
    ["-", 0n],
  ])("%j → %s cents", (input, cents) => {
    expect(parseBudgetInput(input)).toBe(cents);
  });

  test.each(["abc", "1.234", "12-5", "1.2.3", "5%"])("%j is refused", (input) => {
    expect(parseBudgetInput(input)).toEqual({ error: expect.stringContaining("is not an amount") });
  });
});

describe("grid helpers", () => {
  test("budgetText shows whole dollars without cents", () => {
    expect(budgetText(1200_00n)).toBe("1200");
    expect(budgetText(1200_50n)).toBe("1200.50");
    expect(budgetText(5n)).toBe("0.05");
    expect(budgetText(-50_00n)).toBe("-50");
    expect(budgetText(0n)).toBe("");
  });

  test("budgetText and parseBudgetInput agree", () => {
    for (const cents of [1n, 99n, 100n, 123_456_78n, -7_05n]) {
      expect(parseBudgetInput(budgetText(cents))).toBe(cents);
    }
  });

  test("roundToDollar", () => {
    expect(roundToDollar(1249_49n)).toBe(1249_00n);
    expect(roundToDollar(1249_50n)).toBe(1250_00n);
    expect(roundToDollar(-1249_50n)).toBe(-1250_00n);
  });

  const zeros = Array.from({ length: 12 }, () => 0n);
  const sum = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);

  test("spreadTotal follows what is already typed", () => {
    const typed = [...zeros];
    typed[6] = 300_00n;
    typed[7] = 100_00n;
    const months = spreadTotal(800_00n, typed, Array.from({ length: 12 }, () => 1n));
    expect(months[6]).toBe(600_00n);
    expect(months[7]).toBe(200_00n);
    expect(sum(months)).toBe(800_00n);
  });

  test("spreadTotal falls back to last year, then equal months", () => {
    const lastYear = [...zeros];
    lastYear[0] = 1n;
    lastYear[6] = 4n;
    expect(spreadTotal(500_00n, zeros, lastYear)[6]).toBe(400_00n);
    expect(spreadTotal(1200_00n, zeros)).toEqual(Array.from({ length: 12 }, () => 100_00n));
  });

  test("whole-dollar totals stay in whole dollars; totals with cents spread by cents", () => {
    const dollars = spreadTotal(1000_00n, zeros);
    expect(dollars.every((m) => m % 100n === 0n)).toBe(true);
    expect(sum(dollars)).toBe(1000_00n);
    const cents = spreadTotal(1000_01n, zeros);
    expect(sum(cents)).toBe(1000_01n);
  });
});

describe("biggestMisses", () => {
  const budget = budgetForPeriod(
    [b(SALES, "2026-07", 10_000_00), b(FOOD, "2026-07", 3_000_00), b(RENT, "2026-07", 2_000_00), b(DISCOUNTS, "2026-07", -100_00)],
    "2026-07-01",
    "2026-07-31",
  );
  const report = budgetVsActual(budget, [
    actual(SALES, 0, 9_000_00), // 1,000 short: bad
    actual(FOOD, 3_400_00, 0), // 400 over: bad
    actual(RENT, 1_900_00, 0), // 100 under: good
    actual(DISCOUNTS, 150_00, 0), // 50 more discounts: bad
    actual({ ...RENT, code: "6400", name: "Repairs" }, 400_00, 0), // unplanned 400: bad
  ]);

  test("only bad news, largest first, ties by account code", () => {
    expect(biggestMisses(report).map((r) => [r.code, r.difference])).toEqual([
      ["4000", -1_000_00n],
      ["5000", 400_00n],
      ["6400", 400_00n],
    ]);
  });

  test("count and section titles", () => {
    const all = biggestMisses(report, 10);
    expect(all.map((r) => r.code)).toEqual(["4000", "5000", "6400", "4900"]);
    expect(all[0].section).toBe("Sales");
    expect(all.map((r) => r.sectionKey)).toEqual(["revenue", "cogs", "opex", "contra"]);
  });

  test("budgetRows lists every account in report order", () => {
    expect(budgetRows(report).map((r) => r.code)).toEqual(["4000", "4900", "5000", "6200", "6400"]);
  });
});

describe("saying it in words", () => {
  const fmt = (c: bigint) => `${c < 0n ? "-" : ""}$${(Number(c < 0n ? -c : c) / 100).toFixed(2)}`;
  const WAGES = { code: "6000", name: "Wages: hourly staff", type: "EXPENSE" as AccountType, group: "OPERATING_EXPENSE" as AccountGroup };
  const TAX = { code: "6050", name: "Payroll taxes", type: "EXPENSE" as AccountType, group: "OPERATING_EXPENSE" as AccountGroup };
  const budget = budgetForPeriod(
    [b(SALES, "2026-07", 10_000_00), b(FOOD, "2026-07", 2_200_00), b(WAGES, "2026-07", 2_000_00), b(TAX, "2026-07", 200_00), b(RENT, "2026-07", 2_000_00)],
    "2026-07-01",
    "2026-07-31",
  );
  const onBudgetExceptSales = (sales: number) => [
    actual(SALES, 0, sales),
    actual(FOOD, 2_200_00, 0),
    actual(WAGES, 2_000_00, 0),
    actual(TAX, 200_00, 0),
    actual(RENT, 2_000_00, 0),
  ];
  const report = budgetVsActual(budget, [
    actual(SALES, 0, 9_500_00),
    actual(FOOD, 2_090_00, 0),
    actual(WAGES, 2_700_00, 0),
    actual(TAX, 207_00, 0),
    actual(RENT, 2_000_00, 0),
  ]);

  test("signedBps", () => {
    expect(signedBps(800)).toBe("+8.0%");
    expect(signedBps(-910)).toBe("-9.1%");
    expect(signedBps(0)).toBe("0.0%");
    expect(signedBps(null)).toBe("");
  });

  test("describeMiss words each kind of line", () => {
    expect(describeMiss({ sectionKey: "revenue", budget: 100_00n, difference: -50_00n }, fmt)).toBe("$50.00 below budget");
    expect(describeMiss({ sectionKey: "contra", budget: -10_00n, difference: -5_00n }, fmt)).toBe("$5.00 more than budgeted");
    expect(describeMiss({ sectionKey: "opex", budget: 100_00n, difference: 40_00n }, fmt)).toBe("$40.00 over budget");
    expect(describeMiss({ sectionKey: "opex", budget: 0n, difference: 40_00n }, fmt)).toBe("$40.00 with no budget");
  });

  test("keyCosts: labor is 6000–6099, food is cost of sales", () => {
    const { labor, food } = keyCosts(report);
    expect(labor).toMatchObject({ budget: 2_200_00n, actual: 2_907_00n, favorable: false });
    expect(labor.differenceBps).toBe(3214); // 707 ÷ 2,200
    expect(food).toMatchObject({ budget: 2_200_00n, actual: 2_090_00n, favorable: true });
  });

  test("budgetAnswer: profit, sales and the biggest misses", () => {
    // Budget profit 10,000 − 2,200 − 2,000 − 200 − 2,000 = 3,600.
    // Actual 9,500 − 2,090 − 2,700 − 207 − 2,000 = 2,503.
    expect(budgetAnswer(report, "All shops", "July 2026", fmt)).toBe(
      "All shops made a net profit of $2503.00 in July 2026 against a budget of $3600.00: $1097.00 worse than planned (-30.5%)." +
        " Sales were $9500.00, $500.00 below budget (-5.0%)." +
        " Biggest misses: wages: hourly staff $700.00 over budget (+35.0%), sales $500.00 below budget (-5.0%), payroll taxes $7.00 over budget (+3.5%).",
    );
  });

  test("budgetAnswer when things went better", () => {
    expect(budgetAnswer(budgetVsActual(budget, onBudgetExceptSales(11_000_00)), "Downtown", "July 2026", fmt)).toBe(
      "Downtown made a net profit of $4600.00 in July 2026 against a budget of $3600.00: $1000.00 better than planned (+27.8%)." +
        " Sales were $11000.00, $1000.00 above budget (+10.0%). No account did worse than budget.",
    );
  });

  test("budgetAnswer for a loss, and with no budget", () => {
    expect(budgetAnswer(budgetVsActual(budget, onBudgetExceptSales(5_000_00)), "Mall", "July 2026", fmt)).toMatch(
      /^Mall made a net loss of \$1400\.00 in July 2026 against a budget of \$3600\.00: \$5000\.00 worse than planned \(-138\.9%\)\./,
    );
    expect(budgetAnswer(budgetVsActual([], []), "Lakeside", "May 2026", fmt)).toBe(
      "There's no budget for Lakeside in May 2026, so there's nothing to compare with.",
    );
  });

  test("a cost with a budget but nothing recorded is pointed out", () => {
    const missed = budgetVsActual(budget, [actual(SALES, 0, 10_000_00), actual(FOOD, 2_200_00, 0), actual(WAGES, 2_000_00, 0), actual(TAX, 200_00, 0)]);
    expect(nothingRecorded(missed).map((r) => r.code)).toEqual(["6200"]);
    expect(budgetAnswer(missed, "Riverside", "July 2026", fmt)).toBe(
      "Riverside made a net profit of $5600.00 in July 2026 against a budget of $3600.00: $2000.00 better than planned (+55.6%)." +
        " Sales were exactly on budget at $10000.00. No account did worse than budget." +
        " Nothing was recorded for rent (budget $2000.00): check it wasn't missed.",
    );
    // Sales with nothing recorded are a miss already, not "nothing recorded".
    expect(nothingRecorded(budgetVsActual(budget, [])).map((r) => r.code)).toEqual(["5000", "6000", "6050", "6200"]);
  });

  test("a small unused allowance is not flagged; with no sales budget everything counts", () => {
    const REPAIRS = { code: "6400", name: "Repairs", type: "EXPENSE" as AccountType, group: "OPERATING_EXPENSE" as AccountGroup };
    // Sales budget 10,000: repairs 99 (0.99%) is ignored, 100 (1%) is flagged.
    const withRepairs = (amount: number) =>
      budgetVsActual(
        budgetForPeriod([b(SALES, "2026-07", 10_000_00), b(REPAIRS, "2026-07", amount)], "2026-07-01", "2026-07-31"),
        [actual(SALES, 0, 10_000_00)],
      );
    expect(nothingRecorded(withRepairs(99_00))).toEqual([]);
    expect(nothingRecorded(withRepairs(100_00)).map((r) => r.code)).toEqual(["6400"]);
    const costsOnly = budgetVsActual(budgetForPeriod([b(REPAIRS, "2026-07", 5_00)], "2026-07-01", "2026-07-31"), []);
    expect(nothingRecorded(costsOnly).map((r) => r.code)).toEqual(["6400"]);
  });
});

describe("completedPeriod", () => {
  test("a period running into the unfinished current month stops at the end of last month", () => {
    expect(completedPeriod("2026-01-01", "2026-12-19", "2026-12-19")).toEqual({ from: "2026-01-01", to: "2026-11-30", cut: true });
    expect(completedPeriod("2026-10-01", "2026-12-31", "2026-12-19")).toEqual({ from: "2026-10-01", to: "2026-11-30", cut: true });
    expect(completedPeriod("2026-01-15", "2026-03-10", "2026-03-10")).toEqual({ from: "2026-01-15", to: "2026-02-28", cut: true });
  });

  test("periods in the past, or wholly inside the current month, are kept", () => {
    expect(completedPeriod("2026-07-01", "2026-07-31", "2026-12-19")).toEqual({ from: "2026-07-01", to: "2026-07-31", cut: false });
    expect(completedPeriod("2026-12-01", "2026-12-19", "2026-12-19")).toEqual({ from: "2026-12-01", to: "2026-12-19", cut: false });
    expect(completedPeriod("2026-01-01", "2026-11-30", "2026-12-01")).toEqual({ from: "2026-01-01", to: "2026-11-30", cut: false });
  });

  test("across a year end", () => {
    expect(completedPeriod("2025-11-01", "2026-01-05", "2026-01-05")).toEqual({ from: "2025-11-01", to: "2025-12-31", cut: true });
  });
});

describe("budgetStandout", () => {
  const cost = (label: string, budget: bigint, actual: bigint) => ({ label, v: variance(budget, actual, false) });
  const sales = (label: string, budget: bigint, actual: bigint) => ({ label, v: variance(budget, actual, true) });

  test("names the cost that is furthest over budget", () => {
    const rows = [cost("Downtown", 1000n, 1010n), cost("Riverside", 1000n, 990n), cost("Lakeside", 1000n, 1348n)];
    expect(budgetStandout(rows, false)).toBe("Most over: Lakeside +34.8%");
  });

  test("names the sales or profit furthest below budget", () => {
    const rows = [sales("Downtown", 1000n, 1010n), sales("Mall", 1000n, 938n)];
    expect(budgetStandout(rows, true)).toBe("Furthest below: Mall -6.2%");
  });

  test("nothing when the shops are close together, or the odd one out did better", () => {
    expect(budgetStandout([cost("A", 1000n, 1030n), cost("B", 1000n, 1000n)], false)).toBeNull(); // 3 points apart
    expect(budgetStandout([cost("A", 1000n, 800n), cost("B", 1000n, 1000n)], false)).toBeNull(); // A is under budget
    expect(budgetStandout([cost("A", 1000n, 1300n)], false)).toBeNull(); // one shop only
    expect(budgetStandout([cost("A", 0n, 500n), cost("B", 1000n, 1000n)], false)).toBeNull(); // A has no budget
  });

  test("the spread can be changed", () => {
    expect(budgetStandout([cost("A", 1000n, 1030n), cost("B", 1000n, 1000n)], false, { minSpreadBps: 200 })).toBe("Most over: A +3.0%");
  });

  test("profit by dollars: a tiny profit budget doesn't give a silly percentage", () => {
    const fmt = (c: bigint) => `${c < 0n ? "-" : ""}$${(Number(c < 0n ? -c : c) / 100).toFixed(2)}`;
    // Lakeside planned $180 profit and lost $2,618: -1554% by percent, -$2,798 by dollars.
    const rows = [sales("Downtown", 3_000_00n, 3_100_00n), sales("Lakeside", 180_00n, -2_618_00n)];
    expect(budgetStandout(rows, true, { minSpreadCents: 500_00n, fmt })).toBe("Furthest below: Lakeside -$2798.00");
    // Within the dollar spread: no shop is named.
    expect(budgetStandout(rows, true, { minSpreadCents: 5_000_00n, fmt })).toBeNull();
  });
});
