/**
 * Availability and time off (pure, no database). A person's availability is, per weekday (0 =
 * Sunday), the times they can work; a weekday with nothing saved means any time, "off" means not
 * that day. Time off is a run of dates. Shifts outside them are warnings on the schedule, never
 * blocks (the manager may have agreed a change). Data side in ./availability-data.ts.
 */
import { cellText, parseCell, type PlannedShift, type ScheduleProblem } from "./schedule";

export type Window = { start: number; end: number };
/** Per weekday: undefined = any time, [] = not available, else the windows. */
export type WeekAvailability = Map<number, Window[]>;
export type TimeOff = { id?: string; employeeId: string; from: string; to: string; note: string };

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
/** Monday first, as the schedule grid shows them. */
export const GRID_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Reads one weekday's box: "" = any time, "off" = not available, else times like the schedule ("9-17", "9-12, 17-22"). */
export function readAvailabilityCell(text: string): { windows: Window[] | null } | { error: string } {
  const raw = text.trim();
  if (raw === "" || /^any(\s*time)?$/i.test(raw)) return { windows: null };
  if (/^(off|no|-)$/i.test(raw)) return { windows: [] };
  const read = parseCell(raw);
  if ("error" in read) return read;
  if (read.shifts.some((s) => s.breakMinutes)) return { error: `"${raw}": availability has no breaks; give just the times.` };
  return { windows: read.shifts.map((s) => ({ start: s.start, end: s.end })) };
}

/** Back to box text: null → "", [] → "off", windows → "9-17, 18-22". */
export function availabilityText(windows: readonly Window[] | null | undefined): string {
  if (windows === null || windows === undefined) return "";
  if (windows.length === 0) return "off";
  return cellText(windows.map((w) => ({ ...w, breakMinutes: 0 })));
}

/** Checks a time-off entry: dates in order, at most a year long, a short note. */
export function readTimeOff(input: { from: string; to: string; note: string }): { from: string; to: string; note: string } | { error: string } {
  const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
  const from = input.from.trim();
  const to = input.to.trim() || from;
  if (!isDate(from) || !isDate(to)) return { error: "Give the first and last day off." };
  if (to < from) return { error: "The last day off can't be before the first." };
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 > 366) return { error: "Time off can be at most a year at a time." };
  return { from, to, note: input.note.trim().slice(0, 120) };
}

const clockText = (m: number) => {
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${min ? `:${String(min).padStart(2, "0")}` : ""}${suffix}`;
};

/** Warnings for shifts on time off, on a day the person isn't available, or outside their times. */
export function availabilityProblems(
  shifts: readonly PlannedShift[],
  people: ReadonlyMap<string, string>,
  availability: ReadonlyMap<string, WeekAvailability>,
  timeOff: readonly TimeOff[],
): ScheduleProblem[] {
  const out: ScheduleProblem[] = [];
  const seen = new Set<string>();
  const add = (employeeId: string, date: string, message: string) => {
    const k = `${employeeId}|${date}|${message}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ employeeId, date, message, blocks: false });
  };
  for (const s of shifts) {
    const name = people.get(s.employeeId);
    if (!name) continue;
    const off = timeOff.find((t) => t.employeeId === s.employeeId && t.from <= s.date && s.date <= t.to);
    if (off) {
      add(s.employeeId, s.date, `${name} has time off on ${s.date}${off.note ? ` (${off.note})` : ""}.`);
      continue;
    }
    const windows = availability.get(s.employeeId)?.get(weekdayOf(s.date));
    if (windows === undefined) continue;
    const day = WEEKDAYS[weekdayOf(s.date)];
    if (windows.length === 0) {
      add(s.employeeId, s.date, `${name} isn't available on ${day}s (${s.date}).`);
      continue;
    }
    if (!windows.some((w) => w.start <= s.start && s.end <= w.end)) {
      const times = windows.map((w) => `${clockText(w.start)}–${clockText(w.end)}`).join(", ");
      add(s.employeeId, s.date, `${name} is available ${times} on ${day}s; the shift on ${s.date} is outside that.`);
    }
  }
  return out;
}
