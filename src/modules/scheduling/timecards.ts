/**
 * Timecards: the hours actually worked (shifts of kind WORKED), next to the schedule. Pure
 * functions (tests in tests/timecards.test.ts); the database side is in schedule-data.ts and
 * timecard-data.ts.
 */
import { paidMinutes, type PlannedShift } from "./schedule";

/** Starting this many minutes after the scheduled start (or leaving this much before its end) is pointed out. */
export const LATE_MINUTES = 10;
/** Staying this many minutes past the scheduled end (or starting this much early) is pointed out. */
export const LONG_MINUTES = 15;

export type TimecardNote = { employeeId: string; date: string; message: string };

export type PersonWeek = {
  employeeId: string;
  scheduledMinutes: number;
  workedMinutes: number;
  /** Worked − scheduled. */
  difference: number;
};

const minutesText = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim() : `${m} min`);

/** Shifts of one person on one day, earliest first. */
function onDay(shifts: readonly PlannedShift[], employeeId: string, date: string) {
  return shifts.filter((s) => s.employeeId === employeeId && s.date === date).sort((a, b) => a.start - b.start);
}

/**
 * Compares a shop's week of timecards with its schedule: hours per person, and notes for
 * days worked but not scheduled, scheduled but not worked, and starts / ends that differ by
 * LATE_MINUTES or LONG_MINUTES. Shifts on the same day are paired in order.
 */
export function compareWeek(
  scheduled: readonly PlannedShift[],
  worked: readonly PlannedShift[],
  people: readonly { id: string; name: string }[],
  days: readonly string[],
): { people: PersonWeek[]; notes: TimecardNote[] } {
  const notes: TimecardNote[] = [];
  const rows: PersonWeek[] = [];
  for (const p of people) {
    let scheduledMinutes = 0;
    let workedMinutes = 0;
    for (const d of days) {
      const plan = onDay(scheduled, p.id, d);
      const done = onDay(worked, p.id, d);
      scheduledMinutes += plan.reduce((t, s) => t + paidMinutes(s), 0);
      workedMinutes += done.reduce((t, s) => t + paidMinutes(s), 0);
      const note = (message: string) => notes.push({ employeeId: p.id, date: d, message: `${p.name}: ${message}` });
      if (plan.length && !done.length) {
        note("scheduled but no timecard");
        continue;
      }
      if (done.length && !plan.length) {
        note("worked but not scheduled");
        continue;
      }
      for (let i = 0; i < Math.min(plan.length, done.length); i++) {
        const late = done[i].start - plan[i].start;
        const over = done[i].end - plan[i].end;
        if (late >= LATE_MINUTES) note(`started ${minutesText(late)} late`);
        if (-late >= LONG_MINUTES) note(`started ${minutesText(-late)} early`);
        if (-over >= LATE_MINUTES) note(`left ${minutesText(-over)} early`);
        if (over >= LONG_MINUTES) note(`stayed ${minutesText(over)} past the schedule`);
      }
      if (done.length !== plan.length) note(`${done.length} shift${done.length === 1 ? "" : "s"} worked, ${plan.length} scheduled`);
    }
    if (scheduledMinutes || workedMinutes) rows.push({ employeeId: p.id, scheduledMinutes, workedMinutes, difference: workedMinutes - scheduledMinutes });
  }
  return { people: rows, notes };
}

/** "+1 h 15 min", "−30 min", "same". */
export function differenceText(minutes: number): string {
  if (minutes === 0) return "same";
  return `${minutes > 0 ? "+" : "−"}${minutesText(Math.abs(minutes))}`;
}

/**
 * Timecards start from the schedule: copies scheduled shifts as worked, for a week with no
 * timecards yet (the manager then changes what was different).
 */
export function timecardsFromSchedule(scheduled: readonly PlannedShift[]): PlannedShift[] {
  return scheduled.map((s) => ({ ...s }));
}

/**
 * Which Monday weeks of a pay period have approved timecards at every shop that has any:
 * `weeks` maps "locationId:monday" → approved or not. Returns the weeks (Mondays) that still
 * need approving, so a pay run filled from timecards can say so.
 */
export function unapprovedWeeks(
  worked: readonly PlannedShift[],
  approved: ReadonlyMap<string, boolean>,
  mondayOf: (date: string) => string,
): { locationId: string; week: string }[] {
  const seen = new Map<string, { locationId: string; week: string }>();
  for (const s of worked) {
    const week = mondayOf(s.date);
    const key = `${s.locationId}:${week}`;
    if (!approved.get(key)) seen.set(key, { locationId: s.locationId, week });
  }
  return [...seen.values()].sort((a, b) => a.week.localeCompare(b.week) || a.locationId.localeCompare(b.locationId));
}
