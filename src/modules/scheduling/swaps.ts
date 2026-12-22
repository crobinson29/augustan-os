/**
 * Shift swaps (pure, no database). On the shop's time clock tablet, after their PIN, a person can
 * offer one of their upcoming scheduled shifts (published weeks only) and a coworker can take it;
 * nothing changes on the schedule until a manager approves. The swap keeps a copy of the shift
 * (shop, date, times), since saving a week replaces its shifts. Data side in ./swap-data.ts.
 */
import { addDays } from "@/modules/finance/flash";
import type { ShiftTime } from "./schedule";

export const SWAP_DAYS_AHEAD = 14;

export type SwapStatus = "OFFERED" | "TAKEN" | "APPROVED" | "DECLINED" | "WITHDRAWN" | "CANCELED";
export type DatedShift = ShiftTime & { date: string };

export const swapStatusLabels: Record<SwapStatus, string> = {
  OFFERED: "Offered, nobody has taken it yet",
  TAKEN: "Taken, waiting for a manager",
  APPROVED: "Approved",
  DECLINED: "Declined by a manager",
  WITHDRAWN: "Withdrawn",
  CANCELED: "Cancelled: the schedule changed",
};

/** Minutes from the start of `base` day, so a shift running past midnight compares with the next day's. */
const absolute = (s: DatedShift, base: string) => {
  const days = Math.round((Date.parse(`${s.date}T00:00:00Z`) - Date.parse(`${base}T00:00:00Z`)) / 86_400_000);
  return { from: days * 1440 + s.start, to: days * 1440 + s.end };
};

/** Two shifts overlap in time (either may run past midnight). */
export function overlaps(a: DatedShift, b: DatedShift): boolean {
  const x = absolute(a, a.date);
  const y = absolute(b, a.date);
  return x.from < y.to && y.from < x.to;
}

/** Whether a shift can be offered now: not started yet, within the next 14 days, its week published. */
export function offerProblem(shift: DatedShift, today: string, nowMinute: number, published: boolean): string | null {
  if (shift.date < today || (shift.date === today && shift.start <= nowMinute)) return "That shift has already started.";
  if (shift.date > addDays(today, SWAP_DAYS_AHEAD)) return "Shifts can be offered up to two weeks ahead.";
  if (!published) return "That week's schedule isn't published yet.";
  return null;
}

/** Whether a person can take an offered shift: not their own, employed that day, no overlap with their own shifts. */
export function takeProblem(p: { offer: DatedShift; offeredBy: string; taker: string; employed: boolean; takerShifts: readonly DatedShift[]; today: string; nowMinute: number }): string | null {
  if (p.offeredBy === p.taker) return "You can't take your own shift.";
  if (p.offer.date < p.today || (p.offer.date === p.today && p.offer.start <= p.nowMinute)) return "That shift has already started.";
  if (!p.employed) return "You aren't on the staff that day.";
  if (p.takerShifts.some((s) => overlaps(p.offer, s))) return "You already work at that time.";
  return null;
}

const clock = (m: number) => {
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${min ? `:${String(min).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
};

/** "Tue Dec 22, 4pm–10pm". */
export function shiftLabel(s: DatedShift): string {
  const d = new Date(`${s.date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return `${d}, ${clock(s.start)}–${clock(s.end)}`;
}
