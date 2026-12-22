import { describe, expect, it } from "vitest";
import { addDays } from "@/modules/finance/flash";
import { dayNotes, dayRows, daySales, forecastDays, trendBp, withTrend } from "@/modules/finance/daily-forecast";

const today = "2026-12-22";
/** Every day for a year and a bit: last year $1,000 a day, the last 28 days $1,100. */
function history(recent = 110_000n, before = 100_000n) {
  const m = new Map<string, bigint>();
  for (let i = 1; i <= 400; i++) m.set(addDays(today, -i), i <= 28 ? recent : before);
  return m;
}

describe("forecast by day", () => {
  it("works out the recent trend against the same days a year earlier", () => {
    expect(trendBp(history(), today)).toBe(1000);
    expect(trendBp(history(10_000n), today)).toBe(-5000); // held to −50%
    expect(trendBp(new Map(), today)).toBe(0);
  });
  it("takes the same weekday last year times the trend", () => {
    const h = history();
    h.set(addDays(today, -364), 200_000n);
    expect(daySales(today, today, h, 1000, () => null)).toEqual({ sales: 220_000n, basis: "last year" });
    expect(withTrend(333n, 1500)).toBe(383n);
  });
  it("falls back to the budget, then the same weekday in recent weeks", () => {
    const h = new Map<string, bigint>([[addDays(today, -7), 90_000n], [addDays(today, -14), 110_000n], [addDays(today, -3), 5n]]);
    expect(daySales(today, today, h, 0, () => 50_000n)).toEqual({ sales: 50_000n, basis: "budget" });
    expect(daySales(today, today, h, 0, () => null)).toEqual({ sales: 100_000n, basis: "recent weeks" });
    expect(daySales(today, today, new Map(), 0, () => null)).toBeNull();
  });
  it("lists the next 14 days from today", () => {
    const d = forecastDays(today);
    expect(d).toHaveLength(14);
    expect(d[0]).toBe(today);
    expect(d[13]).toBe("2027-01-04");
  });
  it("adds shops up per day with labor as a share of expected sales", () => {
    const rows = dayRows(["2026-12-22"], ["A", "B"], (_d, s) =>
      s === "A" ? { sales: { sales: 100_000n, basis: "last year" }, minutes: 600, wages: 30_000n } : { sales: null, minutes: 0, wages: 0n },
    );
    expect(rows[0]).toMatchObject({ sales: 100_000n, minutes: 600, wages: 30_000n, laborBp: 3000, unknownShops: 1 });
    expect(dayNotes(rows, 2500, true)).toEqual([{ date: "2026-12-22", text: "Scheduled labor is above the target.", tone: "bad" }]);
    expect(dayNotes(rows, 2500, false)).toEqual([]);
    const empty = dayRows(["2026-12-23"], ["A"], () => ({ sales: { sales: 1n, basis: "budget" }, minutes: 0, wages: 0n }));
    expect(dayNotes(empty, null, false)[0].text).toMatch(/nobody is scheduled/);
  });
});
