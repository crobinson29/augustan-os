/**
 * Demo schedule for the fictional Demo Creamery: five weeks of shifts per shop around
 * December 2026. Pure (no database) so it can be tested; seed.ts saves it. Shifts are not
 * part of the books, so every other demo number stays the same.
 */
import { parseShift, weekDays } from "../src/modules/scheduling/schedule";

/** Monday of each demo week; the last one is saved but not published yet. */
export const demoScheduleWeeks = ["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"] as const;
export const demoPublishedWeeks = demoScheduleWeeks.slice(0, 4);
/** Labor target for the demo company: 30% of sales. */
export const DEMO_TARGET_LABOR_BP = 3000;

export type DemoShiftPerson = { key: string; jobTitle: string; hiredOn: string; terminatedOn: string | null };
export type DemoShift = { key: string; date: string; start: number; end: number; breakMinutes: number };

function shiftOf(text: string) {
  const read = parseShift(text);
  if ("error" in read) throw new Error(read.error);
  return read.shift;
}

/**
 * One shop's shifts. Winter hours are 11 to 9. The manager works Tuesday to Saturday,
 * 10–6 with a 30-minute break; shift leads close two evenings; crew work three 4-hour
 * shifts, mornings or evenings. Days off rotate with each person's place in the list, so
 * the result is the same every time. Nobody is scheduled outside their employment.
 */
export function buildDemoShifts(people: readonly DemoShiftPerson[], weeks: readonly string[] = demoScheduleWeeks): DemoShift[] {
  const out: DemoShift[] = [];
  people.forEach((p, index) => {
    for (const first of weeks) {
      weekDays(first).forEach((date, d) => {
        if (date < p.hiredOn || (p.terminatedOn !== null && date > p.terminatedOn)) return;
        let text: string | null = null;
        if (p.jobTitle === "Manager") text = d >= 1 && d <= 5 ? "10-18/30" : null;
        else if (p.jobTitle === "Shift lead") text = (index + d) % 7 < 2 ? "15-21" : null;
        else if ((index * 3 + d) % 7 < 3) text = (index + d) % 2 === 0 ? "11-15" : "17-21";
        if (text) out.push({ key: p.key, date, ...shiftOf(text) });
      });
    }
  });
  return out;
}

/** Demo timecards: the four finished weeks; the first three approved, the last waiting for approval. */
export const demoTimecardWeeks = demoScheduleWeeks.slice(0, 4);
export const demoApprovedTimecardWeeks = demoScheduleWeeks.slice(0, 3);

/**
 * What was actually worked: each scheduled shift with small, fixed differences (a few minutes
 * late or early, sometimes staying longer), and about one shift in 40 not worked. The same
 * shifts always give the same timecards, so the demo never changes between rebuilds.
 */
export function buildDemoTimecards(shifts: readonly DemoShift[], weeks: readonly string[] = demoTimecardWeeks): DemoShift[] {
  const last = (w: string) => {
    const d = new Date(`${w}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 6);
    return d.toISOString().slice(0, 10);
  };
  const inWeeks = (date: string) => weeks.some((w) => date >= w && date <= last(w));
  const out: DemoShift[] = [];
  shifts.filter((s) => inWeeks(s.date)).forEach((s, i) => {
    if (i % 40 === 17) return; // called in sick
    const startShift = [0, 5, -5, 0, 10, 0, 15, -5, 0, 25][i % 10];
    const endShift = [0, 10, 0, -5, 20, 5, 0, 30, -15, 0][(i * 7) % 10];
    out.push({ ...s, start: s.start + startShift, end: s.end + endShift });
  });
  return out;
}
