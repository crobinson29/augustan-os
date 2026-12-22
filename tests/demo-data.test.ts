import { describe, expect, test } from "vitest";
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import { costBreakdown, shopRatios } from "@/modules/finance/calculators";
import { checkBalanced } from "@/modules/finance/journal";
import type { AccountTotal } from "@/modules/finance/reports";
import { budgetForPeriod, budgetRows, budgetVsActual } from "@/modules/finance/budgets";
import { buildDemoBudget, buildDemoYear, DEMO_FIRST_DAY, DEMO_LAST_DAY, demoFindings, demoLoan, demoSalesTaxMemo, DEMO_SALES_TAX_MILLI, demoAssets, type DemoDraft } from "../prisma/demo-data";
import { taxAt } from "@/modules/finance/sales-tax";
import { addMonths, dueForRun, monthLabel } from "@/modules/finance/assets";
import { loanSchedule } from "@/modules/finance/loans";

// Account ids are simply the account codes here, so lines are easy to read.
const shops = ["S1", "S2", "S3", "S4"].map((code) => ({ id: code, code }));
const drafts = buildDemoYear((code) => code, shops);
/** Riverside's July 2026 net sales in cents (unchanged since the demo was one year long). */
const RIVERSIDE_JULY_2026_SALES = 4_915_167n;

const typeOf = (code: string): AccountType =>
  (({ "1": "ASSET", "2": "LIABILITY", "3": "EQUITY", "4": "INCOME" }) as Record<string, AccountType>)[code[0]] ?? "EXPENSE";
const groupOf = (code: string): AccountGroup =>
  code.startsWith("4") ? "REVENUE" : code.startsWith("5") ? "COST_OF_SALES" : code.startsWith("7") ? "OTHER_EXPENSE" : "OPERATING_EXPENSE";

const month = (d: DemoDraft) => d.date.toISOString().slice(0, 7);

/** Income and expense totals for the entries that pass `keep`, optionally one shop only. */
function totals(keep: (d: DemoDraft) => boolean, shop?: string): AccountTotal[] {
  return drafts.filter(keep).flatMap((d) =>
    d.lines
      .filter((l) => l.accountId >= "4" && (shop === undefined || l.locationId === shop))
      .map((l) => ({ code: l.accountId, name: l.accountId, type: typeOf(l.accountId), group: groupOf(l.accountId), column: l.locationId, debit: l.debit, credit: l.credit })),
  );
}
const ratiosFor = (keep: (d: DemoDraft) => boolean, shop?: string) => shopRatios(costBreakdown(totals(keep, shop)));
const salesIn = (m: string) => costBreakdown(totals((d) => month(d) === m)).netSales;

describe("demo year", () => {
  test("every entry balances", () => {
    for (const d of drafts) expect(checkBalanced(d.lines), d.memo).toBeNull();
  });

  test("covers December 2024 to November 2026 and nothing else", () => {
    const days = drafts.map((d) => d.date.toISOString().slice(0, 10)).sort();
    expect(days[0]).toBe(DEMO_FIRST_DAY);
    expect(days.at(-1)).toBe(DEMO_LAST_DAY);
    expect(new Set(drafts.map(month)).size).toBe(24);
  });

  test("the first year sold about 8% less than the second", () => {
    const yearSales = (fromMonth: string, toMonth: string) =>
      costBreakdown(totals((d) => month(d) >= fromMonth && month(d) <= toMonth)).netSales;
    const first = yearSales("2024-12", "2025-11");
    const second = yearSales("2025-12", "2026-11");
    const growthBps = Number(((second - first) * 10000n) / first);
    expect(growthBps).toBeGreaterThan(600);
    expect(growthBps).toBeLessThan(1100);
  });

  test("adding the first year left the second year exactly as it was", () => {
    // Riverside's July 2026 sales, fixed since the demo had one year: 6% of them is the
    // $2,949.10 royalty that "What needs attention?" finds missing.
    const riversideJuly = costBreakdown(totals((d) => month(d) === "2026-07", "S2")).netSales;
    expect(riversideJuly).toBe(RIVERSIDE_JULY_2026_SALES);
  });

  test("is in date order and exactly the same every time", () => {
    const times = drafts.map((d) => d.date.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(buildDemoYear((code) => code, shops)).toEqual(drafts);
  });

  test("summer is much busier than winter", () => {
    expect(salesIn("2026-07") > salesIn("2026-01") * 3n).toBe(true);
  });

  test("the bank account never goes below zero", () => {
    let bank = 7_000_000n; // $70,000 opening balance, as in the seed
    let lowest = bank;
    for (const d of drafts) {
      for (const l of d.lines) if (l.accountId === "1010") bank += l.debit - l.credit;
      if (bank < lowest) lowest = bank;
    }
    expect(lowest > 0n).toBe(true);
  });

  test("the credit card is paid off: what's owed at the end is only November's purchases", () => {
    let owed = 800_000n; // $8,000 carried in
    for (const d of drafts) for (const l of d.lines) if (l.accountId === "2100") owed += l.credit - l.debit;
    // Purchases put on the card in November (credits); the November payment was for October.
    const november = drafts
      .filter((d) => month(d) === "2026-11")
      .flatMap((d) => d.lines)
      .filter((l) => l.accountId === "2100")
      .reduce((sum, l) => sum + l.credit, 0n);
    expect(owed).toBe(november);
  });
});

describe("things for a demo to find", () => {
  test("Riverside's July royalty is missing, and only that one", () => {
    const royalties = drafts.filter((d) => d.lines.some((l) => l.accountId === "6100"));
    const riversideJuly = royalties.filter((d) => month(d) === demoFindings.missedRoyalty.month && d.lines[0].locationId === "S2");
    expect(riversideJuly).toHaveLength(0);
    expect(royalties).toHaveLength(4 * 24 - 1);
  });

  test("Lakeside's labor is well above the other shops, and worse than a year before", () => {
    const all = (d: DemoDraft) => month(d) >= "2025-12";
    const firstYear = (d: DemoDraft) => month(d) < "2025-12";
    expect(ratiosFor(all, "S4").laborBps! - ratiosFor(firstYear, "S4").laborBps!).toBeGreaterThan(200); // 2+ points worse
    const lakeside = ratiosFor(all, "S4").laborBps!;
    for (const shop of ["S1", "S2", "S3"]) {
      expect(lakeside - ratiosFor(all, shop).laborBps!).toBeGreaterThan(400); // more than 4 points
    }
  });

  test("food cost jumps in August and settles again in September", () => {
    const food = (m: string) => ratiosFor((d) => month(d) === m).foodCostBps!;
    expect(food("2026-08") - food("2026-07")).toBeGreaterThan(300); // up more than 3 points
    expect(Math.abs(food("2026-09") - food("2026-07"))).toBeLessThan(100);
  });
});

describe("the 2026 budget", () => {
  const budget = buildDemoBudget(["S1", "S2", "S3", "S4"]);
  const amounts = (shop?: string) =>
    budget
      .filter((l) => shop === undefined || l.shopCode === shop)
      .map((l) => ({ code: l.code, name: l.code, type: typeOf(l.code), group: groupOf(l.code), month: `2026-${String(l.month).padStart(2, "0")}`, amount: l.amount }));
  /** Budget vs actual for whole months, one shop or (undefined) everything. */
  const compare = (from: string, to: string, shop?: string) => {
    const report = budgetVsActual(
      budgetForPeriod(amounts(shop), `${from}-01`, `${to}-${new Date(Date.UTC(2026, Number(to.slice(5)), 0)).getUTCDate()}`),
      totals((d) => month(d) >= from && month(d) <= to, shop),
    );
    return (code: string) => budgetRows(report).find((r) => r.code === code)!;
  };

  test("is the same every time, in whole dollars, for every month of 2026", () => {
    expect(buildDemoBudget(["S1", "S2", "S3", "S4"])).toEqual(budget);
    expect(budget.every((l) => l.amount > 0n && l.amount % 100n === 0n || l.code === "7000")).toBe(true);
    expect(new Set(budget.map((l) => l.month)).size).toBe(12);
    expect(new Set(budget.filter((l) => l.shopCode === null).map((l) => l.code))).toEqual(new Set(["6310", "6600", "6500", "6800", "6900", "6910", "7000"]));
  });

  test("each shop's sales land within 5% of budget for January to November", () => {
    for (const shop of ["S1", "S2", "S3", "S4"]) {
      expect(Math.abs(compare("2026-01", "2026-11", shop)("4000").differenceBps!)).toBeLessThan(500);
    }
  });

  test("Lakeside's hourly wages run about 35% over budget; the other shops are close", () => {
    const lakeside = compare("2026-01", "2026-11", "S4")("6000");
    expect(lakeside.favorable).toBe(false);
    expect(lakeside.differenceBps!).toBeGreaterThan(2500);
    expect(lakeside.differenceBps!).toBeLessThan(4500);
    for (const shop of ["S1", "S2", "S3"]) {
      expect(Math.abs(compare("2026-01", "2026-11", shop)("6000").differenceBps!)).toBeLessThan(600);
    }
  });

  test("August's food cost is well over budget; July's is close", () => {
    expect(compare("2026-08", "2026-08")("5000").differenceBps!).toBeGreaterThan(1500);
    expect(Math.abs(compare("2026-07", "2026-07")("5000").differenceBps!)).toBeLessThan(600);
  });

  test("Riverside's missing July royalty shows as the whole budget unspent", () => {
    const royalty = compare("2026-07", "2026-07", "S2")("6100");
    expect(royalty.actual).toBe(0n);
    expect(royalty.differenceBps).toBe(-10000);
    expect(Math.abs(compare("2026-06", "2026-06", "S2")("6100").differenceBps!)).toBeLessThan(600);
  });

  test("the Mall's July compressor repair is far over its small repairs budget", () => {
    const repairs = compare("2026-07", "2026-07", "S3")("6400");
    expect(repairs.budget).toBe(100_00n);
    expect(repairs.difference).toBe(2350_00n);
  });

  test("sales tax: 7% on each shop's sales, each month paid on the 20th of the next, November still owed", () => {
    const isSale = (d: DemoDraft) => d.lines.some((l) => l.accountId === "4000");
    const collected = new Map<string, bigint>();
    let sales = 0n;
    for (const d of drafts.filter(isSale)) {
      for (const l of d.lines) {
        if (l.accountId === "2200") collected.set(month(d), (collected.get(month(d)) ?? 0n) + l.credit - l.debit);
        if (l.accountId === "4000" && month(d) === "2026-07") sales += l.credit - l.debit;
      }
    }
    // July 2026: within a cent a day of 7% of the month's sales.
    const july = collected.get("2026-07")!;
    expect(Number(july - taxAt(sales, DEMO_SALES_TAX_MILLI))).toBeLessThan(31 * 8);
    const payments = drafts.filter((d) => d.memo.startsWith("Sales tax payment (") && d.date.toISOString() >= "2025");
    expect(payments).toHaveLength(23);
    for (const p of payments) {
      const before = new Date(Date.UTC(p.date.getUTCFullYear(), p.date.getUTCMonth() - 1, 1));
      expect(p.date.getUTCDate()).toBe(20);
      expect(p.memo).toBe(demoSalesTaxMemo(before.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })));
      const paid = p.lines.filter((l) => l.accountId === "2200").reduce((s, l) => s + l.debit, 0n);
      expect(paid).toBe(collected.get(before.toISOString().slice(0, 7)));
      expect(p.lines.filter((l) => l.accountId === "2200").every((l) => l.locationId !== null)).toBe(true);
    }
    // What's left in 2200 at the end is exactly November 2026's tax (the opening $3,100 was paid in December 2024).
    const left = drafts.flatMap((d) => d.lines).filter((l) => l.accountId === "2200").reduce((s, l) => s + l.credit - l.debit, 0n);
    expect(left).toBe(collected.get("2026-11")! - 310_000n);
  });

  test("the four equipment assets depreciate exactly what the demo books each month", () => {
    const terms = { ...demoAssets, disposedMonth: null };
    let recorded = 0n;
    for (let m = 0; m < 24; m++) {
      const month = addMonths("2024-12", m);
      const due = dueForRun(terms, month, recorded);
      recorded += due;
      const memo = demoAssets.memo(monthLabel(month));
      const entry = drafts.find((d) => d.memo === memo);
      const booked = entry!.lines.filter((l) => l.accountId === "6900").reduce((s, l) => s + l.debit, 0n);
      expect(due * 4n).toBe(booked);
    }
    // 1590 opened at $14,320 = 4 × the $3,580 taken before tracking.
    expect(demoAssets.before * 4n).toBe(1_432_000n);
  });

  test("the loan record's schedule matches the demo's 24 SBA payments to the cent", () => {
    const schedule = loanSchedule(demoLoan);
    if ("error" in schedule) throw new Error(schedule.error);
    const payments = drafts.filter((d) => d.memo === demoLoan.memo).sort((a, b) => a.date.getTime() - b.date.getTime());
    expect(payments).toHaveLength(24);
    payments.forEach((p, i) => {
      const row = schedule.rows[i];
      const on = (code: string) => p.lines.filter((l) => l.accountId === code).reduce((s, l) => s + l.debit, 0n);
      expect(p.date.toISOString().slice(0, 10)).toBe(row.date);
      expect(on("2700")).toBe(row.principal);
      expect(on("7000")).toBe(row.interest);
    });
    expect(schedule.rows[23].balance).toBe(98_400_00n);
  });

  test("loan interest is exactly on budget every month", () => {
    for (let m = 1; m <= 11; m++) {
      const key = `2026-${String(m).padStart(2, "0")}`;
      const actual = drafts.filter((d) => month(d) === key).flatMap((d) => d.lines).filter((l) => l.accountId === "7000").reduce((s, l) => s + l.debit, 0n);
      const planned = budget.find((l) => l.code === "7000" && l.month === m)!.amount;
      expect(planned).toBe(actual);
    }
  });
});
