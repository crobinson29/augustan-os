import { describe, expect, test } from "vitest";
import {
  billFindings,
  billsAnswer,
  billsDue,
  cashFindings,
  documentFindings,
  laborAnswer,
  laborWeekSummary,
  menuAnswer,
  ordersAnswer,
  ordersSummary,
  readWeek,
  salesTaxFindings,
} from "@/modules/finance/business-findings";

const fmt = (c: bigint) => `$${(Number(c) / 100).toFixed(2)}`;
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("sales tax findings", () => {
  test("a late return is bad; a shop off its rate is a warning; on time and matching is nothing", () => {
    const found = salesTaxFindings(
      [
        { label: "October 2026", due: "2026-11-20", collected: 123_400n, late: true, offShops: [] },
        { label: "November 2026", due: "2026-12-20", collected: 99_000n, late: false, offShops: ["Riverside"] },
      ],
      fmt,
    );
    expect(found.map((f) => [f.severity, f.title])).toEqual([
      ["bad", "Sales tax for October 2026 is late"],
      ["warn", "Sales tax collected in November 2026 doesn't match the rate at Riverside"],
    ]);
    expect(found[0].amount).toBe(123_400n);
    expect(salesTaxFindings([{ label: "November 2026", due: "2026-12-20", collected: 1n, late: false, offShops: [] }], fmt)).toEqual([]);
  });
});

describe("bills to pay", () => {
  const bills = [
    { vendor: "Dairy Co", dueDate: d("2026-11-01"), balance: 50_000n }, // 50 days late
    { vendor: "Dairy Co", dueDate: d("2026-12-15"), balance: 10_000n }, // 6 days late
    { vendor: "Cups Inc", dueDate: d("2026-12-25"), balance: 20_000n }, // in 4 days
    { vendor: "Landlord LLC", dueDate: d("2027-01-15"), balance: 300_000n },
  ];
  test("splits by due date and finds the vendor owed most", () => {
    const s = billsDue(bills, "2026-12-21");
    expect(s).toMatchObject({ count: 4, total: 380_000n, overdue: 60_000n, thisWeek: 20_000n, later: 300_000n, veryLate: 50_000n });
    expect(s.vendors[0]).toEqual({ vendor: "Landlord LLC", total: 300_000n });
    expect(billsAnswer(s, fmt)).toBe(
      "4 bills for $3800.00 are waiting to be paid; $600.00 is overdue; $200.00 falls due in the next 7 days. The most is owed to Landlord LLC ($3000.00).",
    );
  });
  test("only bills more than 30 days late are a finding", () => {
    expect(billFindings(billsDue(bills, "2026-12-21"), fmt)).toEqual([expect.objectContaining({ severity: "bad", amount: 50_000n, source: { kind: "bills" } })]);
    expect(billFindings(billsDue(bills.slice(1), "2026-12-21"), fmt)).toEqual([]);
    expect(billsAnswer(billsDue([], "2026-12-21"), fmt)).toBe("No recorded bills are waiting to be paid.");
  });
});

describe("cash forecast finding", () => {
  test("names the first week below zero and the lowest point", () => {
    const weeks = [
      { from: "2026-12-21", to: "2026-12-27", closing: 5_000n },
      { from: "2026-12-28", to: "2027-01-03", closing: -2_000n },
      { from: "2027-01-04", to: "2027-01-10", closing: -9_000n },
      { from: "2027-01-11", to: "2027-01-17", closing: 1_000n },
    ];
    const [f] = cashFindings(weeks, fmt);
    expect(f.title).toBe("Cash forecast goes below zero in the week of 2026-12-28");
    expect(f.amount).toBe(9_000n);
    expect(f.detail).toContain("lowest at −$90.00 (week of 2027-01-04)");
    expect(cashFindings(weeks.map((w) => ({ ...w, closing: 1n })), fmt)).toEqual([]);
  });
});

describe("document findings", () => {
  const docs = [
    { id: "a", title: "Liability insurance", kind: "INSURANCE", expiresOn: "2026-12-01", with: "Insure Co" },
    { id: "b", title: "Health permit", kind: "PERMIT", expiresOn: "2027-01-10", with: "Downtown LLC" },
    { id: "c", title: "Lease", kind: "CONTRACT", expiresOn: "2027-06-01", with: "Landlord" },
    { id: "d", title: "Music license", kind: "LICENSE", expiresOn: "2026-12-21", with: "organization" },
  ];
  test("expired first, then the soonest; 30 days ahead at most", () => {
    const f = documentFindings(docs, "2026-12-21");
    expect(f.map((x) => x.title)).toEqual(["Liability insurance has expired", "Music license expires today", "Health permit expires in 20 days"]);
    expect(f.map((x) => x.severity)).toEqual(["bad", "warn", "warn"]);
    expect(f[2].source).toEqual({ kind: "documents", id: "b" });
  });
});

describe("scheduled labor", () => {
  const rows = [
    { shop: "Downtown", minutes: 6000, wages: 150_000n, forecastSales: 500_000n }, // 30%
    { shop: "Lakeside", minutes: 7230, wages: 200_000n, forecastSales: 400_000n }, // 50%
    { shop: "Mall", minutes: 600, wages: 15_000n, forecastSales: null },
  ];
  test("labor % per shop and overall, against the target", () => {
    const s = laborWeekSummary(rows, 3_200);
    expect(s.minutes).toBe(13_830);
    expect(s.wages).toBe(365_000n);
    expect(s.laborBp).toBe(3_889); // (150,000 + 200,000) ÷ 900,000: the Mall has no forecast
    expect(s.over.map((o) => o.shop)).toEqual(["Lakeside"]);
    expect(laborAnswer(s, "next week", 3_200, true, fmt)).toBe(
      "230.5 hours are scheduled for next week, costing about $3650.00 in wages, 38.9% of the sales expected. Above the 32.0% target: Lakeside (50.0%).",
    );
  });
  test("members see hours only", () => {
    expect(laborAnswer(laborWeekSummary(rows, 3_200), "next week", 3_200, false, fmt)).toBe("230.5 hours are scheduled for next week.");
    expect(laborAnswer(laborWeekSummary([], null), "next week", null, true, fmt)).toBe("Nothing is scheduled for next week yet.");
  });
  test("reads which week", () => {
    expect(readWeek("", "2026-12-23")).toBe("2026-12-21"); // Wednesday → Monday
    expect(readWeek("next week", "2026-12-23")).toBe("2026-12-28");
    expect(readWeek("last week", "2026-12-21")).toBe("2026-12-14");
    expect(readWeek("the week of 2026-12-06", "2026-12-21")).toBe("2026-11-30"); // a Sunday
    expect(readWeek("July", "2026-12-21")).toBeNull();
  });
});

describe("menu food cost", () => {
  test("the highest first, and the ones above target", () => {
    const items = [
      { name: "Cone", price: 450n, portionCents: 90n, foodCostBp: 2_000 },
      { name: "Sundae", price: 700n, portionCents: 245n, foodCostBp: 3_500 },
      { name: "Shake", price: 600n, portionCents: 0n, foodCostBp: null },
    ];
    const r = menuAnswer(items, 2_500);
    expect(r.over.map((o) => o.name)).toEqual(["Sundae"]);
    expect(r.answer).toBe("2 menu items costed; the highest food cost is Sundae at 35.0%. 1 is above the 25.0% target: Sundae.");
    expect(menuAnswer(items, null).answer).toContain("Set a target food cost");
    expect(menuAnswer([], 2_500).answer).toMatch(/^No menu items/);
  });
});

describe("open purchase orders", () => {
  test("drafts, sent and late", () => {
    const s = ordersSummary(
      [
        { number: "PO-0001", vendor: "Dairy Co", shop: "Downtown", status: "SENT", expected: "2026-12-18", total: 40_000n },
        { number: "PO-0002", vendor: "Cups Inc", shop: "Mall", status: "SENT", expected: "2026-12-24", total: 10_000n },
        { number: "PO-0003", vendor: "Dairy Co", shop: "Mall", status: "DRAFT", expected: null, total: 5_000n },
      ],
      "2026-12-21",
    );
    expect(s.late.map((o) => o.number)).toEqual(["PO-0001"]);
    expect(ordersAnswer(s, fmt)).toBe(
      "Open purchase orders: 2 sent and waiting to arrive ($500.00), 1 draft not sent yet ($50.00). Late: PO-0001 from Dairy Co, expected 2026-12-18.",
    );
    expect(ordersAnswer(ordersSummary([], "2026-12-21"), fmt)).toBe("No purchase orders are open.");
  });
});

describe("partly received orders", () => {
  test("count as waiting to arrive", async () => {
    const { ordersSummary } = await import("@/modules/finance/business-findings");
    const s = ordersSummary([{ number: "PO-0001", vendor: "V", shop: "S", status: "PARTIAL", expected: "2026-12-01", total: 500n }], "2026-12-10");
    expect(s.sent).toHaveLength(1);
    expect(s.late).toHaveLength(1);
  });
});
