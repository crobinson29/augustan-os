import { describe, expect, it } from "vitest";
import { afterFailure, FAILS_BEFORE_LOCK, isLocked, lockedMessage, type LockState } from "@/lib/lockout";
import { passwordProblem } from "@/lib/password-policy";
import { temporaryPassword } from "@/lib/users";

describe("password rule", () => {
  it("accepts a mixed 12+ character password or a long passphrase", () => {
    expect(passwordProblem("Riverbend#2027")).toBeNull();
    expect(passwordProblem("blue harbor lantern seven")).toBeNull();
  });

  it("refuses short, plain, repetitive and well-known passwords", () => {
    expect(passwordProblem("Short#1a")).toMatch(/12 characters/);
    expect(passwordProblem("alllowercaseword")).toBeNull(); // 16 characters: a passphrase
    expect(passwordProblem("lowercaseonly1")).toMatch(/three of/); // 14 characters, 2 kinds
    expect(passwordProblem("Aaaaaa#1bcdefg")).toMatch(/repeat/);
    expect(passwordProblem("Abab#1Abab#1Ab")).toMatch(/different characters/);
    expect(passwordProblem("MyPassword#2027")).toMatch(/well-known/);
    expect(passwordProblem("x".repeat(129))).toMatch(/at most/);
  });

  it("refuses the person's email or name", () => {
    expect(passwordProblem("Jordan#Street9", { email: "jordan@example.com" })).toMatch(/email/);
    expect(passwordProblem("Carter-Lake-42x", { name: "Sam Carter" })).toMatch(/name/);
    expect(passwordProblem("Riverbend#2027", { email: "sam@example.com", name: "Sam Carter" })).toBeNull();
  });

  it("temporary passwords from Settings pass", () => {
    for (let i = 0; i < 50; i++) expect(passwordProblem(temporaryPassword())).toBeNull();
  });
});

describe("account lockout", () => {
  const t0 = new Date("2026-12-20T10:00:00Z");
  const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);
  const fail = (times: number, start: LockState | null = null, minute = 0) => {
    let s = start;
    for (let i = 0; i < times; i++) s = afterFailure(s, at(minute));
    return s!;
  };

  it("locks for 15 minutes after 5 failures in a row", () => {
    const four = fail(FAILS_BEFORE_LOCK - 1);
    expect(isLocked(four, at(0))).toBe(false);
    const five = afterFailure(four, at(0));
    expect(five.lockedUntil).toEqual(at(15));
    expect(isLocked(five, at(14))).toBe(true);
    expect(isLocked(five, at(16))).toBe(false);
  });

  it("locks longer each time: 1 hour, then 24 hours", () => {
    const ten = fail(5, fail(5), 20);
    expect(ten.lockedUntil).toEqual(at(80));
    const fifteen = fail(5, ten, 90);
    expect(fifteen.lockedUntil).toEqual(at(90 + 24 * 60));
  });

  it("forgets failures more than a day old", () => {
    const old = fail(4);
    const next = afterFailure(old, at(25 * 60));
    expect(next.failedCount).toBe(1);
    expect(next.lockedUntil).toBeNull();
  });

  it("says how long to wait", () => {
    expect(lockedMessage(at(15), at(0))).toMatch(/locked for 15 minutes/);
    expect(lockedMessage(at(60), at(0))).toMatch(/locked for 60 minutes|locked for 1 hour/);
    expect(lockedMessage(at(24 * 60), at(0))).toMatch(/locked for 24 hours/);
  });
});
