import { describe, expect, it } from "vitest";
import { buildDemoShifts, demoScheduleWeeks } from "../prisma/demo-schedule";
import { checkSchedule, paidMinutes } from "@/modules/scheduling/schedule";
import { buildDemoStaff } from "../prisma/demo-staff";

const staff = buildDemoStaff(["S1", "S2", "S3", "S4"]);

function shopShifts(code: string) {
  const people = staff.filter((p) => p.shopCode === code).map((p, i) => ({ ...p, key: `${code}-${i}` }));
  return { people, shifts: buildDemoShifts(people) };
}

describe("demo schedule", () => {
  it("is the same every time", () => {
    expect(shopShifts("S1").shifts).toEqual(shopShifts("S1").shifts);
  });
  it("schedules nobody outside their employment and has no overlaps or blocking problems", () => {
    for (const code of ["S1", "S2", "S3", "S4"]) {
      const { people, shifts } = shopShifts(code);
      for (const first of demoScheduleWeeks) {
        const info = people.map((p) => ({ id: p.key, name: p.firstName, history: p.changes }));
        const week = shifts.filter((s) => s.date >= first && s.date <= addDays(first, 6)).map((s) => ({ ...s, employeeId: s.key, locationId: code }));
        expect(checkSchedule(week, info, first).filter((p) => p.blocks)).toEqual([]);
      }
      // Seasonal workers left in September, so they have no shifts.
      const left = people.filter((p) => p.terminatedOn !== null).map((p) => p.key);
      expect(shifts.some((s) => left.includes(s.key))).toBe(false);
    }
  });
  it("gives every shop about 120–260 hours a week", () => {
    for (const code of ["S1", "S2", "S3", "S4"]) {
      const { shifts } = shopShifts(code);
      const week = shifts.filter((s) => s.date >= "2026-12-14" && s.date <= "2026-12-20");
      const hours = week.reduce((t, s) => t + paidMinutes(s), 0) / 60;
      expect(hours).toBeGreaterThan(120);
      expect(hours).toBeLessThan(260);
    }
  });
});

function addDays(day: string, n: number) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
