import { describe, expect, it } from "vitest";
import {
  assignWeek,
  dayIndex,
  readOpenHours,
  sizeDay,
  slotsFromHours,
  usualMinutesBy,
  usualSlots,
  type Person,
  type Slot,
} from "@/modules/scheduling/auto-schedule";
import { parseShift, type PlannedShift } from "@/modules/scheduling/schedule";
import type { WeekAvailability } from "@/modules/scheduling/availability";

const shift = (employeeId: string, date: string, start: number, end: number, breakMinutes = 0): PlannedShift => ({
  employeeId,
  date,
  locationId: "S1",
  start,
  end,
  breakMinutes,
});
const h = (n: number) => n * 60;

// Two past weeks (Mondays 2026-11-30 and 2026-12-07): a manager Mon 9-17, crew Mon 11-15 ×2 one week, ×1 the other.
const history = [
  shift("mgr", "2026-11-30", h(9), h(17), 30),
  shift("ann", "2026-11-30", h(11), h(15)),
  shift("bo", "2026-11-30", h(11), h(15)),
  shift("mgr", "2026-12-07", h(9), h(17), 30),
  shift("ann", "2026-12-07", h(11), h(15)),
  shift("ann", "2026-12-12", h(16), h(22)), // Saturday
];

describe("usual shifts", () => {
  it("counts each time as often as in an average week", () => {
    expect(dayIndex("2026-11-30")).toBe(0);
    expect(dayIndex("2026-12-06")).toBe(6);
    const slots = usualSlots(history, (id) => id === "mgr");
    const monday = slots.get(0)!;
    // Manager once; crew 11-15 three times over two weeks rounds to 2 (1.5 → 2).
    expect(monday.map((s) => [s.manager, s.start, s.end])).toEqual([
      [true, h(9), h(17)],
      [false, h(11), h(15)],
      [false, h(11), h(15)],
    ]);
    expect(monday[1].usual).toEqual(["ann", "bo"]);
    // Saturday's shift happened once in two weeks: 0.5 rounds to 1.
    expect(slots.get(5)).toHaveLength(1);
    expect(usualSlots([], () => false).size).toBe(0);
  });

  it("averages each person's weekly minutes", () => {
    const m = usualMinutesBy(history);
    expect(m.get("ann")).toBe((h(4) + h(4) + h(6)) / 2);
    expect(m.get("mgr")).toBe(h(7.5));
  });

  it("makes shifts from opening hours", () => {
    const short = slotsFromHours(h(11), h(18), 2);
    expect(short).toHaveLength(2);
    expect(short[0]).toMatchObject({ start: h(11), end: h(18), breakMinutes: 30 });
    const long = slotsFromHours(h(11), h(22), 1);
    expect(long.map((s) => [s.start, s.end])).toEqual([
      [h(11), h(16.5)],
      [h(16.5), h(22)],
    ]);
    // Past midnight.
    expect(slotsFromHours(h(18), h(2), 1)[0]).toMatchObject({ start: h(18), end: h(26) });
    const read = readOpenHours("11-22", parseShift);
    expect(read).toEqual({ open: h(11), close: h(22) });
    expect(readOpenHours("nonsense", parseShift)).toHaveProperty("error");
  });
});

const crew = (start: number, end: number, usual: string[] = []): Slot => ({ start, end, breakMinutes: 0, manager: false, usual });
const mgrSlot: Slot = { start: h(9), end: h(17), breakMinutes: 30, manager: true, usual: ["mgr"] };

describe("sizing a day", () => {
  const day = [mgrSlot, crew(h(11), h(15)), crew(h(11), h(15)), crew(h(16), h(22))];

  it("keeps the usual shifts when sales are as usual or unknown", () => {
    expect(sizeDay(day, { usualSales: 100000n, expected: 100000n, targetBp: null, crewRateCents: null })).toEqual({ slots: day, note: null });
    expect(sizeDay(day, { usualSales: null, expected: null, targetBp: null, crewRateCents: null }).slots).toHaveLength(4);
  });

  it("adds crew shifts on a busier day, up to double", () => {
    const r = sizeDay(day, { usualSales: 100000n, expected: 150000n, targetBp: null, crewRateCents: null });
    // Usual 7.5 + 4 + 4 + 6 = 21.5 h; × 1.5 = 32.25 h → three more 4-hour shifts.
    expect(r.slots.length).toBe(7);
    expect(r.note).toBe("Busier than usual: 3 more crew shifts.");
    expect(r.slots.filter((s) => s.start === h(11))).toHaveLength(5);
  });

  it("drops crew shifts on a quieter day, keeping managers and one at each time", () => {
    const r = sizeDay(day, { usualSales: 100000n, expected: 20000n, targetBp: null, crewRateCents: null });
    expect(r.slots.map((s) => [s.manager, s.start])).toEqual([
      [true, h(9)],
      [false, h(11)],
      [false, h(16)],
    ]);
    expect(r.note).toBe("Quieter than usual: 1 fewer crew shift.");
  });

  it("holds to the labor target, counting the manager's wages first", () => {
    // $1,000 × 25% = $250; the manager's 7.5 h at $20 = $150; $100 left at $15/h = 400 crew minutes:
    // the crew's 14 h come down to the two that cover 11-15 and 16-22 (10 h), still over.
    const r = sizeDay(day, { usualSales: 100000n, expected: 100000n, targetBp: 2500, crewRateCents: 1500n, managerRateCents: 2000n });
    expect(r.slots).toHaveLength(3);
    expect(r.note).toBe("Held to the labor target: 1 fewer crew shift; still over the labor target with the fewest shifts that cover the day.");
    // A target with room for everyone changes nothing.
    const roomy = sizeDay(day, { usualSales: 100000n, expected: 100000n, targetBp: 5000, crewRateCents: 1500n, managerRateCents: 2000n });
    expect(roomy).toEqual({ slots: day, note: null });
  });
});

const person = (id: string, opts: Partial<Person> = {}): Person => ({
  id,
  name: id,
  manager: false,
  rateOn: () => 1500n,
  usualMinutes: null,
  ...opts,
});

describe("assigning people", () => {
  const monday = "2026-12-14";
  const none = new Map<string, WeekAvailability>();

  it("prefers whoever usually works the shift, managers on manager shifts", () => {
    const r = assignWeek(
      [{ date: monday, slots: [crew(h(11), h(15), ["bo", "ann"]), mgrSlot] }],
      [person("ann"), person("bo"), person("mgr", { manager: true, rateOn: () => 2200n })],
      "S1",
      monday,
      none,
      [],
    );
    expect(r.unfilled).toEqual([]);
    expect(r.shifts.map((s) => [s.employeeId, s.start])).toEqual([
      ["mgr", h(9)],
      ["bo", h(11)],
    ]);
  });

  it("skips time off, unavailable days, people not employed and other shops' overlaps", () => {
    const availability = new Map<string, WeekAvailability>([["bo", new Map([[1, []]])]]); // Bo is off Mondays
    const r = assignWeek(
      [{ date: monday, slots: [crew(h(11), h(15)), crew(h(11), h(15)), crew(h(11), h(15)), crew(h(11), h(15))] }],
      [person("ann"), person("bo"), person("cy", { rateOn: () => null }), person("di"), person("ed")],
      "S1",
      monday,
      availability,
      [{ employeeId: "ann", from: monday, to: monday, note: "trip" }],
      [{ ...shift("di", monday, h(12), h(14)), locationId: "S2" }],
    );
    expect(r.shifts.map((s) => s.employeeId)).toEqual(["ed"]);
    expect(r.unfilled).toHaveLength(3);
  });

  it("keeps 8 hours between shifts and never goes over 40 hours", () => {
    const days = [
      { date: monday, slots: [crew(h(16), h(24))] },
      { date: "2026-12-15", slots: [crew(h(6), h(12))] }, // only 6 hours after midnight
    ];
    const r = assignWeek(days, [person("ann")], "S1", monday, none, []);
    expect(r.shifts).toHaveLength(1);
    expect(r.unfilled[0].date).toBe("2026-12-15");

    const long = Array.from({ length: 6 }, (_, i) => ({ date: `2026-12-${14 + i}`, slots: [crew(h(9), h(17))] }));
    const r2 = assignWeek(long, [person("ann")], "S1", monday, none, []);
    expect(r2.shifts).toHaveLength(5); // 5 × 8 h = 40 h
  });

  it("spreads hours toward each person's usual week, then the lower rate", () => {
    const days = [
      { date: monday, slots: [crew(h(9), h(13))] },
      { date: "2026-12-15", slots: [crew(h(9), h(13))] },
    ];
    const r = assignWeek(days, [person("ann", { rateOn: () => 1400n }), person("bo", { rateOn: () => 1700n })], "S1", monday, none, []);
    // Monday: equal hours, Ann is cheaper; Tuesday: Bo is further below usual.
    expect(r.shifts.map((s) => s.employeeId)).toEqual(["ann", "bo"]);
  });
});
