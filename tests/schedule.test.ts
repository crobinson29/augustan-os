import { describe, expect, it } from "vitest";
import {
  cellText,
  checkSchedule,
  copyWeek,
  costShifts,
  forecastFor,
  laborByDay,
  laborPercent,
  paidMinutes,
  parseCell,
  parseShift,
  parseTime,
  payWeekHours,
  periodHours,
  readTargetLabor,
  readableShift,
  shiftText,
  staffScheduleRows,
  wagesFor,
  weekDays,
  type EmployeeInfo,
  type PlannedShift,
} from "@/modules/scheduling/schedule";

const hired = (date: string, rate: bigint) => ({ kind: "HIRE" as const, effectiveOn: date, newRate: rate });

const ann: EmployeeInfo = { id: "a", name: "Ann", history: [hired("2026-01-01", 1000n)] };
const ben: EmployeeInfo = { id: "b", name: "Ben", history: [hired("2026-01-01", 1200n), { kind: "TERMINATION", effectiveOn: "2026-12-16", newRate: 1200n }] };

function shift(employeeId: string, date: string, text: string, locationId = "s1"): PlannedShift {
  const read = parseShift(text);
  if ("error" in read) throw new Error(read.error);
  return { ...read.shift, employeeId, date, locationId };
}

describe("parseTime", () => {
  it("reads 24-hour and a/p times", () => {
    expect(parseTime("9")?.minutes).toBe(540);
    expect(parseTime("9:30")?.minutes).toBe(570);
    expect(parseTime("930")?.minutes).toBe(570);
    expect(parseTime("17")?.minutes).toBe(1020);
    expect(parseTime("5p")?.minutes).toBe(1020);
    expect(parseTime("12a")?.minutes).toBe(0);
    expect(parseTime("12pm")?.minutes).toBe(720);
    expect(parseTime("24")?.minutes).toBe(1440);
  });
  it("refuses nonsense", () => {
    expect(parseTime("25")).toBeNull();
    expect(parseTime("9:75")).toBeNull();
    expect(parseTime("13p")).toBeNull();
    expect(parseTime("noon")).toBeNull();
  });
});

describe("parseShift", () => {
  it("reads simple shifts and breaks", () => {
    expect(parseShift("9-17")).toEqual({ shift: { start: 540, end: 1020, breakMinutes: 0 } });
    expect(parseShift("9:30a-2p/30")).toEqual({ shift: { start: 570, end: 840, breakMinutes: 30 } });
  });
  it("reads 9-5 as afternoon and 18-2 as past midnight", () => {
    expect(parseShift("9-5")).toEqual({ shift: { start: 540, end: 1020, breakMinutes: 0 } });
    expect(parseShift("18-2")).toEqual({ shift: { start: 1080, end: 1560, breakMinutes: 0 } });
    expect(parseShift("10p-2a")).toEqual({ shift: { start: 1320, end: 1560, breakMinutes: 0 } });
  });
  it("refuses long shifts and breaks as long as the shift", () => {
    expect(parseShift("6-23")).toHaveProperty("error");
    expect(parseShift("9-10/60")).toHaveProperty("error");
    expect(parseShift("nine to five")).toHaveProperty("error");
  });
  it("round-trips through shiftText", () => {
    for (const t of ["9-17", "9:30-14/30", "18-2", "0-8", "16-24"]) {
      const read = parseShift(t);
      if ("error" in read) throw new Error(read.error);
      expect(shiftText(read.shift)).toBe(t);
    }
  });
});

describe("parseCell", () => {
  it("reads empty, off and several shifts", () => {
    expect(parseCell("")).toEqual({ shifts: [] });
    expect(parseCell("off")).toEqual({ shifts: [] });
    const two = parseCell("17-21, 9-13");
    expect("shifts" in two && two.shifts.map((s) => s.start)).toEqual([540, 1020]);
    expect("shifts" in two && cellText(two.shifts)).toBe("9-13, 17-21");
  });
  it("refuses overlapping shifts in one cell", () => {
    expect(parseCell("9-14, 13-17")).toHaveProperty("error");
  });
});

describe("paid minutes and wages", () => {
  it("leaves out the unpaid break", () => {
    expect(paidMinutes({ start: 540, end: 1020, breakMinutes: 30 })).toBe(450);
  });
  it("works out wages to the cent", () => {
    expect(wagesFor(450, 1000n)).toBe(7500n); // 7.5 h × $10
    expect(wagesFor(50, 725n)).toBe(604n); // 0.8333 h × $7.25 = $6.0417
    expect(wagesFor(60, 1000n, true)).toBe(1500n);
  });
});

describe("costShifts", () => {
  it("pays minutes past 40 hours a week at time and a half, in time order", () => {
    const week = weekDays("2026-12-07");
    const shifts = week.slice(0, 5).map((d) => shift("a", d, "8-17")); // 9 h × 5 = 45 h
    const costs = costShifts(shifts, [ann]);
    expect(costs.map((c) => c.overtimeMinutes)).toEqual([0, 0, 0, 0, 300]);
    expect(costs.reduce((t, c) => t + c.wages, 0n)).toBe(40n * 1000n + 5n * 1500n);
  });
  it("starts the overtime count again each Monday", () => {
    const shifts = [...weekDays("2026-12-07"), ...weekDays("2026-12-14")].map((d) => shift("a", d, "9-15")); // 6 h × 7 = 42 h a week
    const costs = costShifts(shifts, [ann]);
    expect(costs.filter((c) => c.overtimeMinutes > 0).map((c) => [c.date, c.overtimeMinutes])).toEqual([
      ["2026-12-13", 120],
      ["2026-12-20", 120],
    ]);
  });
  it("costs nothing on a day someone isn't employed", () => {
    const costs = costShifts([shift("b", "2026-12-17", "9-17")], [ben]);
    expect(costs[0].wages).toBe(0n);
  });
  it("adds up per day", () => {
    const costs = costShifts([shift("a", "2026-12-07", "9-17"), shift("b", "2026-12-07", "9-13")], [ann, ben]);
    expect(laborByDay(costs, ["2026-12-07", "2026-12-08"])).toEqual([
      { date: "2026-12-07", minutes: 720, wages: 8000n + 4800n, shifts: 2 },
      { date: "2026-12-08", minutes: 0, wages: 0n, shifts: 0 },
    ]);
  });
});

describe("checkSchedule", () => {
  it("blocks overlaps, also with another shop and past midnight", () => {
    const problems = checkSchedule(
      [shift("a", "2026-12-07", "18-2"), shift("a", "2026-12-08", "1-6", "s2")],
      [ann],
      "2026-12-07",
    );
    expect(problems).toHaveLength(1);
    expect(problems[0].blocks).toBe(true);
    expect(problems[0].message).toContain("another shop");
  });
  it("blocks days someone isn't employed", () => {
    const problems = checkSchedule([shift("b", "2026-12-17", "9-17")], [ben], "2026-12-14");
    expect(problems).toEqual([{ employeeId: "b", date: "2026-12-17", message: "Ben doesn't work here on 2026-12-17.", blocks: true }]);
  });
  it("warns about overtime and short rests without blocking", () => {
    const days = weekDays("2026-12-07");
    const shifts = [...days.slice(0, 5).map((d) => shift("a", d, "8-17")), shift("a", days[5], "0-4")];
    const problems = checkSchedule(shifts, [ann], days[0]);
    expect(problems.every((p) => !p.blocks)).toBe(true);
    expect(problems.map((p) => p.message)).toEqual([
      "Ann has less than 8 hours off before the shift on 2026-12-12.",
      "Ann is scheduled 49 hours: 9 of them overtime (time and a half).",
    ]);
  });
});

describe("forecast and labor %", () => {
  const lastYear = new Map([["2025-12-08", 100000n]]);
  it("uses the same weekday last year, then the budget", () => {
    expect(forecastFor("2026-12-07", lastYear, () => 50000n)).toEqual({ sales: 100000n, basis: "last year" });
    expect(forecastFor("2026-12-08", lastYear, () => 50000n)).toEqual({ sales: 50000n, basis: "budget" });
    expect(forecastFor("2026-12-08", lastYear, () => null)).toBeNull();
  });
  it("works labor out as basis points of sales", () => {
    expect(laborPercent(28000n, 100000n)).toBe(2800);
    expect(laborPercent(28000n, 0n)).toBeNull();
    expect(laborPercent(28000n, null)).toBeNull();
  });
  it("reads a labor target", () => {
    expect(readTargetLabor("28")).toEqual({ bp: 2800 });
    expect(readTargetLabor("28.5%")).toEqual({ bp: 2850 });
    expect(readTargetLabor("")).toEqual({ bp: null });
    expect(readTargetLabor("abc")).toHaveProperty("error");
    expect(readTargetLabor("0")).toHaveProperty("error");
  });
});

describe("hours for pay runs", () => {
  it("splits by pay week from the period's first day", () => {
    // Period starts Saturday 2026-11-28; two weeks.
    const shifts = [shift("a", "2026-11-28", "9-17"), shift("a", "2026-12-04", "9-13/30"), shift("a", "2026-12-05", "9-17"), shift("a", "2026-12-12", "9-17")];
    expect(payWeekHours(shifts, "2026-11-28", "2026-12-11", 2)).toEqual([1150, 800]);
  });
  it("counts overtime per Monday week for monthly pay", () => {
    const shifts = weekDays("2026-12-07").map((d) => shift("a", d, "9-16")); // 7 h × 7 = 49 h
    expect(periodHours(shifts, "2026-12-01", "2026-12-31")).toEqual({ regular: 4000, overtime: 900 });
  });
});

describe("copyWeek", () => {
  it("moves shifts on 7 days and leaves out people who have left", () => {
    const copied = copyWeek([shift("a", "2026-12-07", "9-17"), shift("b", "2026-12-10", "9-17")], [ann, ben]);
    expect(copied.shifts.map((s) => [s.employeeId, s.date])).toEqual([["a", "2026-12-14"]]);
    expect(copied.skipped).toEqual(["Ben"]);
  });
});

describe("staff download", () => {
  it("writes readable times and no pay", () => {
    expect(readableShift({ start: 570, end: 1020, breakMinutes: 30 })).toBe("9:30 AM–5 PM (30 min break)");
    expect(readableShift({ start: 1320, end: 1500, breakMinutes: 0 })).toBe("10 PM–1 AM");
    expect(readableShift({ start: 0, end: 720, breakMinutes: 0 })).toBe("12 AM–12 PM");
    const rows = staffScheduleRows([{ id: "a", name: "Ann", jobTitle: "Crew" }], weekDays("2026-12-07"), [shift("a", "2026-12-08", "9-13"), shift("a", "2026-12-08", "17-21")]);
    expect(rows[0]).toEqual(["Name", "Job", "Mon 2026-12-07", "Tue 2026-12-08", "Wed 2026-12-09", "Thu 2026-12-10", "Fri 2026-12-11", "Sat 2026-12-12", "Sun 2026-12-13", "Hours"]);
    expect(rows[1]).toEqual(["Ann", "Crew", "", "9 AM–1 PM, 5 PM–9 PM", "", "", "", "", "", "8"]);
  });
});

describe("staffShiftsEmail", () => {
  it("lists every day, off days and hours, with the shop only when there are several", async () => {
    const { staffShiftsEmail, weekDays } = await import("@/modules/scheduling/schedule");
    const days = weekDays("2026-12-28");
    const one = staffShiftsEmail({ firstName: "Ana", company: "Demo LLC", shopName: "Downtown", days, shifts: [{ date: "2026-12-28", start: 540, end: 1020, breakMinutes: 30, shopName: "Downtown" }] });
    expect(one.subject).toBe("Your shifts for the week of Mon, Dec 28 (Downtown)");
    expect(one.text).toContain("Mon, Dec 28 9 AM–5 PM (30 min break)");
    expect(one.text).toContain("Tue, Dec 29 Off");
    expect(one.text).toContain("Total: 7.5 hours.");
    expect(one.text).not.toContain(" at Downtown");
    const two = staffShiftsEmail({ firstName: "Ana", company: "Demo LLC", shopName: "Downtown", days, shifts: [
      { date: "2026-12-28", start: 540, end: 780, breakMinutes: 0, shopName: "Downtown" },
      { date: "2026-12-29", start: 960, end: 1320, breakMinutes: 0, shopName: "Mall" },
    ] });
    expect(two.text).toContain("4 PM–10 PM at Mall");
  });
});
