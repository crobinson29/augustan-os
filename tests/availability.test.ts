import { describe, expect, it } from "vitest";
import { availabilityProblems, availabilityText, readAvailabilityCell, readTimeOff, type WeekAvailability } from "@/modules/scheduling/availability";

const shift = (date: string, start: number, end: number) => ({ employeeId: "e1", locationId: "s1", date, start, end, breakMinutes: 0 });
const people = new Map([["e1", "Sam Demo"]]);

describe("availability", () => {
  it("reads a weekday's box", () => {
    expect(readAvailabilityCell("")).toEqual({ windows: null });
    expect(readAvailabilityCell("any")).toEqual({ windows: null });
    expect(readAvailabilityCell("off")).toEqual({ windows: [] });
    expect(readAvailabilityCell("9-17")).toEqual({ windows: [{ start: 540, end: 1020 }] });
    expect(readAvailabilityCell("17-22, 9-12")).toEqual({ windows: [{ start: 540, end: 720 }, { start: 1020, end: 1320 }] });
    expect(readAvailabilityCell("9-17/30")).toHaveProperty("error");
    expect(readAvailabilityCell("banana")).toHaveProperty("error");
  });
  it("writes it back", () => {
    expect(availabilityText(null)).toBe("");
    expect(availabilityText([])).toBe("off");
    expect(availabilityText([{ start: 540, end: 1020 }])).toBe("9-17");
  });
  it("checks time off", () => {
    expect(readTimeOff({ from: "2026-12-24", to: "", note: " Holiday " })).toEqual({ from: "2026-12-24", to: "2026-12-24", note: "Holiday" });
    expect(readTimeOff({ from: "2026-12-24", to: "2026-12-20", note: "" })).toHaveProperty("error");
    expect(readTimeOff({ from: "2026-01-01", to: "2027-06-01", note: "" })).toHaveProperty("error");
  });
  it("warns about shifts on time off, days off and outside the times", () => {
    // 2026-12-22 is a Tuesday (2), 2026-12-23 a Wednesday (3), 2026-12-24 a Thursday (4).
    const avail = new Map<string, WeekAvailability>([["e1", new Map([[2, [{ start: 540, end: 900 }]], [3, []]])]]);
    const timeOff = [{ employeeId: "e1", from: "2026-12-24", to: "2026-12-26", note: "Family" }];
    const problems = availabilityProblems(
      [shift("2026-12-22", 600, 840), shift("2026-12-22", 840, 960), shift("2026-12-23", 600, 700), shift("2026-12-24", 600, 700), shift("2026-12-21", 0, 1440)],
      people,
      avail,
      timeOff,
    );
    expect(problems.map((p) => p.message)).toEqual([
      "Sam Demo is available 9am–3pm on Tuesdays; the shift on 2026-12-22 is outside that.",
      "Sam Demo isn't available on Wednesdays (2026-12-23).",
      "Sam Demo has time off on 2026-12-24 (Family).",
    ]);
    expect(problems.every((p) => !p.blocks)).toBe(true);
  });
});
