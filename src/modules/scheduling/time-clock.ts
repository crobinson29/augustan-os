/**
 * The time clock: a tablet at the shop where staff clock in and out with a PIN. Each clock-out
 * becomes a worked shift (a timecard) for the day it started. Pure rules here; the database side
 * is time-clock-data.ts.
 *
 * - A clock is opened by a link with a long random code (`newClockToken`); only its SHA-256
 *   is stored, so a database copy can't be used to open the clock.
 * - PINs are 4 to 6 digits, unique within a company, and stored as an HMAC with a server key
 *   (`pinDigest`): without the key a copy of the database doesn't reveal them.
 * - Five wrong PINs in a row lock the clock for five minutes.
 * - Times are the shop's local time (the clock's time zone); the length of a shift is the
 *   real time between clock-in and clock-out, so a daylight-saving change doesn't add or lose an hour.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { MAX_SHIFT_MINUTES, type ShiftTime } from "./schedule";

/** Wrong PINs in a row before the clock locks. */
export const PIN_TRIES = 5;
/** How long a locked clock stays locked. */
export const LOCK_MINUTES = 5;
/** A clock-in older than this with no clock-out is a missed clock-out: no shift is made from it. */
export const MISSED_AFTER_MINUTES = MAX_SHIFT_MINUTES;

/** A new clock link code: 32 characters, letters, digits, - and _. */
export function newClockToken(): string {
  return randomBytes(24).toString("base64url");
}

/** Whether `text` looks like a clock link code (checked before any database lookup). */
export function isClockToken(text: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(text);
}

/** What is stored for a clock link code. */
export function tokenDigest(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A PIN as typed, checked: 4 to 6 digits, not all the same, not 1234 or 4321. */
export function readPin(text: string): { pin: string } | { error: string } {
  const pin = text.trim();
  if (!/^\d{4,6}$/.test(pin)) return { error: "A PIN is 4 to 6 digits." };
  if (/^(\d)\1+$/.test(pin)) return { error: "Choose a PIN that isn't one digit repeated." };
  const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return { error: "Choose a PIN that isn't a run like 1234." };
  return { pin };
}

/** What is stored for a PIN: an HMAC bound to the company, so the same PIN differs between companies. */
export function pinDigest(pin: string, key: Buffer, entityId: string): string {
  return createHmac("sha256", key).update(`${entityId}:${pin}`, "utf8").digest("hex");
}

/** Whether the clock is locked at `now`. */
export function isLocked(lockedUntil: Date | null, now: Date): boolean {
  return lockedUntil !== null && lockedUntil > now;
}

/** The clock's counters after a wrong PIN: the fifth in a row locks it and starts the count again. */
export function afterWrongPin(failedPins: number, now: Date): { failedPins: number; lockedUntil: Date | null } {
  const failed = failedPins + 1;
  if (failed >= PIN_TRIES) return { failedPins: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000) };
  return { failedPins: failed, lockedUntil: null };
}

/** The local date ("YYYY-MM-DD") and minutes after midnight of `at` in `timeZone`. */
export function localTime(at: Date, timeZone: string): { date: string; minute: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** Whole minutes from `from` to `to` (seconds are dropped from both). */
export function minutesBetween(from: Date, to: Date): number {
  return Math.floor(to.getTime() / 60_000) - Math.floor(from.getTime() / 60_000);
}

export type Punch = { inAt: Date; breakStartedAt: Date | null; breakMinutes: number };

/** Where someone is: not clocked in, working, or on a break. */
export type PunchState = "out" | "in" | "break";

/** A clock-in this old with no clock-out was forgotten. */
export function isMissed(punch: Pick<Punch, "inAt">, now: Date): boolean {
  return minutesBetween(punch.inAt, now) > MISSED_AFTER_MINUTES;
}

/** The state of the person's open clock-in (null when they have none, or it was forgotten). */
export function punchState(open: Punch | null, now: Date): PunchState {
  if (!open || isMissed(open, now)) return "out";
  return open.breakStartedAt ? "break" : "in";
}

export type ClockAction = "in" | "break-start" | "break-end" | "out";

/** The buttons someone in `state` gets. */
export function actionsFor(state: PunchState): ClockAction[] {
  if (state === "out") return ["in"];
  if (state === "in") return ["break-start", "out"];
  return ["break-end", "out"];
}

export function readClockAction(text: string): ClockAction | null {
  return (["in", "break-start", "break-end", "out"] as const).find((a) => a === text) ?? null;
}

export const actionLabels: Record<ClockAction, string> = {
  in: "Clock in",
  "break-start": "Start break",
  "break-end": "End break",
  out: "Clock out",
};

/** Break minutes once a break that started at `breakStartedAt` ends at `now`. */
export function endBreak(punch: Punch, now: Date): number {
  return punch.breakMinutes + (punch.breakStartedAt ? Math.max(0, minutesBetween(punch.breakStartedAt, now)) : 0);
}

/**
 * The worked shift for a clock-in and clock-out: dated the local day it started, from the local
 * minute it started for the real minutes worked (so it can pass midnight). A break still running
 * at clock-out ends then. Under a minute is no shift (a mistaken tap); over 16 hours is refused
 * as a missed clock-out.
 */
export function punchShift(
  punch: Punch,
  outAt: Date,
  timeZone: string,
): { date: string; shift: ShiftTime } | { error: "too-short" | "too-long" } {
  const worked = minutesBetween(punch.inAt, outAt);
  if (worked < 1) return { error: "too-short" };
  if (worked > MAX_SHIFT_MINUTES) return { error: "too-long" };
  const start = localTime(punch.inAt, timeZone);
  const breakMinutes = Math.min(endBreak(punch, outAt), worked - 1);
  return { date: start.date, shift: { start: start.minute, end: start.minute + worked, breakMinutes } };
}

/** "9:05 am" for a minute after midnight. */
export function clockText(minute: number): string {
  const m = ((minute % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? "am" : "pm"}`;
}
