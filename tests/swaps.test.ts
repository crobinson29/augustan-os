import { describe, expect, it } from "vitest";
import { offerProblem, overlaps, shiftLabel, takeProblem } from "@/modules/scheduling/swaps";

const s = (date: string, start: number, end: number) => ({ date, start, end, breakMinutes: 0 });

describe("shift swaps", () => {
  it("finds overlaps, also past midnight", () => {
    expect(overlaps(s("2026-12-22", 600, 900), s("2026-12-22", 840, 1000))).toBe(true);
    expect(overlaps(s("2026-12-22", 600, 900), s("2026-12-22", 900, 1000))).toBe(false);
    expect(overlaps(s("2026-12-22", 1080, 1560), s("2026-12-23", 60, 300))).toBe(true); // 6pm–2am vs 1am next day
    expect(overlaps(s("2026-12-23", 60, 300), s("2026-12-22", 1080, 1560))).toBe(true);
    expect(overlaps(s("2026-12-23", 180, 300), s("2026-12-22", 1080, 1560))).toBe(false);
  });
  it("offers only upcoming shifts in published weeks, up to two weeks ahead", () => {
    expect(offerProblem(s("2026-12-23", 600, 900), "2026-12-22", 700, true)).toBeNull();
    expect(offerProblem(s("2026-12-22", 600, 900), "2026-12-22", 700, true)).toMatch(/already started/);
    expect(offerProblem(s("2027-01-06", 600, 900), "2026-12-22", 700, true)).toMatch(/two weeks/);
    expect(offerProblem(s("2026-12-23", 600, 900), "2026-12-22", 700, false)).toMatch(/published/);
  });
  it("lets a coworker take it when they're free", () => {
    const base = { offer: s("2026-12-23", 600, 900), offeredBy: "a", taker: "b", employed: true, takerShifts: [], today: "2026-12-22", nowMinute: 0 };
    expect(takeProblem(base)).toBeNull();
    expect(takeProblem({ ...base, taker: "a" })).toMatch(/own shift/);
    expect(takeProblem({ ...base, employed: false })).toMatch(/staff/);
    expect(takeProblem({ ...base, takerShifts: [s("2026-12-23", 840, 1000)] })).toMatch(/already work/);
  });
  it("labels a shift", () => {
    expect(shiftLabel(s("2026-12-22", 960, 1320))).toBe("Tue, Dec 22, 4pm–10pm");
  });
});
