import { describe, expect, it } from "vitest";
import {
  addMonths,
  closableMonths,
  closeChecks,
  isMonth,
  monthEnd,
  monthLabel,
  monthStart,
  readTaskTitle,
  suggestedMonth,
  whyNotClose,
  whyNotReopen,
  type CheckInput,
} from "@/modules/finance/month-close";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("month helpers", () => {
  it("finds the first and last day", () => {
    expect(monthStart("2026-11")).toEqual(d("2026-11-01"));
    expect(monthEnd("2026-11")).toEqual(d("2026-11-30"));
    expect(monthEnd("2028-02")).toEqual(d("2028-02-29"));
    expect(monthEnd("2026-12")).toEqual(d("2026-12-31"));
  });
  it("adds months across years", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });
  it("labels and validates", () => {
    expect(monthLabel("2026-11")).toBe("November 2026");
    expect(isMonth("2026-11")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
    expect(isMonth("26-1")).toBe(false);
  });
});

describe("closableMonths", () => {
  const today = d("2026-12-20");
  it("offers finished months after the last close", () => {
    expect(closableMonths({ closedThrough: d("2026-09-30"), firstEntryDate: d("2024-12-01"), today })).toEqual(["2026-11", "2026-10"]);
  });
  it("starts at the first entry when nothing is closed", () => {
    const months = closableMonths({ closedThrough: null, firstEntryDate: d("2026-08-15"), today });
    expect(months).toEqual(["2026-11", "2026-10", "2026-09", "2026-08"]);
  });
  it("offers nothing when last month is closed or there are no entries", () => {
    expect(closableMonths({ closedThrough: d("2026-11-30"), firstEntryDate: d("2024-12-01"), today })).toEqual([]);
    expect(closableMonths({ closedThrough: null, firstEntryDate: null, today })).toEqual([]);
  });
  it("suggests the next month in order, or last month at the start", () => {
    expect(suggestedMonth(["2026-11", "2026-10"], d("2026-09-30"))).toBe("2026-10");
    expect(suggestedMonth(["2026-11", "2026-10"], null)).toBe("2026-11");
    expect(suggestedMonth([], null)).toBeNull();
  });
});

const base: CheckInput = {
  month: "2026-11",
  accounts: [
    { id: "a", code: "1010", name: "Checking", reconciledThrough: d("2026-11-30") },
    { id: "b", code: "2100", name: "Card", reconciledThrough: d("2026-12-05") },
  ],
  waitingApproval: 0,
  draftPayRuns: 0,
  shops: [{ name: "North", salesDays: 30 }],
};

describe("closeChecks", () => {
  it("passes when everything is done", () => {
    const checks = closeChecks(base);
    expect(checks.every((c) => c.ok)).toBe(true);
    expect(whyNotClose(checks, [{ title: "x", done: true }])).toBeNull();
  });
  it("names accounts not reconciled through the month's end", () => {
    const checks = closeChecks({
      ...base,
      accounts: [...base.accounts, { id: "c", code: "1020", name: "Savings", reconciledThrough: d("2026-10-31") }, { id: "e", code: "1000", name: "Cash", reconciledThrough: null }],
    });
    const rec = checks.find((c) => c.key === "reconciled")!;
    expect(rec.ok).toBe(false);
    expect(rec.detail).toContain("1020 Savings");
    expect(rec.detail).toContain("1000 Cash");
    expect(rec.detail).not.toContain("1010");
  });
  it("blocks on waiting approvals and draft pay runs", () => {
    const checks = closeChecks({ ...base, waitingApproval: 2, draftPayRuns: 1 });
    expect(whyNotClose(checks, [])).toBe("First: nothing waiting for approval; pay runs approved.");
  });
  it("only warns about a shop with no sales", () => {
    const checks = closeChecks({ ...base, shops: [{ name: "North", salesDays: 30 }, { name: "Lake", salesDays: 0 }] });
    const sales = checks.find((c) => c.key === "sales")!;
    expect(sales.ok).toBe(false);
    expect(sales.blocker).toBe(false);
    expect(sales.detail).toContain("Lake");
    expect(whyNotClose(checks, [])).toBeNull();
  });
  it("needs every task ticked", () => {
    expect(whyNotClose(closeChecks(base), [{ title: "a", done: true }, { title: "b", done: false }])).toBe("Tick every task first (1 left).");
  });
});

describe("whyNotReopen", () => {
  it("owners only, newest closed month only", () => {
    expect(whyNotReopen("2026-11", d("2026-11-30"), "OWNER")).toBeNull();
    expect(whyNotReopen("2026-11", d("2026-11-30"), "ADMIN")).toMatch(/Only owners/);
    expect(whyNotReopen("2026-10", d("2026-11-30"), "OWNER")).toMatch(/newest/);
    expect(whyNotReopen("2026-10", null, "OWNER")).toMatch(/newest/);
  });
});

describe("readTaskTitle", () => {
  it("tidies and limits", () => {
    expect(readTaskTitle("  Count   the safe ")).toEqual({ title: "Count the safe" });
    expect(readTaskTitle("ab")).toHaveProperty("error");
    expect(readTaskTitle("x".repeat(121))).toHaveProperty("error");
  });
});
