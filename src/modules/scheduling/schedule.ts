// Scheduling: pure rules (no database), tested in tests/schedule.test.ts.
//
// A shift is typed into the weekly grid as text: "9-17", "9:30a-2p", "16-22/30"
// (/30 = a 30-minute unpaid break), several in one day separated by commas.
// Times are minutes after midnight of the shift's day; a shift that ends after
// midnight has an end above 1440.

import { addDays, weekStart } from "@/modules/finance/flash";
import { divRound, ratioBps } from "@/modules/finance/calculators";
import { rateOn, type PayHistoryRow } from "@/modules/payroll/employees";
import { OVERTIME_AFTER } from "@/modules/payroll/pay-runs";

export { addDays, weekStart };

export type ShiftTime = { start: number; end: number; breakMinutes: number };

/** Longest shift we accept: anything longer is almost certainly a typing mistake. */
export const MAX_SHIFT_MINUTES = 16 * 60;
/** Paid minutes in a week after which overtime starts (40 hours). */
export const WEEK_OVERTIME_MINUTES = (OVERTIME_AFTER / 100) * 60;

/** "9", "9:30", "930", "9a", "9:30pm", "17", "24" → minutes after midnight; null if unreadable. */
export function parseTime(text: string): { minutes: number; meridiem: boolean } | null {
  const m = text.trim().toLowerCase().match(/^(\d{1,2})(?::?(\d{2}))?\s*(a|am|p|pm)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  if (minute > 59) return null;
  const suffix = m[3];
  if (suffix) {
    if (hour < 1 || hour > 12) return null;
    if (hour === 12) hour = 0;
    if (suffix.startsWith("p")) hour += 12;
  } else if (hour > 24 || (hour === 24 && minute > 0)) {
    return null;
  }
  return { minutes: hour * 60 + minute, meridiem: Boolean(suffix) };
}

/** Reads one shift like "9-17", "9:30a-2p/30". */
export function parseShift(text: string): { shift: ShiftTime } | { error: string } {
  const raw = text.trim();
  const m = raw.match(/^([^-–/]+)[-–]([^/]+)(?:\/\s*(\d{1,3}))?$/);
  if (!m) return { error: `"${raw}" isn't a shift. Type it like 9-17, 9:30a-2p or 16-22/30 (/30 = 30-minute unpaid break).` };
  const from = parseTime(m[1]);
  const to = parseTime(m[2]);
  if (!from || !to) return { error: `"${raw}": the times must look like 9, 9:30, 17 or 5p.` };
  let end = to.minutes;
  const start = from.minutes;
  if (start >= 1440) return { error: `"${raw}": a shift can't start at midnight at the end of the day. Use 0 for the start of a day.` };
  if (end <= start) {
    // "9-5" with no a/p means 9 to 5 in the afternoon; otherwise it runs past midnight.
    if (!from.meridiem && !to.meridiem && end + 720 > start && end < 720) end += 720;
    else end += 1440;
  }
  const breakMinutes = m[3] ? Number(m[3]) : 0;
  const length = end - start;
  if (length > MAX_SHIFT_MINUTES) return { error: `"${raw}" is longer than 16 hours. Check it.` };
  if (breakMinutes >= length) return { error: `"${raw}": the break is as long as the shift.` };
  return { shift: { start, end, breakMinutes } };
}

/** Reads a grid cell: empty or "off" means no shift; commas separate shifts. */
export function parseCell(text: string): { shifts: ShiftTime[] } | { error: string } {
  const raw = text.trim();
  if (raw === "" || /^(off|-)$/i.test(raw)) return { shifts: [] };
  const shifts: ShiftTime[] = [];
  for (const part of raw.split(/[,;]/)) {
    if (part.trim() === "") continue;
    const read = parseShift(part);
    if ("error" in read) return read;
    shifts.push(read.shift);
  }
  shifts.sort((a, b) => a.start - b.start);
  for (let i = 1; i < shifts.length; i++) {
    if (shifts[i].start < shifts[i - 1].end) return { error: `"${raw}": two shifts on the same day overlap.` };
  }
  return { shifts };
}

function clock(minutes: number): string {
  const m = minutes % 1440;
  const h = Math.floor(m / 60);
  const min = m % 60;
  return min ? `${h}:${String(min).padStart(2, "0")}` : String(h);
}

/** Back to grid text, 24-hour: { 570, 1020, 30 } → "9:30-17/30". parseShift reads it back. */
export function shiftText(s: ShiftTime): string {
  const end = s.end === 1440 ? "24" : clock(s.end);
  return `${clock(s.start)}-${end}${s.breakMinutes ? `/${s.breakMinutes}` : ""}`;
}

export function cellText(shifts: readonly ShiftTime[]): string {
  return [...shifts].sort((a, b) => a.start - b.start).map(shiftText).join(", ");
}

/** Paid minutes of a shift. */
export function paidMinutes(s: ShiftTime): number {
  return s.end - s.start - s.breakMinutes;
}

/** 450 minutes → "7.5"; 465 → "7.75". */
export function hoursText(minutes: number): string {
  const h = Math.round((minutes / 60) * 100) / 100;
  return String(h);
}

/** Minutes to hours in hundredths, as pay runs keep them (450 → 750). */
export function minutesToHundredths(minutes: number): number {
  return Math.round((minutes * 100) / 60);
}

export type PlannedShift = ShiftTime & { employeeId: string; date: string; locationId: string };

export type EmployeeInfo = {
  id: string;
  name: string;
  history: readonly PayHistoryRow[];
};

/** A problem found in a week's schedule. Blockers stop saving; the rest are warnings. */
export type ScheduleProblem = { employeeId: string; date: string | null; message: string; blocks: boolean };

function absolute(s: PlannedShift, weekFirst: string): { from: number; to: number } {
  const day = Math.round((Date.parse(s.date) - Date.parse(weekFirst)) / 86_400_000);
  return { from: day * 1440 + s.start, to: day * 1440 + s.end };
}

/**
 * Checks shifts (this shop's week plus the same people's shifts at other shops):
 * overlaps (blocks), not employed that day (blocks), over 40 hours in the week, less
 * than 8 hours between shifts (warnings).
 */
export function checkSchedule(shifts: readonly PlannedShift[], people: readonly EmployeeInfo[], weekFirst: string): ScheduleProblem[] {
  const problems: ScheduleProblem[] = [];
  const byPerson = new Map<string, PlannedShift[]>();
  for (const s of shifts) byPerson.set(s.employeeId, [...(byPerson.get(s.employeeId) ?? []), s]);
  for (const person of people) {
    const own = (byPerson.get(person.id) ?? []).slice().sort((a, b) => absolute(a, weekFirst).from - absolute(b, weekFirst).from);
    const notEmployed = new Set<string>();
    for (const s of own) {
      if (rateOn(person.history, s.date) === null && !notEmployed.has(s.date)) {
        notEmployed.add(s.date);
        problems.push({ employeeId: person.id, date: s.date, message: `${person.name} doesn't work here on ${s.date}.`, blocks: true });
      }
    }
    for (let i = 1; i < own.length; i++) {
      const before = absolute(own[i - 1], weekFirst);
      const now = absolute(own[i], weekFirst);
      if (now.from < before.to) {
        const where = own[i].locationId !== own[i - 1].locationId ? " (at another shop)" : "";
        problems.push({ employeeId: person.id, date: own[i].date, message: `${person.name} has two shifts at the same time on ${own[i].date}${where}.`, blocks: true });
      } else if (now.from - before.to < 8 * 60 && own[i].date !== own[i - 1].date) {
        problems.push({ employeeId: person.id, date: own[i].date, message: `${person.name} has less than 8 hours off before the shift on ${own[i].date}.`, blocks: false });
      }
    }
    const minutes = own.reduce((t, s) => t + paidMinutes(s), 0);
    if (minutes > WEEK_OVERTIME_MINUTES) {
      problems.push({
        employeeId: person.id,
        date: null,
        message: `${person.name} is scheduled ${hoursText(minutes)} hours: ${hoursText(minutes - WEEK_OVERTIME_MINUTES)} of them overtime (time and a half).`,
        blocks: false,
      });
    }
  }
  return problems;
}

/** Wages for some minutes at a rate in cents per hour, to the cent. */
export function wagesFor(minutes: number, centsPerHour: bigint, timesAndHalf = false): bigint {
  const base = BigInt(minutes) * centsPerHour;
  return timesAndHalf ? divRound(base * 3n, 120n) : divRound(base, 60n);
}

export type ShiftCost = PlannedShift & { minutes: number; overtimeMinutes: number; wages: bigint };

/**
 * The wages of each shift, at the rate of that day (pay history). Minutes past 40 paid
 * hours in the Monday–Sunday week (counted in time order, all shops together) are paid
 * time and a half. A day someone isn't employed costs nothing (it's reported by
 * checkSchedule). Employer taxes and tips are not included.
 */
export function costShifts(shifts: readonly PlannedShift[], people: readonly EmployeeInfo[]): ShiftCost[] {
  const history = new Map(people.map((p) => [p.id, p.history]));
  const sorted = [...shifts].sort((a, b) => a.employeeId.localeCompare(b.employeeId) || a.date.localeCompare(b.date) || a.start - b.start);
  const used = new Map<string, number>();
  return sorted.map((s) => {
    const minutes = paidMinutes(s);
    const key = `${s.employeeId}|${weekStart(s.date)}`;
    const before = used.get(key) ?? 0;
    used.set(key, before + minutes);
    const overtimeMinutes = Math.max(0, Math.min(minutes, before + minutes - WEEK_OVERTIME_MINUTES));
    const rate = rateOn(history.get(s.employeeId) ?? [], s.date);
    const wages = rate === null ? 0n : wagesFor(minutes - overtimeMinutes, rate) + wagesFor(overtimeMinutes, rate, true);
    return { ...s, minutes, overtimeMinutes, wages };
  });
}

export type DayLabor = { date: string; minutes: number; wages: bigint; shifts: number };

/** Hours and wages per day for the given days (days with no shifts are zero). */
export function laborByDay(costs: readonly ShiftCost[], days: readonly string[]): DayLabor[] {
  return days.map((date) => {
    const own = costs.filter((c) => c.date === date);
    return {
      date,
      minutes: own.reduce((t, c) => t + c.minutes, 0),
      wages: own.reduce((t, c) => t + c.wages, 0n),
      shifts: own.length,
    };
  });
}

/** The seven days of the week starting on Monday `first`. */
export function weekDays(first: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

/**
 * Sales expected on a day: the same weekday last year (364 days back), else the day's
 * share of the month's sales budget, else unknown.
 */
export function forecastFor(
  date: string,
  lastYear: ReadonlyMap<string, bigint>,
  budgetForDay: (date: string) => bigint | null,
): { sales: bigint; basis: "last year" | "budget" } | null {
  const ly = lastYear.get(addDays(date, -364));
  if (ly !== undefined && ly > 0n) return { sales: ly, basis: "last year" };
  const b = budgetForDay(date);
  if (b !== null && b > 0n) return { sales: b, basis: "budget" };
  return null;
}

/** Labor as basis points of sales; null when sales are zero or unknown. */
export function laborPercent(wages: bigint, sales: bigint | null | undefined): number | null {
  if (sales === null || sales === undefined || sales <= 0n) return null;
  return ratioBps(wages, sales);
}

/**
 * Hours per pay week (in hundredths, as pay runs keep them) from someone's shifts. Pay
 * weeks start on the pay period's first day, not on Monday. Shifts outside the period
 * are left out.
 */
export function payWeekHours(shifts: readonly PlannedShift[], periodStart: string, periodEnd: string, weeks: number): number[] {
  const minutes = Array.from({ length: Math.max(weeks, 1) }, () => 0);
  for (const s of shifts) {
    if (s.date < periodStart || s.date > periodEnd) continue;
    const day = Math.round((Date.parse(s.date) - Date.parse(periodStart)) / 86_400_000);
    const w = weeks > 0 ? Math.min(Math.floor(day / 7), weeks - 1) : 0;
    minutes[w] += paidMinutes(s);
  }
  return minutes.map(minutesToHundredths);
}

/**
 * For monthly and twice-a-month pay (no weekly boxes): regular and overtime hours in
 * hundredths, overtime counted per Monday–Sunday week inside the period.
 */
export function periodHours(shifts: readonly PlannedShift[], periodStart: string, periodEnd: string): { regular: number; overtime: number } {
  const byWeek = new Map<string, number>();
  for (const s of shifts) {
    if (s.date < periodStart || s.date > periodEnd) continue;
    const w = weekStart(s.date);
    byWeek.set(w, (byWeek.get(w) ?? 0) + paidMinutes(s));
  }
  let regular = 0;
  let overtime = 0;
  for (const m of byWeek.values()) {
    regular += Math.min(m, WEEK_OVERTIME_MINUTES);
    overtime += Math.max(0, m - WEEK_OVERTIME_MINUTES);
  }
  return { regular: minutesToHundredths(regular), overtime: minutesToHundredths(overtime) };
}

/**
 * Last week's shifts moved 7 days on, for people still employed on the new day. Returns
 * the copies and the names of anyone left out.
 */
export function copyWeek(
  shifts: readonly PlannedShift[],
  people: readonly EmployeeInfo[],
): { shifts: PlannedShift[]; skipped: string[] } {
  const byId = new Map(people.map((p) => [p.id, p]));
  const out: PlannedShift[] = [];
  const skipped = new Set<string>();
  for (const s of shifts) {
    const date = addDays(s.date, 7);
    const person = byId.get(s.employeeId);
    if (!person || rateOn(person.history, date) === null) {
      skipped.add(person?.name ?? "someone no longer here");
      continue;
    }
    out.push({ ...s, date });
  }
  return { shifts: out, skipped: [...skipped].sort() };
}

/** "28" or "28.5" → basis points (2800); empty = no target. */
export function readTargetLabor(text: string): { bp: number | null } | { error: string } {
  const raw = text.trim().replace(/%$/, "").trim();
  if (raw === "") return { bp: null };
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(raw)) return { error: "Type the labor target as a percent, like 28 or 28.5." };
  const bp = Math.round(Number(raw) * 100);
  if (bp <= 0 || bp >= 10000) return { error: "The labor target must be between 0% and 100%." };
  return { bp };
}

/** For staff: { 570, 1020, 30 } → "9:30 AM–5 PM (30 min break)". */
export function readableShift(s: ShiftTime): string {
  const t = (minutes: number) => {
    const m = minutes % 1440;
    const h = Math.floor(m / 60);
    const min = m % 60;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}${min ? `:${String(min).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
  };
  return `${t(s.start)}–${t(s.end)}${s.breakMinutes ? ` (${s.breakMinutes} min break)` : ""}`;
}

/** The week as rows for a staff download: name, one column per day, total hours. No pay. */
export function staffScheduleRows(
  people: readonly { id: string; name: string; jobTitle: string }[],
  days: readonly string[],
  shifts: readonly PlannedShift[],
): string[][] {
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const header = ["Name", "Job", ...days.map((d, i) => `${names[i]} ${d}`), "Hours"];
  const rows = people.map((p) => {
    const own = shifts.filter((s) => s.employeeId === p.id);
    return [
      p.name,
      p.jobTitle,
      ...days.map((d) =>
        own
          .filter((s) => s.date === d)
          .sort((a, b) => a.start - b.start)
          .map(readableShift)
          .join(", "),
      ),
      hoursText(own.reduce((t, s) => t + paidMinutes(s), 0)),
    ];
  });
  return [header, ...rows];
}

/** "2026-12-28" → "Mon, Dec 28". */
function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * One person's shifts for a week, as an email: every day of the week (off days say so), the shop
 * when they work at more than one, and their hours. No pay.
 */
export function staffShiftsEmail(p: {
  firstName: string;
  company: string;
  shopName: string;
  days: readonly string[];
  shifts: readonly (ShiftTime & { date: string; shopName: string })[];
}) {
  const shops = new Set(p.shifts.map((s) => s.shopName));
  const lines = p.days.map((d) => {
    const own = p.shifts.filter((s) => s.date === d).sort((a, b) => a.start - b.start);
    const text = own.length ? own.map((s) => `${readableShift(s)}${shops.size > 1 ? ` at ${s.shopName}` : ""}`).join(", ") : "Off";
    return `${dayLabel(d).padEnd(12)}${text}`;
  });
  const minutes = p.shifts.reduce((t, s) => t + paidMinutes(s), 0);
  return {
    subject: `Your shifts for the week of ${dayLabel(p.days[0])} (${p.shopName})`,
    text: `Hi ${p.firstName},\n\nHere are your shifts for the week of ${dayLabel(p.days[0])}:\n\n${lines.join("\n")}\n\nTotal: ${hoursText(minutes)} hours.\n\nCan't make a shift? Tell your manager as soon as you can.\n\n${p.company}`,
  };
}
