import { describe, expect, test } from "vitest";
import { isInputError, parsePercentChange, parsePeriod, parseShop, parseShops } from "@/modules/finance/tool-inputs";

const today = new Date(Date.UTC(2026, 11, 18)); // Friday, Dec 18, 2026
const period = (text: string, on = today) => parsePeriod(text, on);

describe("reading periods", () => {
  test("empty text means: use the default", () => {
    expect(period("")).toBeNull();
    expect(period("   ")).toBeNull();
  });

  test("words relative to today", () => {
    expect(period("last month")).toEqual({ from: "2026-11-01", to: "2026-11-30", label: "November 2026" });
    expect(period("This Month")).toEqual({ from: "2026-12-01", to: "2026-12-18", label: "December so far" });
    expect(period("this year")).toEqual({ from: "2026-01-01", to: "2026-12-18", label: "2026 so far" });
    expect(period("ytd")).toEqual({ from: "2026-01-01", to: "2026-12-18", label: "2026 so far" });
    expect(period("last year")).toEqual({ from: "2025-01-01", to: "2025-12-31", label: "2025" });
    expect(period("today")).toEqual({ from: "2026-12-18", to: "2026-12-18", label: "Today" });
    expect(period("yesterday")).toEqual({ from: "2026-12-17", to: "2026-12-17", label: "Yesterday" });
  });

  test("last few whole months", () => {
    expect(period("last 3 months")).toEqual({ from: "2026-09-01", to: "2026-11-30", label: "Last 3 months" });
    expect(period("past 12 months")).toEqual({ from: "2025-12-01", to: "2026-11-30", label: "Last 12 months" });
    expect(isInputError(period("last 0 months"))).toBe(true);
  });

  test("month names, with or without a year", () => {
    expect(period("July 2026")).toEqual({ from: "2026-07-01", to: "2026-07-31", label: "July 2026" });
    expect(period("in jul")).toEqual({ from: "2026-07-01", to: "2026-07-31", label: "July 2026" });
    expect(period("february of 2028")).toEqual({ from: "2028-02-01", to: "2028-02-29", label: "February 2028" });
    expect(period("2026-08")).toEqual({ from: "2026-08-01", to: "2026-08-31", label: "August 2026" });
  });

  test("a month without a year is its most recent occurrence", () => {
    const march = new Date(Date.UTC(2026, 2, 10));
    expect(period("december", march)).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
    expect(period("march", march)).toMatchObject({ from: "2026-03-01" }); // the current month counts
  });

  test("quarters and years", () => {
    expect(period("Q3 2026")).toEqual({ from: "2026-07-01", to: "2026-09-30", label: "Q3 2026" });
    expect(period("q1", new Date(Date.UTC(2026, 1, 1)))).toMatchObject({ from: "2026-01-01" }); // Q1 has started
    expect(period("q2", new Date(Date.UTC(2026, 1, 1)))).toMatchObject({ from: "2025-04-01" }); // Q2 hasn't yet
    expect(period("2025")).toEqual({ from: "2025-01-01", to: "2025-12-31", label: "2025" });
  });

  test("exact dates and ranges", () => {
    expect(period("2026-07-04")).toEqual({ from: "2026-07-04", to: "2026-07-04", label: "2026-07-04" });
    expect(period("2026-07-01 to 2026-07-15")).toEqual({ from: "2026-07-01", to: "2026-07-15", label: "2026-07-01 to 2026-07-15" });
    expect(period("from 2026-07-01 to 2026-07-31")).toMatchObject({ label: "July 2026" });
    expect(period("2026-07-01 - 2026-07-15")).toMatchObject({ to: "2026-07-15" });
  });

  test("clear errors instead of guesses", () => {
    for (const bad of ["2026-02-30", "2026-13", "2026-07-31 to 2026-07-01", "next tuesday", "ju"]) {
      expect(isInputError(period(bad)), bad).toBe(true);
    }
    expect(period("whenever")).toMatchObject({ error: expect.stringContaining("last month") });
  });
});

describe("finding a shop", () => {
  const shops = [
    { id: "1", name: "Downtown", code: "S1" },
    { id: "2", name: "Riverside", code: "S2" },
    { id: "3", name: "Mall", code: "S3" },
    { id: "4", name: "Lakeside", code: "S4" },
  ];

  test("by code, name or the start of a name, ignoring case", () => {
    expect(parseShop("S4", shops)).toMatchObject({ name: "Lakeside" });
    expect(parseShop("lakeside", shops)).toMatchObject({ code: "S4" });
    expect(parseShop("lake", shops)).toMatchObject({ code: "S4" });
    expect(parseShop("the mall shop", shops)).toMatchObject({ code: "S3" });
  });

  test("empty or 'all' means every shop", () => {
    expect(parseShop("", shops)).toBeNull();
    expect(parseShop("all shops", shops)).toBeNull();
  });

  test("refuses to guess, and lists the shops when nothing matches", () => {
    const twoSides = [...shops, { id: "5", name: "Riverwalk", code: "S5" }];
    expect(parseShop("river", twoSides)).toMatchObject({ error: expect.stringContaining("Riverside or Riverwalk") });
    expect(parseShop("Uptown", shops)).toMatchObject({ error: expect.stringContaining("Downtown (S1)") });
  });
});

describe("reading percentage changes", () => {
  test("into basis points", () => {
    expect(parsePercentChange("+5%")).toBe(500);
    expect(parsePercentChange("5")).toBe(500);
    expect(parsePercentChange("-10%")).toBe(-1000);
    expect(parsePercentChange("2.5%")).toBe(250);
    expect(parsePercentChange(" 0.25 % ")).toBe(25);
    expect(parsePercentChange("")).toBe(0);
  });

  test("refuses nonsense and impossible changes", () => {
    expect(isInputError(parsePercentChange("five"))).toBe(true);
    expect(isInputError(parsePercentChange("5.555%"))).toBe(true);
    expect(isInputError(parsePercentChange("-150%"))).toBe(true);
    expect(isInputError(parsePercentChange("2000%"))).toBe(true);
  });
});

describe("finding shops to compare", () => {
  const shops = [
    { id: "1", name: "Downtown", code: "S1" },
    { id: "2", name: "Riverside", code: "S2" },
    { id: "3", name: "Mall", code: "S3" },
    { id: "4", name: "Lakeside", code: "S4" },
  ];
  const codes = (text: string) => {
    const found = parseShops(text, shops);
    return isInputError(found) ? found : found.map((s) => s.code);
  };

  test("empty or 'all' means every shop", () => {
    expect(codes("")).toEqual(["S1", "S2", "S3", "S4"]);
    expect(codes("all shops")).toEqual(["S1", "S2", "S3", "S4"]);
  });

  test("names and codes, split by commas, 'and', 'vs' or 'with'", () => {
    expect(codes("Lakeside, Mall")).toEqual(["S4", "S3"]);
    expect(codes("lakeside and the mall")).toEqual(["S4", "S3"]);
    expect(codes("S1 vs. S2")).toEqual(["S1", "S2"]);
    expect(codes("Downtown with Riverside & Lakeside")).toEqual(["S1", "S2", "S4"]);
    expect(codes("Mall; mall, S3, Lakeside")).toEqual(["S3", "S4"]);
  });

  test("needs two different shops, and refuses unknown names", () => {
    expect(codes("Lakeside")).toMatchObject({ error: expect.stringContaining("at least two shops") });
    expect(codes("Mall, S3")).toMatchObject({ error: expect.stringContaining("at least two shops") });
    expect(isInputError(parseShops("Lakeside, Nowhere", shops))).toBe(true);
  });
});
