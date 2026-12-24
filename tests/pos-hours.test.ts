// Payroll hours check: POS time entries against Augustan's timecards, schedule and pay runs.
import { describe, expect, test } from "vitest";
import {
  checkHours,
  type HoursInput,
  lastCompletedWeek,
  matchStaff,
  payRunFor,
  readHoursPeriod,
  readPosEmployees,
  readSquareTeamMembers,
  readSquareTimecards,
  readTimeEntries,
  requestRanges,
  type ShopPull,
  wagesFor,
} from "@/modules/payroll/pos-hours";

const week = { from: "2026-12-14", to: "2026-12-20" };

describe("which week", () => {
  test("the last completed Monday–Sunday week", () => {
    expect(lastCompletedWeek("2026-12-23")).toEqual(week); // a Wednesday
    expect(lastCompletedWeek("2026-12-21")).toEqual(week); // a Monday: last week is done
    expect(lastCompletedWeek("2026-12-20")).toEqual({ from: "2026-12-07", to: "2026-12-13" }); // a Sunday: this week isn't over
  });
  test("no week given: assumed, and said so", () => {
    expect(readHoursPeriod(undefined, "2026-12-23")).toMatchObject({ ...week, assumed: true, label: "Dec 14, 2026 to Dec 20, 2026" });
    expect(readHoursPeriod("last week", "2026-12-23")).toMatchObject({ ...week, assumed: false });
  });
  test("this week so far, a date's week, a range", () => {
    expect(readHoursPeriod("this week", "2026-12-23")).toMatchObject({ from: "2026-12-21", to: "2026-12-22" });
    expect(readHoursPeriod("this week", "2026-12-21")).toHaveProperty("error");
    expect(readHoursPeriod("2026-12-09", "2026-12-23")).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(readHoursPeriod("2026-11-29 to 2026-12-12", "2026-12-23")).toMatchObject({ from: "2026-11-29", to: "2026-12-12" });
    expect(readHoursPeriod("2026-10-01 to 2026-12-12", "2026-12-23")).toHaveProperty("error");
    expect(readHoursPeriod("2027-01-04", "2026-12-23")).toHaveProperty("error");
    expect(readHoursPeriod("sometime", "2026-12-23")).toHaveProperty("error");
  });
  test("POS requests: a day wider on each side, at most 30 days each", () => {
    expect(requestRanges(week)).toEqual([{ start: "2026-12-13T00:00:00.000-0000", end: "2026-12-22T00:00:00.000-0000" }]);
    const long = requestRanges({ from: "2026-11-01", to: "2026-11-30" });
    expect(long).toHaveLength(2);
    expect(long[0]).toEqual({ start: "2026-10-31T00:00:00.000-0000", end: "2026-11-29T00:00:00.000-0000" });
    expect(long[1]).toEqual({ start: "2026-11-29T00:00:00.000-0000", end: "2026-12-02T00:00:00.000-0000" });
  });
});

describe("reading the POS", () => {
  test("time entries: business date, hours, open and deleted ones", () => {
    const r = readTimeEntries(
      [
        { guid: "t1", employeeReference: { guid: "e1" }, businessDate: "20261215", inDate: "x", outDate: "y", regularHours: 7.5, overtimeHours: 0, hourlyWage: 9.25 },
        { guid: "t2", employeeReference: { guid: "e1" }, businessDate: "20261216", inDate: "x", outDate: null, regularHours: 0 },
        { guid: "t3", employeeReference: { guid: "e2" }, businessDate: "20261216", outDate: "y", regularHours: 4, deleted: true },
        { guid: "t4", employeeReference: { guid: "e2" }, businessDate: "20261221", outDate: "y", regularHours: 4 },
        { guid: "t5", businessDate: "20261216", outDate: "y", regularHours: 4 },
        "junk",
      ],
      week,
    );
    if ("error" in r) throw new Error(r.error);
    expect(r.entries).toEqual([
      { id: "t1", employeeId: "e1", businessDate: "2026-12-15", minutes: 450, posWage: 925n },
      { id: "t2", employeeId: "e1", businessDate: "2026-12-16", minutes: null, posWage: null },
    ]);
    expect(r.unreadable).toBe(2);
    expect(readTimeEntries({}, week)).toHaveProperty("error");
  });
  test("employees", () => {
    expect(readPosEmployees([{ guid: "e1", firstName: "Ana", lastName: "Ruiz", email: "ANA@X.COM" }, { firstName: "no id" }])).toEqual([
      { id: "e1", firstName: "Ana", lastName: "Ruiz", chosenName: "", email: "ana@x.com", externalId: "" },
    ]);
  });
  test("matching: email, then name; two with the same name is ambiguous", () => {
    const staff = [
      { id: "a", firstName: "Ana", lastName: "Ruiz", email: "ana@x.com", locationId: "s1" },
      { id: "b", firstName: "Ben", lastName: "Lee", email: null, locationId: "s1" },
      { id: "c", firstName: "Sam", lastName: "Fox", email: null, locationId: "s1" },
      { id: "d", firstName: "Sam", lastName: "Fox", email: null, locationId: "s2" },
    ];
    const pos = [
      { id: "p1", firstName: "Anita", lastName: "R", chosenName: "", email: "ana@x.com", externalId: "" },
      { id: "p2", firstName: "ben", lastName: "LEE", chosenName: "", email: "", externalId: "" },
      { id: "p3", firstName: "Sam", lastName: "Fox", chosenName: "", email: "", externalId: "" },
      { id: "p4", firstName: "Zed", lastName: "Q", chosenName: "", email: "", externalId: "" },
    ];
    const m = matchStaff(pos, staff);
    expect(m.get("p1")).toEqual({ employeeId: "a" });
    expect(m.get("p2")).toEqual({ employeeId: "b" });
    expect(m.get("p3")).toEqual({ ambiguous: true });
    expect(m.has("p4")).toBe(false);
  });
});

const staff = [
  { id: "a", firstName: "Ana", lastName: "Ruiz", email: null, locationId: "s1", name: "Ana Ruiz" },
  { id: "b", firstName: "Ben", lastName: "Lee", email: null, locationId: "s2", name: "Ben Lee" },
];
const okShop = (id: string, name: string, entries: { emp: string; minutes: number | null }[], people: [string, string, string][]): ShopPull => ({
  shopId: id,
  shopName: name,
  status: "ok",
  entries: entries.map((e, i) => ({ id: `${id}-${i}`, employeeId: e.emp, businessDate: "2026-12-15", minutes: e.minutes, posWage: null })),
  employees: people.map(([pid, f, l]) => ({ id: pid, firstName: f, lastName: l, chosenName: "", email: "", externalId: "" })),
  unreadable: 0,
});
const base = (over: Partial<HoursInput>): HoursInput => ({
  period: week,
  shops: [],
  staff,
  timecards: new Map(),
  timecardShops: new Map(),
  scheduled: new Map(),
  payRun: null,
  payRunNote: null,
  rates: null,
  ...over,
});

describe("the check", () => {
  test("everything agrees: complete, no exceptions", () => {
    const c = checkHours(
      base({
        shops: [okShop("s1", "Downtown", [{ emp: "p1", minutes: 600 }], [["p1", "Ana", "Ruiz"]]), okShop("s2", "Riverside", [{ emp: "p2", minutes: 300 }], [["p2", "Ben", "Lee"]])],
        timecards: new Map([["a", new Map([["s1", 605]])], ["b", new Map([["s2", 300]])]]),
        timecardShops: new Map([["s1", { approved: true }], ["s2", { approved: true }]]),
        rates: new Map([["a", 1200n], ["b", 1000n]]),
      }),
    );
    expect(c.status).toBe("complete");
    expect(c.exceptions).toEqual([]);
    expect(c.totals).toEqual({ pos: 900, timecards: 905, timecardsAll: 905, payRun: null, wages: 12_000n + 5_000n });
  });
  test("a shop that couldn't be read is missing, not zero, and the check is incomplete", () => {
    const c = checkHours(
      base({
        shops: [okShop("s1", "Downtown", [{ emp: "p1", minutes: 600 }], [["p1", "Ana", "Ruiz"]]), { shopId: "s2", shopName: "Riverside", status: "error", message: "the POS answered with error 500" }],
        timecards: new Map([["b", new Map([["s2", 300]])]]),
        timecardShops: new Map([["s2", { approved: true }]]),
      }),
    );
    expect(c.status).toBe("incomplete");
    expect(c.missing).toEqual([{ shop: "Riverside", why: "the POS answered with error 500" }]);
    expect(c.exceptions[0]).toEqual({ severity: "bad", text: "Riverside: no time entries (the POS answered with error 500). Its hours are missing, not zero." });
    // Ben (Riverside) isn't listed with 0 POS hours: his shop wasn't read.
    expect(c.rows.map((r) => r.name)).toEqual(["Ana Ruiz"]);
    expect(c.totals.timecards).toBeNull(); // no timecards at the shops that were read
    expect(c.totals.timecardsAll).toBe(300); // but Augustan still knows Riverside's
  });
  test("nothing read at all: unavailable", () => {
    const c = checkHours(
      base({ shops: [{ shopId: "s1", shopName: "Downtown", status: "no_connection", message: "the POS isn't connected" }], timecards: new Map([["a", new Map([["s1", 605]])]]) }),
    );
    expect(c.status).toBe("unavailable");
    expect(c.rows).toEqual([]);
    expect(c.totals.timecards).toBeNull();
    expect(c.totals.timecardsAll).toBe(605);
  });
  test("exceptions: open clock-in, unmatched person, differences, overtime, unapproved timecards", () => {
    const c = checkHours(
      base({
        shops: [
          okShop(
            "s1",
            "Downtown",
            [
              { emp: "p1", minutes: 2500 },
              { emp: "p9", minutes: 240 },
              { emp: "p2", minutes: 300 },
              { emp: "p2", minutes: null },
            ],
            [["p1", "Ana", "Ruiz"], ["p9", "Zed", "Quinn"], ["p2", "Ben", "Lee"]],
          ),
        ],
        timecards: new Map([["a", new Map([["s1", 2400]])]]),
        timecardShops: new Map([["s1", { approved: false }]]),
        payRun: { label: "pay run Dec 14 to Dec 20", status: "DRAFT", hours: new Map([["a", 4000]]) },
        rates: new Map([["a", 1200n]]),
      }),
    );
    const texts = c.exceptions.map((e) => e.text);
    expect(c.status).toBe("incomplete"); // an open clock-in
    expect(texts).toContain("Zed Quinn (Downtown) has 4.00 h in the POS but no matching employee in Augustan: add them on Payroll, or give both the same email.");
    expect(texts).toContain("Ben Lee: 1 clock-in with no clock-out in the POS. Those hours aren't known yet, so their total is incomplete: fix the time entry in the POS.");
    expect(texts).toContain("Ana Ruiz: POS 41.67 h vs timecards 40.00 h (POS higher by 1.67 h).");
    expect(texts).toContain("Ana Ruiz: POS 41.67 h vs pay run Dec 14 to Dec 20 40.00 h (POS higher by 1.67 h).");
    expect(texts).toContain("Ana Ruiz: 41.67 h in the week: 1.67 h of overtime.");
    expect(texts).toContain("Downtown: timecards for the period aren't approved yet.");
    // Serious ones first.
    expect(c.exceptions[0].severity).toBe("bad");
    // Ben's wages aren't estimated while a clock-in is open; totals say so (null, not a smaller number).
    expect(c.totals.wages).toBeNull();
  });
});

describe("wages and pay runs", () => {
  test("hours × rate, past 40 at 1.5× in a one-week period", () => {
    expect(wagesFor(2400, 1200n, week)).toBe(48_000n);
    expect(wagesFor(2460, 1200n, week)).toBe(48_000n + 1_800n);
    expect(wagesFor(2460, 1200n, { from: "2026-12-07", to: "2026-12-20" })).toBe(49_200n);
    expect(wagesFor(1, 1000n, week)).toBe(17n); // 16.67¢ rounds half up
  });
  test("compared only when the period or one of its weeks is exactly this period", () => {
    const runs = [{ periodStart: "2026-12-14", periodEnd: "2026-12-27", status: "DRAFT" as const, lines: [{ employeeId: "a", weekHours: [3800, 4100], regularHours: 7900, overtimeHours: 0 }] }];
    expect(payRunFor(week, runs).run?.hours.get("a")).toBe(3800);
    expect(payRunFor(week, runs).run?.label).toBe("draft pay run Dec 14, 2026 to Dec 27, 2026, week 1");
    expect(payRunFor({ from: "2026-12-14", to: "2026-12-27" }, runs).run?.hours.get("a")).toBe(7900);
    const sunday = [{ ...runs[0], periodStart: "2026-12-13", periodEnd: "2026-12-26" }];
    const r = payRunFor(week, sunday);
    expect(r.run).toBeNull();
    expect(r.note).toMatch(/counts weeks from Sunday.*ask for 2026-12-13 to 2026-12-26/);
    expect(payRunFor(week, [])).toEqual({ run: null, note: null });
  });
});

describe("Square timecards", () => {
  const week = { from: "2026-12-07", to: "2026-12-13" };
  test("minutes less unpaid breaks, local business date, open and unreadable ones", () => {
    const cards = [
      // 9:00–17:30 in Chicago with a 30-minute unpaid and a 10-minute paid break: 8 h.
      {
        id: "t1",
        team_member_id: "m1",
        timezone: "America/Chicago",
        start_at: "2026-12-07T15:00:00Z",
        end_at: "2026-12-07T23:30:00Z",
        status: "CLOSED",
        wage: { hourly_rate: { amount: 1525, currency: "USD" } },
        breaks: [
          { start_at: "2026-12-07T18:00:00Z", end_at: "2026-12-07T18:30:00Z", is_paid: false },
          { start_at: "2026-12-07T20:00:00Z", end_at: "2026-12-07T20:10:00Z", is_paid: true },
        ],
      },
      // 23:00 Sunday Dec 13 in Chicago is Monday in UTC: still the 13th.
      { id: "t2", team_member_id: "m1", timezone: "America/Chicago", start_at: "2026-12-14T05:00:00Z", end_at: "2026-12-14T07:00:00Z", status: "CLOSED" },
      { id: "t3", team_member_id: "m2", start_at: "2026-12-09T14:00:00Z", status: "OPEN" },
      { id: "t4", team_member_id: "m2", start_at: "2026-12-15T14:00:00Z", end_at: "2026-12-15T16:00:00Z" },
      { id: "t5", start_at: "2026-12-09T14:00:00Z" },
      { id: "t6", team_member_id: "m3", start_at: "2026-12-09T14:00:00Z", end_at: "2026-12-09T13:00:00Z" },
    ];
    const r = readSquareTimecards(cards, week, "America/Chicago", "USD");
    if ("error" in r) throw new Error(r.error);
    expect(r.entries).toEqual([
      { id: "t1", employeeId: "m1", businessDate: "2026-12-07", minutes: 480, posWage: 1525n },
      { id: "t2", employeeId: "m1", businessDate: "2026-12-13", minutes: 120, posWage: null },
      { id: "t3", employeeId: "m2", businessDate: "2026-12-09", minutes: null, posWage: null },
    ]);
    expect(r.unreadable).toBe(2);
    expect(readSquareTimecards({}, week, "UTC", "USD")).toEqual({ error: expect.stringContaining("list") });
  });

  test("team members", () => {
    expect(readSquareTeamMembers([{ id: "m1", given_name: "Sam", family_name: "Lee", email_address: "Sam@Example.com", reference_id: "7" }, { given_name: "No id" }])).toEqual([
      { id: "m1", firstName: "Sam", lastName: "Lee", chosenName: "", email: "sam@example.com", externalId: "7" },
    ]);
  });
});
