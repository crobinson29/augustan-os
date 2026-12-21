import { describe, expect, test } from "vitest";
import { compareWeek, differenceText, timecardsFromSchedule, unapprovedWeeks } from "@/modules/scheduling/timecards";
import type { PlannedShift } from "@/modules/scheduling/schedule";

const days = ["2026-12-14", "2026-12-15", "2026-12-16"];
const people = [
  { id: "a", name: "Ann Lee" },
  { id: "b", name: "Bo Ray" },
  { id: "c", name: "Cy Fox" },
];
const s = (employeeId: string, date: string, start: number, end: number, breakMinutes = 0): PlannedShift => ({
  employeeId,
  date,
  locationId: "S1",
  start,
  end,
  breakMinutes,
});

describe("compareWeek", () => {
  test("hours per person and what differed", () => {
    const scheduled = [s("a", days[0], 540, 1020), s("a", days[1], 540, 1020), s("b", days[0], 960, 1260)];
    const worked = [
      s("a", days[0], 555, 1050), // 15 late, 30 over
      s("b", days[0], 960, 1245), // left 15 early
      s("b", days[2], 600, 840), // not scheduled
      // a on days[1]: no timecard
    ];
    const r = compareWeek(scheduled, worked, people, days);
    expect(r.people).toEqual([
      { employeeId: "a", scheduledMinutes: 960, workedMinutes: 495, difference: -465 },
      { employeeId: "b", scheduledMinutes: 300, workedMinutes: 525, difference: 225 },
    ]);
    expect(r.notes.map((n) => n.message)).toEqual([
      "Ann Lee: started 15 min late",
      "Ann Lee: stayed 30 min past the schedule",
      "Ann Lee: scheduled but no timecard",
      "Bo Ray: left 15 min early",
      "Bo Ray: worked but not scheduled",
    ]);
  });

  test("small differences aren't pointed out; breaks count as unpaid", () => {
    const r = compareWeek([s("a", days[0], 540, 1020, 30)], [s("a", days[0], 545, 1025, 30)], people, days);
    expect(r.notes).toEqual([]);
    expect(r.people[0]).toMatchObject({ scheduledMinutes: 450, workedMinutes: 450, difference: 0 });
  });

  test("early starts and a different number of shifts", () => {
    const r = compareWeek(
      [s("a", days[0], 540, 780), s("a", days[0], 1020, 1260)],
      [s("a", days[0], 510, 780)],
      people,
      days,
    );
    expect(r.notes.map((n) => n.message)).toEqual(["Ann Lee: started 30 min early", "Ann Lee: 1 shift worked, 2 scheduled"]);
  });

  test("people with neither are left out", () => {
    expect(compareWeek([], [], people, days).people).toEqual([]);
  });
});

test("differenceText", () => {
  expect(differenceText(0)).toBe("same");
  expect(differenceText(75)).toBe("+1 h 15 min");
  expect(differenceText(-30)).toBe("−30 min");
  expect(differenceText(120)).toBe("+2 h");
});

test("timecards start as a copy of the schedule", () => {
  const plan = [s("a", days[0], 540, 1020)];
  const copy = timecardsFromSchedule(plan);
  expect(copy).toEqual(plan);
  expect(copy[0]).not.toBe(plan[0]);
});

test("unapprovedWeeks lists shop-weeks with timecards that aren't approved", () => {
  const monday = (d: string) => (d < "2026-12-21" ? "2026-12-14" : "2026-12-21");
  const worked = [s("a", "2026-12-15", 540, 600), s("a", "2026-12-22", 540, 600), { ...s("b", "2026-12-15", 540, 600), locationId: "S2" }];
  expect(unapprovedWeeks(worked, new Map([["S1:2026-12-14", true]]), monday)).toEqual([
    { locationId: "S2", week: "2026-12-14" },
    { locationId: "S1", week: "2026-12-21" },
  ]);
});
