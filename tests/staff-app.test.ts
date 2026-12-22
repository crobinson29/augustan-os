import { describe, expect, it } from "vitest";
import { isStaffSecret, linkUsable, mayGetLink, newStaffSecret, readStaffEmail, shortName, staffDigest, staffLinkEmail, workingWith } from "@/modules/scheduling/staff-app";

describe("staff app sign-in", () => {
  it("makes random secrets and stores only a digest", () => {
    const s = newStaffSecret();
    expect(isStaffSecret(s)).toBe(true);
    expect(newStaffSecret()).not.toBe(s);
    expect(staffDigest(s)).toMatch(/^[0-9a-f]{64}$/);
    expect(staffDigest(s)).not.toContain(s);
    expect(isStaffSecret("short")).toBe(false);
  });
  it("reads emails", () => {
    expect(readStaffEmail("  Sam@Example.COM ")).toBe("sam@example.com");
    expect(readStaffEmail("not an email")).toBeNull();
    expect(readStaffEmail("a@b")).toBeNull();
  });
  it("sends at most 3 links an hour", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    const ago = (m: number) => new Date(now.getTime() - m * 60_000);
    expect(mayGetLink([ago(5), ago(10)], now)).toBe(true);
    expect(mayGetLink([ago(5), ago(10), ago(50)], now)).toBe(false);
    expect(mayGetLink([ago(5), ago(10), ago(70)], now)).toBe(true);
  });
  it("uses a link once, before it expires", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    expect(linkUsable({ expiresAt: new Date("2026-12-22T12:10:00Z"), usedAt: null }, now)).toBe(true);
    expect(linkUsable({ expiresAt: new Date("2026-12-22T11:59:00Z"), usedAt: null }, now)).toBe(false);
    expect(linkUsable({ expiresAt: new Date("2026-12-22T12:10:00Z"), usedAt: now }, now)).toBe(false);
    expect(linkUsable(null, now)).toBe(false);
  });
  it("writes the email without pay or other details", () => {
    const e = staffLinkEmail({ firstName: "Sam", company: "Demo Creamery LLC", url: "https://x/staff/link/abc" });
    expect(e.subject).toBe("Your schedule at Demo Creamery LLC");
    expect(e.text).toContain("https://x/staff/link/abc");
    expect(e.text).not.toMatch(/\$/);
  });
});

describe("who you work with", () => {
  const mine = { date: "2026-12-23", start: 16 * 60, end: 22 * 60, breakMinutes: 0, locationId: "S1" };
  it("lists coworkers at the same shop whose shifts overlap", () => {
    const others = [
      { name: "Ava B.", date: "2026-12-23", start: 9 * 60, end: 17 * 60, breakMinutes: 30, locationId: "S1" },
      { name: "Ben C.", date: "2026-12-23", start: 9 * 60, end: 15 * 60, breakMinutes: 0, locationId: "S1" },
      { name: "Cal D.", date: "2026-12-23", start: 17 * 60, end: 22 * 60, breakMinutes: 0, locationId: "S2" },
      { name: "Dee E.", date: "2026-12-22", start: 22 * 60, end: 26 * 60, breakMinutes: 0, locationId: "S1" },
    ];
    expect(workingWith(mine, others)).toEqual([{ name: "Ava B.", time: "9 AM–5 PM" }]);
  });
  it("counts a shift from the day before that runs past midnight", () => {
    const early = { ...mine, start: 60, end: 6 * 60 };
    const others = [{ name: "Dee E.", date: "2026-12-22", start: 22 * 60, end: 26 * 60, breakMinutes: 0, locationId: "S1" }];
    expect(workingWith(early, others)).toEqual([{ name: "Dee E.", time: "day before, 10 PM–2 AM" }]);
  });
  it("shows a first name and last initial", () => {
    expect(shortName(" Sam ", "rivera")).toBe("Sam R.");
    expect(shortName("Sam", "")).toBe("Sam");
  });
});
