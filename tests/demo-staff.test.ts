import { describe, expect, it } from "vitest";
import { rateOn } from "@/modules/payroll/employees";
import { buildDemoStaff, DEMO_MINIMUM_WAGE } from "../prisma/demo-staff";

const staff = buildDemoStaff(["S1", "S2", "S3", "S4"]);
const working = staff.filter((e) => !e.terminatedOn);

describe("demo staff", () => {
  it("has 10–15 working hourly staff per shop, Lakeside the most", () => {
    const count = (s: string) => working.filter((e) => e.shopCode === s).length;
    for (const s of ["S1", "S2", "S3", "S4"]) {
      expect(count(s)).toBeGreaterThanOrEqual(10);
      expect(count(s)).toBeLessThanOrEqual(15);
    }
    expect(count("S4")).toBe(Math.max(count("S1"), count("S2"), count("S3"), count("S4")));
  });

  it("pays about half minimum, the rest minimum + $2, and one manager minimum + $8 per shop", () => {
    for (const s of ["S1", "S2", "S3", "S4"]) {
      const shop = working.filter((e) => e.shopCode === s);
      const at = (rate: bigint) => shop.filter((e) => e.hourlyRate === rate).length;
      expect(at(DEMO_MINIMUM_WAGE + 800n)).toBe(1);
      expect(at(DEMO_MINIMUM_WAGE)).toBeGreaterThanOrEqual(at(DEMO_MINIMUM_WAGE + 200n));
      expect(at(DEMO_MINIMUM_WAGE) + at(DEMO_MINIMUM_WAGE + 200n) + 1).toBe(shop.length);
    }
  });

  it("has a pay history that ends at each person's current rate", () => {
    for (const e of working) {
      expect(rateOn(e.changes, "2026-12-19")).toBe(e.hourlyRate);
      expect(e.changes[0]).toMatchObject({ kind: "HIRE", effectiveOn: e.hiredOn });
      expect(e.changes.every((c) => c.effectiveOn <= "2026-11-30")).toBe(true);
    }
  });

  it("has one seasonal worker per shop who left in September", () => {
    const gone = staff.filter((e) => e.terminatedOn);
    expect(gone).toHaveLength(4);
    expect(gone.every((e) => rateOn(e.changes, "2026-10-01") === null)).toBe(true);
  });

  it("gives everyone a different name and the same people every run", () => {
    const names = new Set(staff.map((e) => `${e.firstName} ${e.lastName}`));
    expect(names.size).toBe(staff.length);
    expect(buildDemoStaff(["S1", "S2", "S3", "S4"])).toEqual(staff);
  });
});

describe("demo timesheets", () => {
  it("gives managers some overtime and crew short November shifts", async () => {
    const { demoTimesheet } = await import("../prisma/demo-staff");
    const manager = demoTimesheet({ jobTitle: "Manager" }, 0, 1);
    expect(manager.weekHours.every((h) => h >= 4000 && h <= 4400)).toBe(true);
    const crew = demoTimesheet({ jobTitle: "Crew" }, 5, 1);
    expect(crew.weekHours.every((h) => h >= 800 && h <= 1500 && h % 25 === 0)).toBe(true);
    expect(crew.cardTips).toBe((BigInt(crew.weekHours[0] + crew.weekHours[1]) * 110n) / 100n);
    expect(demoTimesheet({ jobTitle: "Crew" }, 5, 1)).toEqual(crew);
  });
});
