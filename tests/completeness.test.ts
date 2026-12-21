import { describe, expect, test } from "vitest";
import {
  checkCompleteness,
  completenessLines,
  daysIn,
  groupClosedDays,
  parseRangeList,
  readClosedRanges,
  readWeekdays,
  finishedMonths,
  hasIssues,
  missingRanges,
  monthsLabel,
  rangeLabel,
  type CompletenessInput,
} from "@/modules/finance/completeness";
import { centsText, exportCsvRows, exportPdf, type ExportTable } from "@/modules/finance/report-export";

/** Every day from `from` to `to`. */
const days = (from: string, to: string) => {
  const out = new Set<string>();
  for (let d = from; d <= to; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) out.add(d);
  return out;
};
const without = (set: Set<string>, ...drop: string[]) => new Set([...set].filter((d) => !drop.includes(d)));

const shops = [
  { id: "s1", name: "Downtown", firstSale: "2025-01-01" },
  { id: "s2", name: "Riverside", firstSale: "2025-01-01" },
];
const complete: CompletenessInput = {
  from: "2026-11-01",
  to: "2026-11-30",
  today: "2026-12-21",
  shops,
  salesDays: new Map([
    ["s1", days("2026-11-01", "2026-11-30")],
    ["s2", days("2026-11-01", "2026-11-30")],
  ]),
  payroll: new Set(["s1|2026-11", "s2|2026-11"]),
  expenses: new Set(["s1|2026-11", "s2|2026-11"]),
  bankMonths: new Set(["2026-11"]),
  checkBank: true,
  margins: [
    { name: null, netSales: 100_000n, netProfit: 15_000n },
    { name: "Downtown", netSales: 60_000n, netProfit: 10_000n },
  ],
};

describe("labels", () => {
  test("day ranges and months read the way the badge shows them", () => {
    expect(rangeLabel("2026-11-03", "2026-11-05", false)).toBe("Nov 3 to 5");
    expect(rangeLabel("2026-11-03", "2026-11-03", false)).toBe("Nov 3");
    expect(rangeLabel("2026-10-30", "2026-11-02", false)).toBe("Oct 30 to Nov 2");
    expect(rangeLabel("2025-12-30", "2026-01-02", true)).toBe("Dec 30 2025 to Jan 2 2026");
    expect(monthsLabel(["2026-11"], false)).toBe("Nov");
    expect(monthsLabel(["2026-10", "2026-11"], false)).toBe("Oct, Nov");
    expect(monthsLabel(["2026-01", "2026-02", "2026-03", "2026-05"], false)).toBe("Jan to Mar, May");
    expect(monthsLabel(["2025-12", "2026-01", "2026-02"], true)).toBe("Dec 2025 to Feb 2026");
  });
  test("gaps and the months that can be checked", () => {
    expect(missingRanges(without(days("2026-11-01", "2026-11-10"), "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-09"), "2026-11-01", "2026-11-10")).toEqual([
      { from: "2026-11-03", to: "2026-11-05" },
      { from: "2026-11-09", to: "2026-11-09" },
    ]);
    expect(finishedMonths("2026-10-15", "2026-12-31", "2026-12-21")).toEqual(["2026-10", "2026-11"]);
  });
});

describe("checkCompleteness", () => {
  test("nothing missing: no badge", () => {
    const r = checkCompleteness(complete);
    expect(r).toEqual({ missing: [], checks: [] });
    expect(hasIssues(r)).toBe(false);
    expect(completenessLines(r)).toEqual([]);
  });

  test("POS days missing for one shop", () => {
    const r = checkCompleteness({
      ...complete,
      salesDays: new Map([
        ["s1", days("2026-11-01", "2026-11-30")],
        ["s2", without(days("2026-11-01", "2026-11-30"), "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-20")],
      ]),
    });
    expect(r.missing).toEqual([
      {
        kind: "sales",
        text: "POS sales missing Nov 3 to 5, Nov 20 for Riverside",
        gaps: { shopId: "s2", ranges: [{ from: "2026-11-03", to: "2026-11-05" }, { from: "2026-11-20", to: "2026-11-20" }] },
      },
    ]);
  });

  test("a shop with no sales at all, and days before a shop opened", () => {
    const r = checkCompleteness({
      ...complete,
      shops: [...shops, { id: "s3", name: "Mall", firstSale: null }, { id: "s4", name: "Lakeside", firstSale: "2026-11-15" }],
      salesDays: new Map([...complete.salesDays, ["s4", days("2026-11-15", "2026-11-30")]]),
      payroll: new Set([...complete.payroll, "s4|2026-11"]),
      expenses: new Set([...complete.expenses, "s4|2026-11"]),
    });
    expect(r.missing.map((i) => i.text)).toEqual(["No POS sales recorded for Mall"]);
  });

  test("today and later aren't missing yet; neither is an unfinished month", () => {
    const r = checkCompleteness({
      ...complete,
      from: "2026-12-01",
      to: "2026-12-31",
      salesDays: new Map([
        ["s1", days("2026-12-01", "2026-12-20")],
        ["s2", days("2026-12-01", "2026-12-19")],
      ]),
      payroll: new Set(),
      expenses: new Set(),
      bankMonths: new Set(),
    });
    expect(r.missing).toEqual([{ kind: "sales", text: "POS sales missing Dec 20 for Riverside", gaps: { shopId: "s2", ranges: [{ from: "2026-12-20", to: "2026-12-20" }] } }]);
  });

  test("no payroll, no bills, no bank imports", () => {
    const r = checkCompleteness({
      ...complete,
      from: "2026-10-01",
      salesDays: new Map([
        ["s1", days("2026-10-01", "2026-11-30")],
        ["s2", days("2026-10-01", "2026-11-30")],
      ]),
      payroll: new Set(["s1|2026-10", "s2|2026-10", "s1|2026-11"]),
      expenses: new Set(),
      bankMonths: new Set(),
    });
    expect(r.missing.map((i) => i.text)).toEqual([
      "No payroll for Nov at Riverside",
      "No bills or expenses for Oct, Nov",
      "No bank imports for Oct, Nov",
    ]);
    expect(checkCompleteness({ ...complete, payroll: new Set() }).missing.map((i) => i.text)).toEqual(["No payroll for Nov"]);
  });

  test("many gaps are counted rather than all listed", () => {
    const odd = new Set([...days("2026-11-01", "2026-11-30")].filter((d) => Number(d.slice(8)) % 2 === 0));
    const r = checkCompleteness({ ...complete, salesDays: new Map([["s1", odd], ["s2", complete.salesDays.get("s2")!]]) });
    expect(r.missing[0].text).toBe("POS sales missing Nov 1, Nov 3, Nov 5, Nov 7, Nov 9, Nov 11 and 9 more days for Downtown");
  });

  test("a net margin above 60% is flagged, for the total and each shop", () => {
    const r = checkCompleteness({
      ...complete,
      margins: [
        { name: null, netSales: 100_000n, netProfit: 72_400n },
        { name: "Downtown", netSales: 50_000n, netProfit: 30_000n }, // exactly 60%: fine
        { name: "Riverside", netSales: 50_000n, netProfit: 42_400n },
        { name: "Mall", netSales: 0n, netProfit: 5_000n }, // no sales: no margin
      ],
    });
    expect(r.missing).toEqual([]);
    expect(r.checks.map((i) => i.text)).toEqual(["Check: costs may be missing (net margin 72.4%)", "Check: costs may be missing (net margin 84.8% at Riverside)"]);
    expect(completenessLines(r)).toEqual(["Check: costs may be missing (net margin 72.4%)", "Check: costs may be missing (net margin 84.8% at Riverside)"]);
  });

  test("download lines start with Incomplete when data is missing", () => {
    const r = checkCompleteness({ ...complete, bankMonths: new Set() });
    expect(completenessLines(r)).toEqual(["Incomplete: some data is missing for this period", "No bank imports for Nov"]);
  });
});

describe("report downloads", () => {
  const table: ExportTable = {
    title: "Profit and loss",
    subtitle: "Demo · 2026-11-01 to 2026-11-30",
    currency: "USD",
    columns: ["Downtown", "Total"],
    rows: [
      { label: "Revenue", cells: [], style: "heading" },
      { label: "4000 Sales", cells: [123_456n, 200_000n] },
      { label: "Net profit", cells: [-5n, 1_000n], style: "strong" },
      { label: "Profit margin", cells: ["12.5%", "0.5%"] },
    ],
  };
  test("amounts as plain numbers", () => {
    expect(centsText(123_456n)).toBe("1234.56");
    expect(centsText(-5n)).toBe("-0.05");
  });
  test("CSV carries the badge under the title", () => {
    const rows = exportCsvRows(table, ["Incomplete: some data is missing for this period", "No payroll for Nov"]);
    expect(rows.slice(0, 5)).toEqual([["Profit and loss"], ["Demo · 2026-11-01 to 2026-11-30"], ["Incomplete: some data is missing for this period"], ["No payroll for Nov"], []]);
    expect(rows[5]).toEqual(["", "Downtown", "Total"]);
    expect(rows[7]).toEqual(["4000 Sales", "1234.56", "2000.00"]);
    expect(exportCsvRows(table, [])[2]).toEqual([]);
  });
  test("PDF carries the badge", () => {
    const text = Buffer.from(exportPdf(table, ["Incomplete: some data is missing for this period", "No payroll for Nov"])).toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("(INCOMPLETE) Tj");
    expect(text).toContain("No payroll for Nov");
    expect(Buffer.from(exportPdf(table, [])).toString("latin1")).not.toContain("INCOMPLETE");
  });
});

describe("closed days", () => {
  // Riverside sold nothing on Mondays (Nov 2, 9, 16, 23, 30), Thanksgiving (Nov 26) or Nov 3 to 5.
  const mondays = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"];
  const sold = without(days("2026-11-01", "2026-11-30"), ...mondays, "2026-11-26", "2026-11-03", "2026-11-04", "2026-11-05");
  const input = (closed: { closedWeekdays?: number[]; closedDays?: Set<string> }): CompletenessInput => ({
    ...complete,
    shops: [shops[0], { ...shops[1], ...closed }],
    salesDays: new Map([["s1", complete.salesDays.get("s1")!], ["s2", sold]]),
  });

  test("closed weekdays and closed dates don't count as missing", () => {
    expect(checkCompleteness(input({})).missing[0].text).toBe("POS sales missing Nov 2 to 5, Nov 9, Nov 16, Nov 23, Nov 26, Nov 30 for Riverside");
    expect(checkCompleteness(input({ closedWeekdays: [1] })).missing[0].text).toBe("POS sales missing Nov 3 to 5, Nov 26 for Riverside");
    expect(checkCompleteness(input({ closedWeekdays: [1], closedDays: new Set(["2026-11-26", ...daysIn("2026-11-03", "2026-11-05")]) })).missing).toEqual([]);
  });

  test("a closed day only matters for the shop it belongs to", () => {
    const r = checkCompleteness({
      ...input({ closedWeekdays: [1], closedDays: new Set(["2026-11-26", ...daysIn("2026-11-03", "2026-11-05")]) }),
      salesDays: new Map([["s1", without(days("2026-11-01", "2026-11-30"), "2026-11-26")], ["s2", sold]]),
    });
    expect(r.missing.map((i) => i.text)).toEqual(["POS sales missing Nov 26 for Downtown"]);
  });

  test("reading the days to mark closed", () => {
    expect(readClosedRanges([{ from: "2026-12-24", to: "2026-12-26" }], "2026-12-21")).toEqual({ days: ["2026-12-24", "2026-12-25", "2026-12-26"] });
    expect(readClosedRanges([{ from: "2026-12-25", to: "" }], "2026-12-21")).toEqual({ days: ["2026-12-25"] });
    expect(readClosedRanges(parseRangeList("2026-11-03:2026-11-05,2026-11-20:2026-11-20,2026-11-04:2026-11-04"), "2026-12-21")).toEqual({
      days: ["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-20"],
    });
    expect(readClosedRanges([], "2026-12-21")).toEqual({ error: "Choose the days the shop was closed." });
    expect(readClosedRanges([{ from: "2026-02-30", to: "" }], "2026-12-21")).toEqual({ error: "Enter dates as YYYY-MM-DD." });
    expect(readClosedRanges([{ from: "2026-12-26", to: "2026-12-24" }], "2026-12-21")).toEqual({ error: "The last day is before the first." });
    expect(readClosedRanges([{ from: "2028-01-01", to: "" }], "2026-12-21")).toEqual({ error: "Closed days can be entered up to a year ahead." });
    expect(readClosedRanges([{ from: "2026-01-01", to: "2026-03-31" }], "2026-12-21")).toEqual({ error: "Mark at most 62 days at a time." });
  });

  test("weekday checkboxes", () => {
    expect(readWeekdays(["1", "0", "1", "7", "x", "6"])).toEqual([0, 1, 6]);
    expect(readWeekdays([])).toEqual([]);
  });

  test("back-to-back days with the same note are listed together", () => {
    const groups = groupClosedDays([
      { id: "c", date: "2026-12-26", note: "Christmas" },
      { id: "a", date: "2026-12-24", note: "Christmas" },
      { id: "b", date: "2026-12-25", note: "Christmas" },
      { id: "d", date: "2026-12-27", note: null },
      { id: "e", date: "2026-12-31", note: null },
      { id: "f", date: "2027-01-01", note: null },
    ]);
    expect(groups).toEqual([
      { from: "2026-12-24", to: "2026-12-26", note: "Christmas", ids: ["a", "b", "c"] },
      { from: "2026-12-27", to: "2026-12-27", note: null, ids: ["d"] },
      { from: "2026-12-31", to: "2027-01-01", note: null, ids: ["e", "f"] },
    ]);
    expect(groupClosedDays([])).toEqual([]);
  });
});
