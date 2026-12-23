/**
 * Filling a shop's week automatically ("Fill the week"):
 * 1. the shifts the shop usually runs on each weekday, learned from its last few weeks (`usualSlots`),
 *    or from the opening hours typed in when there's no history (`slotsFromHours`);
 * 2. more or fewer crew shifts as expected sales are above or below those weeks' sales, held to the
 *    labor target (`sizeDay`);
 * 3. a person for each shift (`assignWeek`): employed that day, available, not on time off, no
 *    overlap, 8 hours' rest, no overtime; whoever usually works that shift first, then whoever is
 *    furthest below their usual hours, then the lower rate.
 * The result is a draft the manager checks and publishes. Pure (no database); tested in
 * tests/auto-schedule.test.ts.
 */
import { addDays, paidMinutes, WEEK_OVERTIME_MINUTES, type PlannedShift, type ShiftTime } from "./schedule";
import type { TimeOff, WeekAvailability } from "./availability";

/** How many weeks back the usual pattern is learned from. */
export const HISTORY_WEEKS = 4;
/** Hours between two shifts of the same person. */
export const REST_MINUTES = 8 * 60;
/** Usual hours assumed for someone with no recent shifts. */
export const DEFAULT_WEEK_MINUTES = 20 * 60;

/** A shift to fill. `usual`: who worked it most in recent weeks, best first. */
export type Slot = ShiftTime & { manager: boolean; usual: string[] };

/** Monday = 0 … Sunday = 6, from a date. */
export const dayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

const timeKey = (s: ShiftTime) => `${s.start}-${s.end}-${s.breakMinutes}`;

/**
 * The shifts the shop usually runs on each weekday (Monday = 0): each distinct time (and whether a
 * manager worked it) appears as often as it did in an average week, counting only weeks that had
 * any shifts.
 */
export function usualSlots(history: readonly PlannedShift[], isManager: (employeeId: string) => boolean): Map<number, Slot[]> {
  const weeks = new Set(history.map((s) => addDays(s.date, -dayIndex(s.date))));
  const n = weeks.size;
  const out = new Map<number, Slot[]>();
  if (n === 0) return out;
  const groups = new Map<string, { day: number; time: ShiftTime; manager: boolean; count: number; who: Map<string, number> }>();
  for (const s of history) {
    const manager = isManager(s.employeeId);
    const key = `${dayIndex(s.date)}|${timeKey(s)}|${manager}`;
    const g = groups.get(key) ?? { day: dayIndex(s.date), time: { start: s.start, end: s.end, breakMinutes: s.breakMinutes }, manager, count: 0, who: new Map() };
    g.count++;
    g.who.set(s.employeeId, (g.who.get(s.employeeId) ?? 0) + 1);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    const copies = Math.round(g.count / n);
    if (copies === 0) continue;
    const usual = [...g.who.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id);
    const list = out.get(g.day) ?? [];
    for (let i = 0; i < copies; i++) list.push({ ...g.time, manager: g.manager, usual });
    out.set(g.day, list);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.manager) - Number(a.manager) || a.start - b.start || a.end - b.end);
  return out;
}

/**
 * Shifts from opening hours when the shop has no recent schedule: one shift for the day if it is
 * 8 hours or less, else an opening and a closing shift meeting in the middle (on the half hour);
 * `perShift` people on each, with a 30-minute break on shifts over 6 hours.
 */
export function slotsFromHours(open: number, close: number, perShift: number): Slot[] {
  const end = close > open ? close : close + 1440;
  const parts: [number, number][] =
    end - open <= 8 * 60 ? [[open, end]] : [[open, open + Math.round((end - open) / 60) * 30], [open + Math.round((end - open) / 60) * 30, end]];
  const out: Slot[] = [];
  for (const [start, stop] of parts) {
    for (let i = 0; i < perShift; i++) out.push({ start, end: stop, breakMinutes: stop - start > 6 * 60 ? 30 : 0, manager: false, usual: [] });
  }
  return out;
}

export type DaySizing = { slots: Slot[]; note: string | null };

/**
 * Adds or drops crew shifts for a day. Wanted minutes = the usual minutes × expected sales / the
 * usual sales (between 60% and 150%), and no more than the labor target allows at the average crew
 * rate. Manager shifts and one shift at each usual time are always kept, so the shop stays covered.
 */
export function sizeDay(
  slots: readonly Slot[],
  opts: { usualSales: bigint | null; expected: bigint | null; targetBp: number | null; crewRateCents: bigint | null; managerRateCents?: bigint | null },
): DaySizing {
  const minutes = (list: readonly Slot[]) => list.reduce((t, s) => t + paidMinutes(s), 0);
  const usual = minutes(slots);
  if (slots.length === 0 || usual === 0) return { slots: [...slots], note: null };
  let wanted = usual;
  let why: "busier" | "quieter" | "target" | null = null;
  if (opts.usualSales && opts.usualSales > 0n && opts.expected !== null) {
    const ratioBp = Number((opts.expected * 10000n) / opts.usualSales);
    const clamped = Math.min(15000, Math.max(6000, ratioBp));
    wanted = Math.round((usual * clamped) / 10000);
  }
  if (opts.targetBp && opts.expected && opts.expected > 0n && opts.crewRateCents && opts.crewRateCents > 0n) {
    // Labor the target allows, less the manager shifts (always kept), in crew minutes; plus the managers' own minutes.
    const managerMinutes = minutes(slots.filter((s) => s.manager));
    const managerCents = (BigInt(managerMinutes) * (opts.managerRateCents ?? opts.crewRateCents)) / 60n;
    const leftCents = (opts.expected * BigInt(opts.targetBp)) / 10000n - managerCents;
    const allowed = managerMinutes + Math.max(0, Number((leftCents * 60n) / opts.crewRateCents));
    if (allowed < wanted) {
      wanted = allowed;
      why = "target";
    }
  }
  const list = [...slots];
  const before = list.length;
  // Drop: crew shifts whose time has another copy, the time with most copies first.
  for (;;) {
    const total = minutes(list);
    const copies = new Map<string, number>();
    for (const s of list) if (!s.manager) copies.set(timeKey(s), (copies.get(timeKey(s)) ?? 0) + 1);
    let pick = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i];
      if (s.manager || (copies.get(timeKey(s)) ?? 0) < 2) continue;
      if (pick < 0 || (copies.get(timeKey(s)) ?? 0) > (copies.get(timeKey(list[pick])) ?? 0)) pick = i;
    }
    if (pick < 0 || total - paidMinutes(list[pick]) / 2 <= wanted) break;
    list.splice(pick, 1);
  }
  // Add: another copy of the crew shift the day has most of (the longest on a tie), up to double.
  const crew = slots.filter((s) => !s.manager);
  if (crew.length && why !== "target") {
    const counts = new Map<string, number>();
    for (const s of crew) counts.set(timeKey(s), (counts.get(timeKey(s)) ?? 0) + 1);
    const model = [...crew].sort((a, b) => (counts.get(timeKey(b)) ?? 0) - (counts.get(timeKey(a)) ?? 0) || paidMinutes(b) - paidMinutes(a))[0];
    while (list.length < slots.length * 2 && minutes(list) + paidMinutes(model) / 2 < wanted) list.push({ ...model });
  }
  list.sort((a, b) => Number(b.manager) - Number(a.manager) || a.start - b.start || a.end - b.end);
  const change = list.length - before;
  let note: string | null = null;
  if (change > 0) note = `Busier than usual: ${change} more crew shift${change === 1 ? "" : "s"}.`;
  else if (change < 0) note = `${why === "target" ? "Held to the labor target" : "Quieter than usual"}: ${-change} fewer crew shift${change === -1 ? "" : "s"}.`;
  if (why === "target" && minutes(list) > wanted + 30) {
    note = `${note ? `${note.replace(/\.$/, "")}; still` : "Still"} over the labor target with the fewest shifts that cover the day.`;
  }
  return { slots: list, note };
}

export type Person = {
  id: string;
  name: string;
  manager: boolean;
  /** Cents per hour on that day; null when not employed. */
  rateOn: (date: string) => bigint | null;
  /** Usual minutes a week (recent average), or null when unknown. */
  usualMinutes: number | null;
};

export type Unfilled = { date: string; slot: Slot };

/** Is the person free for this shift? Returns why not, or null. */
function blocked(
  p: Person,
  date: string,
  slot: Slot,
  mine: readonly PlannedShift[],
  availability: WeekAvailability | undefined,
  timeOff: readonly TimeOff[],
  weekFirst: string,
): string | null {
  if (p.rateOn(date) === null) return "not employed";
  if (timeOff.some((t) => t.employeeId === p.id && t.from <= date && date <= t.to)) return "time off";
  const windows = availability?.get(new Date(`${date}T00:00:00Z`).getUTCDay());
  if (windows !== undefined && !windows.some((w) => w.start <= slot.start && slot.end <= w.end)) return "not available";
  if (mine.some((s) => s.date === date)) return "already working that day";
  const at = (d: string, m: number) => Math.round((Date.parse(d) - Date.parse(weekFirst)) / 86_400_000) * 1440 + m;
  const from = at(date, slot.start);
  const to = at(date, slot.end);
  for (const s of mine) {
    const sFrom = at(s.date, s.start);
    const sTo = at(s.date, s.end);
    if (from < sTo + REST_MINUTES && sFrom < to + REST_MINUTES) return "too close to another shift";
  }
  const week = mine.reduce((t, s) => t + paidMinutes(s), 0);
  if (week + paidMinutes(slot) > WEEK_OVERTIME_MINUTES) return "would go over 40 hours";
  return null;
}

/**
 * Puts a person on each shift, day by day (manager shifts first). `existing`: the same people's
 * shifts at other shops that week, which count for overlaps, rest and hours.
 */
export function assignWeek(
  days: readonly { date: string; slots: readonly Slot[] }[],
  people: readonly Person[],
  locationId: string,
  weekFirst: string,
  availability: ReadonlyMap<string, WeekAvailability>,
  timeOff: readonly TimeOff[],
  existing: readonly PlannedShift[] = [],
): { shifts: PlannedShift[]; unfilled: Unfilled[] } {
  const byPerson = new Map<string, PlannedShift[]>(people.map((p) => [p.id, existing.filter((s) => s.employeeId === p.id)]));
  const shifts: PlannedShift[] = [];
  const unfilled: Unfilled[] = [];
  for (const { date, slots } of days) {
    const order = [...slots].sort((a, b) => Number(b.manager) - Number(a.manager) || a.start - b.start);
    for (const slot of order) {
      const free = people.filter((p) => blocked(p, date, slot, byPerson.get(p.id)!, availability.get(p.id), timeOff, weekFirst) === null);
      // A manager shift goes to a manager when one is free; crew shifts to crew first.
      const pool = free.filter((p) => p.manager === slot.manager).length ? free.filter((p) => p.manager === slot.manager) : free;
      const worked = (id: string) => byPerson.get(id)!.reduce((t, s) => t + paidMinutes(s), 0);
      const rank = (p: Person) => {
        const i = slot.usual.indexOf(p.id);
        return i < 0 ? 99 : i;
      };
      const best = [...pool].sort(
        (a, b) =>
          rank(a) - rank(b) ||
          worked(a.id) - (a.usualMinutes ?? DEFAULT_WEEK_MINUTES) - (worked(b.id) - (b.usualMinutes ?? DEFAULT_WEEK_MINUTES)) ||
          Number((a.rateOn(date) ?? 0n) - (b.rateOn(date) ?? 0n)) ||
          a.name.localeCompare(b.name),
      )[0];
      if (!best) {
        unfilled.push({ date, slot });
        continue;
      }
      const shift: PlannedShift = { employeeId: best.id, date, locationId, start: slot.start, end: slot.end, breakMinutes: slot.breakMinutes };
      byPerson.get(best.id)!.push(shift);
      shifts.push(shift);
    }
  }
  return { shifts, unfilled };
}

/** Average weekly minutes per person over the weeks that had any shifts. */
export function usualMinutesBy(history: readonly PlannedShift[]): Map<string, number> {
  const weeks = new Set(history.map((s) => addDays(s.date, -dayIndex(s.date)))).size;
  const out = new Map<string, number>();
  if (weeks === 0) return out;
  for (const s of history) out.set(s.employeeId, (out.get(s.employeeId) ?? 0) + paidMinutes(s));
  for (const [id, m] of out) out.set(id, Math.round(m / weeks));
  return out;
}

/** "11-22" or "10:30a-9p" → opening and closing minutes (closing may pass midnight). */
export function readOpenHours(text: string, parse: (t: string) => { shift: ShiftTime } | { error: string }): { open: number; close: number } | { error: string } {
  const read = parse(text.trim());
  if ("error" in read) return { error: `Opening hours: ${read.error}` };
  return { open: read.shift.start, close: read.shift.end };
}
