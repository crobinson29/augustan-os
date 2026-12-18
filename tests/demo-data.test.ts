import { describe, expect, test } from "vitest";
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import { costBreakdown, shopRatios } from "@/modules/finance/calculators";
import { checkBalanced } from "@/modules/finance/journal";
import type { AccountTotal } from "@/modules/finance/reports";
import { buildDemoYear, DEMO_FIRST_DAY, DEMO_LAST_DAY, demoFindings, type DemoDraft } from "../prisma/demo-data";

// Account ids are simply the account codes here, so lines are easy to read.
const shops = ["S1", "S2", "S3", "S4"].map((code) => ({ id: code, code }));
const drafts = buildDemoYear((code) => code, shops);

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

  test("covers December 2025 to November 2026 and nothing else", () => {
    const days = drafts.map((d) => d.date.toISOString().slice(0, 10)).sort();
    expect(days[0]).toBe(DEMO_FIRST_DAY);
    expect(days.at(-1)).toBe(DEMO_LAST_DAY);
    expect(new Set(drafts.map(month)).size).toBe(12);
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
    let bank = 8_500_000n; // $85,000 opening balance, as in the seed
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
    expect(royalties).toHaveLength(4 * 12 - 1);
  });

  test("Lakeside's labor is well above the other shops", () => {
    const all = () => true;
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
