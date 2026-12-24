import { describe, expect, test } from "vitest";
import { macrsTable, midQuarterRequired, readTaxDepreciation, taxSchedule, taxYearSummary, type TaxAssetInput } from "@/modules/finance/macrs";

// Expected values are IRS Publication 946, Tables A-1 (half-year) and A-2 to A-5 (mid-quarter).
const table = (cls: "3" | "5" | "7" | "10" | "15" | "20", q: 1 | 2 | 3 | 4 | null) => macrsTable(cls, q).rates;

describe("MACRS percentage tables", () => {
  test("half-year (Table A-1)", () => {
    expect(table("3", null)).toEqual([3333, 4445, 1481, 741]);
    expect(table("5", null)).toEqual([2000, 3200, 1920, 1152, 1152, 576]);
    expect(table("7", null)).toEqual([1429, 2449, 1749, 1249, 893, 892, 893, 446]);
    expect(table("10", null)).toEqual([1000, 1800, 1440, 1152, 922, 737, 655, 655, 656, 655, 328]);
    expect(table("15", null)).toEqual([500, 950, 855, 770, 693, 623, 590, 590, 591, 590, 591, 590, 591, 590, 591, 295]);
    expect(table("20", null)).toEqual([3750, 7219, 6677, 6177, 5713, 5285, 4888, 4522, 4462, 4461, 4462, 4461, 4462, 4461, 4462, 4461, 4462, 4461, 4462, 4461, 2231]);
  });

  test("mid-quarter (Tables A-2 to A-5)", () => {
    expect(table("5", 1)).toEqual([3500, 2600, 1560, 1101, 1101, 138]);
    expect(table("5", 4)).toEqual([500, 3800, 2280, 1368, 1094, 958]);
    expect(table("7", 1)).toEqual([2500, 2143, 1531, 1093, 875, 874, 875, 109]);
    expect(table("7", 4)).toEqual([357, 2755, 1968, 1406, 1004, 873, 873, 764]);
  });

  test("every table adds up to 100%", () => {
    for (const cls of ["3", "5", "7", "10", "15", "20"] as const)
      for (const q of [null, 1, 2, 3, 4] as const) {
        const { unit, rates } = macrsTable(cls, q);
        expect(rates.reduce((t, r) => t + r, 0)).toBe(unit);
      }
  });
});

const asset = (over: Partial<TaxAssetInput>): TaxAssetInput => ({ cls: "7", convention: "HALF_YEAR", cost: 1_000_000n, section179: 0n, bonusBp: 0, inService: "2026-05", disposedOn: null, ...over });

describe("tax schedule", () => {
  test("7-year half-year: $10,000 by the table, the cents adding up", () => {
    const s = taxSchedule(asset({}));
    expect(s.map((y) => y.year)).toEqual([2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033]);
    expect(s.map((y) => y.macrs)).toEqual([142900n, 244900n, 174900n, 124900n, 89300n, 89200n, 89300n, 44600n]);
    expect(s.at(-1)!.left).toBe(0n);
    expect(s[0].rateText).toBe("14.29%");
  });

  test("section 179 and bonus come off first, in the year placed in service", () => {
    const s = taxSchedule(asset({ section179: 200_000n, bonusBp: 5000 }));
    expect(s[0].section179).toBe(200_000n);
    expect(s[0].bonus).toBe(400_000n);
    expect(s[0].macrs).toBe(57_160n); // 14.29% of the $4,000 left
    expect(s.reduce((t, y) => t + y.total, 0n)).toBe(1_000_000n);
  });

  test("100% bonus: everything in the first year", () => {
    const s = taxSchedule(asset({ bonusBp: 10_000 }));
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ bonus: 1_000_000n, macrs: 0n, left: 0n });
  });

  test("mid-quarter uses the quarter placed in service", () => {
    expect(taxSchedule(asset({ convention: "MID_QUARTER", inService: "2026-11" }))[0].macrs).toBe(35_700n);
  });

  test("disposed: half a year under half-year, nothing after; nothing when disposed the same year", () => {
    const s = taxSchedule(asset({ disposedOn: "2028-03-15" }));
    expect(s.map((y) => y.macrs)).toEqual([142900n, 244900n, 87450n]);
    expect(taxSchedule(asset({ disposedOn: "2026-09-01" }))[0].macrs).toBe(0n);
    const mq = taxSchedule(asset({ convention: "MID_QUARTER", inService: "2026-02", disposedOn: "2027-05-01" }));
    expect(mq[1].macrs).toBe(80_363n); // 21.43% × 3/8
  });

  test("39-year real property: mid-month straight line", () => {
    const s = taxSchedule(asset({ cls: "39", cost: 39_000_000n, inService: "2026-01" }));
    expect(s[0].macrs).toBe(958_333n); // 11.5 / 468 of the cost
    expect(s[1].macrs).toBe(1_000_000n);
    expect(s.reduce((t, y) => t + y.macrs, 0n)).toBe(39_000_000n);
    expect(s).toHaveLength(40);
  });
});

describe("mid-quarter test and the form", () => {
  test("more than 40% in the last quarter", () => {
    const a = [
      { cls: "7" as const, cost: 400_000n, section179: 0n, inService: "2026-03" },
      { cls: "5" as const, cost: 600_000n, section179: 0n, inService: "2026-11" },
      { cls: "39" as const, cost: 9_000_000n, section179: 0n, inService: "2026-12" },
    ];
    expect(midQuarterRequired(a, 2026)).toEqual({ required: true, lastQuarterBp: 6000 });
    expect(midQuarterRequired([{ ...a[1], section179: 600_000n }, a[0]], 2026).required).toBe(false);
    expect(midQuarterRequired(a, 2025).required).toBe(false);
  });

  test("readTaxDepreciation", () => {
    const cents = (t: string) => (/^\d+$/.test(t) ? BigInt(t) * 100n : null);
    expect(readTaxDepreciation({ taxClass: "", convention: "", section179: "", bonus: "" }, 100n, cents)).toBeNull();
    expect(readTaxDepreciation({ taxClass: "7", convention: "MID_QUARTER", section179: "10", bonus: "60" }, 100_000n, cents)).toEqual({ cls: "7", convention: "MID_QUARTER", section179: 1000n, bonusBp: 6000 });
    expect(readTaxDepreciation({ taxClass: "39", convention: "MID_QUARTER", section179: "", bonus: "" }, 100n, cents)).toMatchObject({ convention: "HALF_YEAR" });
    expect(readTaxDepreciation({ taxClass: "7", convention: "", section179: "5", bonus: "" }, 100n, cents)).toEqual({ error: expect.stringContaining("more than") });
    expect(readTaxDepreciation({ taxClass: "7", convention: "", section179: "", bonus: "120" }, 100n, cents)).toEqual({ error: expect.stringContaining("0 to 100") });
    expect(readTaxDepreciation({ taxClass: "39", convention: "", section179: "", bonus: "50" }, 100n, cents)).toEqual({ error: expect.stringContaining("Bonus") });
    expect(readTaxDepreciation({ taxClass: "8", convention: "", section179: "", bonus: "" }, 100n, cents)).toEqual({ error: expect.stringContaining("class") });
  });
});

describe("tax year summary", () => {
  test("splits this year's property by class from earlier years'", () => {
    const assets = [
      { id: "a", name: "Freezer", input: asset({ inService: "2025-04" }) },
      { id: "b", name: "Laptop", input: asset({ cls: "5", cost: 200_000n, inService: "2026-02", section179: 50_000n }) },
      { id: "c", name: "Old oven", input: asset({ inService: "2018-01" }) },
    ];
    const s = taxYearSummary(assets, 2026);
    expect(s.section179).toBe(50_000n);
    expect(s.newByClass).toEqual([{ cls: "5", count: 1, basis: 150_000n, macrs: 30_000n }]);
    expect(s.earlier).toBe(244_900n); // the freezer's second year; the oven is done
    expect(s.total).toBe(50_000n + 30_000n + 244_900n);
    expect(s.assets.map((x) => x.id)).toEqual(["a", "b"]);
  });
});
