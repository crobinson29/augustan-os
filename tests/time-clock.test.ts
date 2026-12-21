import { describe, expect, it } from "vitest";
import {
  actionsFor,
  afterWrongPin,
  clockText,
  endBreak,
  isClockToken,
  isLocked,
  isMissed,
  localTime,
  LOCK_MINUTES,
  minutesBetween,
  newClockToken,
  PIN_TRIES,
  pinDigest,
  punchShift,
  punchState,
  readClockAction,
  readPin,
  tokenDigest,
} from "@/modules/scheduling/time-clock";

const at = (iso: string) => new Date(iso);
const key = Buffer.alloc(32, 7);

describe("clock links", () => {
  it("makes long random codes and stores only their digest", () => {
    const a = newClockToken();
    const b = newClockToken();
    expect(a).not.toBe(b);
    expect(isClockToken(a)).toBe(true);
    expect(tokenDigest(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenDigest(a)).not.toContain(a);
  });
  it("refuses anything that isn't a code", () => {
    expect(isClockToken("short")).toBe(false);
    expect(isClockToken("../../../etc/passwd/xxxxxxxxxxxxxxxx")).toBe(false);
    expect(isClockToken("a".repeat(33))).toBe(false);
  });
});

describe("PINs", () => {
  it("takes 4 to 6 digits", () => {
    expect(readPin(" 2580 ")).toEqual({ pin: "2580" });
    expect(readPin("905172")).toEqual({ pin: "905172" });
    expect(readPin("123")).toHaveProperty("error");
    expect(readPin("1234567")).toHaveProperty("error");
    expect(readPin("12a4")).toHaveProperty("error");
  });
  it("refuses easy guesses", () => {
    for (const p of ["0000", "7777", "1234", "4321", "123456", "6543"]) expect(readPin(p), p).toHaveProperty("error");
    expect(readPin("1235")).toEqual({ pin: "1235" });
  });
  it("digests differ by company and key, and never contain the PIN", () => {
    const d = pinDigest("2580", key, "entity-a");
    expect(d).toMatch(/^[0-9a-f]{64}$/);
    expect(d).toBe(pinDigest("2580", key, "entity-a"));
    expect(d).not.toBe(pinDigest("2580", key, "entity-b"));
    expect(d).not.toBe(pinDigest("2580", Buffer.alloc(32, 8), "entity-a"));
    expect(d).not.toBe(pinDigest("2581", key, "entity-a"));
  });
});

describe("lockout", () => {
  it(`locks for ${LOCK_MINUTES} minutes on the ${PIN_TRIES}th wrong PIN in a row`, () => {
    const now = at("2026-12-21T15:00:00Z");
    let state = { failedPins: 0, lockedUntil: null as Date | null };
    for (let i = 1; i < PIN_TRIES; i++) {
      state = afterWrongPin(state.failedPins, now);
      expect(state).toEqual({ failedPins: i, lockedUntil: null });
    }
    state = afterWrongPin(state.failedPins, now);
    expect(state.failedPins).toBe(0);
    expect(state.lockedUntil).toEqual(at("2026-12-21T15:05:00Z"));
    expect(isLocked(state.lockedUntil, at("2026-12-21T15:04:59Z"))).toBe(true);
    expect(isLocked(state.lockedUntil, at("2026-12-21T15:05:00Z"))).toBe(false);
    expect(isLocked(null, now)).toBe(false);
  });
});

describe("local time", () => {
  it("gives the shop's date and minute", () => {
    // 2026-12-21 03:30 UTC is still 21:30 on the 20th in Chicago (UTC−6).
    expect(localTime(at("2026-12-21T03:30:00Z"), "America/Chicago")).toEqual({ date: "2026-12-20", minute: 21 * 60 + 30 });
    expect(localTime(at("2026-07-04T16:05:00Z"), "America/New_York")).toEqual({ date: "2026-07-04", minute: 12 * 60 + 5 });
    expect(localTime(at("2026-07-04T00:00:00Z"), "UTC")).toEqual({ date: "2026-07-04", minute: 0 });
  });
  it("counts whole minutes, dropping seconds", () => {
    expect(minutesBetween(at("2026-12-21T15:00:59Z"), at("2026-12-21T15:01:00Z"))).toBe(1);
    expect(minutesBetween(at("2026-12-21T15:00:00Z"), at("2026-12-21T15:00:59Z"))).toBe(0);
  });
});

describe("clocking in and out", () => {
  const punch = (inAt: string, extra: Partial<{ breakStartedAt: Date; breakMinutes: number }> = {}) => ({
    inAt: at(inAt),
    breakStartedAt: extra.breakStartedAt ?? null,
    breakMinutes: extra.breakMinutes ?? 0,
  });

  it("offers the right buttons", () => {
    const now = at("2026-12-21T18:00:00Z");
    expect(punchState(null, now)).toBe("out");
    expect(punchState(punch("2026-12-21T15:00:00Z"), now)).toBe("in");
    expect(punchState(punch("2026-12-21T15:00:00Z", { breakStartedAt: at("2026-12-21T17:50:00Z") }), now)).toBe("break");
    expect(actionsFor("out")).toEqual(["in"]);
    expect(actionsFor("in")).toEqual(["break-start", "out"]);
    expect(actionsFor("break")).toEqual(["break-end", "out"]);
    expect(readClockAction("out")).toBe("out");
    expect(readClockAction("delete")).toBeNull();
  });

  it("treats a clock-in over 16 hours old as forgotten", () => {
    const p = punch("2026-12-20T15:00:00Z");
    expect(isMissed(p, at("2026-12-21T07:00:00Z"))).toBe(false);
    expect(isMissed(p, at("2026-12-21T07:01:00Z"))).toBe(true);
    expect(punchState(p, at("2026-12-21T08:00:00Z"))).toBe("out");
  });

  it("makes a shift in the shop's time, with breaks", () => {
    // 9:05 to 17:20 Chicago with a 30-minute break.
    const p = punch("2026-12-21T15:05:10Z", { breakMinutes: 30 });
    expect(punchShift(p, at("2026-12-21T23:20:40Z"), "America/Chicago")).toEqual({
      date: "2026-12-21",
      shift: { start: 9 * 60 + 5, end: 17 * 60 + 20, breakMinutes: 30 },
    });
  });

  it("ends a break still running at clock-out", () => {
    const p = punch("2026-12-21T15:00:00Z", { breakMinutes: 10, breakStartedAt: at("2026-12-21T20:00:00Z") });
    expect(endBreak(p, at("2026-12-21T20:15:00Z"))).toBe(25);
    const r = punchShift(p, at("2026-12-21T20:15:00Z"), "UTC");
    expect(r).toEqual({ date: "2026-12-21", shift: { start: 900, end: 1215, breakMinutes: 25 } });
  });

  it("runs past midnight on the day it started", () => {
    // 6 pm to 2 am Chicago.
    const r = punchShift(punch("2026-12-22T00:00:00Z"), at("2026-12-22T08:00:00Z"), "America/Chicago");
    expect(r).toEqual({ date: "2026-12-21", shift: { start: 18 * 60, end: 26 * 60, breakMinutes: 0 } });
  });

  it("counts real time across a daylight-saving change", () => {
    // 2026-11-01 Chicago falls back at 2 am: 10 pm to 6 am is 9 real hours.
    const r = punchShift(punch("2026-11-01T03:00:00Z"), at("2026-11-01T12:00:00Z"), "America/Chicago");
    expect(r).toEqual({ date: "2026-10-31", shift: { start: 22 * 60, end: 22 * 60 + 9 * 60, breakMinutes: 0 } });
  });

  it("refuses a mistaken tap and a forgotten clock-out", () => {
    expect(punchShift(punch("2026-12-21T15:00:00Z"), at("2026-12-21T15:00:40Z"), "UTC")).toEqual({ error: "too-short" });
    expect(punchShift(punch("2026-12-21T00:00:00Z"), at("2026-12-21T16:01:00Z"), "UTC")).toEqual({ error: "too-long" });
  });

  it("never lets the break be the whole shift", () => {
    const p = punch("2026-12-21T15:00:00Z", { breakStartedAt: at("2026-12-21T15:00:00Z") });
    expect(punchShift(p, at("2026-12-21T15:05:00Z"), "UTC")).toEqual({ date: "2026-12-21", shift: { start: 900, end: 905, breakMinutes: 4 } });
  });

  it("writes times for people", () => {
    expect(clockText(0)).toBe("12:00 am");
    expect(clockText(9 * 60 + 5)).toBe("9:05 am");
    expect(clockText(12 * 60)).toBe("12:00 pm");
    expect(clockText(26 * 60)).toBe("2:00 am");
  });
});
