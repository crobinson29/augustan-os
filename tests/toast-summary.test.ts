import { describe, expect, it } from "vitest";
import { readXlsx } from "@/lib/xlsx";
import {
  isWholeMonth,
  monthLabel,
  parseToastSummary,
  periodLabel,
  rangesOverlap,
  readCellAmount,
  refDays,
  summaryRangeProblem,
  summaryRef,
  toastMonthCodes,
  toastMonthLines,
  type ToastMonth,
} from "@/modules/finance/toast-summary";
import { makeXlsx, toastSummarySheets } from "./support/make-xlsx";

// All shops and numbers here are made up.
const july = {
  from: "2026-07-01",
  to: "2026-07-31",
  gross: 10200,
  discounts: 200,
  tax: 900,
  tips: 300,
  giftSold: 50,
  cash: 3000,
  card: 8150,
  gift: 80,
  other: 20,
};

function parse(o: Partial<typeof july> & Record<string, unknown> = {}, fileName = "SalesSummary.xlsx") {
  const sheets = readXlsx(makeXlsx(toastSummarySheets({ ...july, ...o }), { inlineStrings: true }));
  return parseToastSummary(sheets, fileName, "USD");
}

function ok(result: ReturnType<typeof parse>): ToastMonth {
  if ("error" in result) throw new Error(result.error);
  return result.month;
}

describe("readCellAmount", () => {
  it("reads spreadsheet amounts to the cent", () => {
    expect(readCellAmount("51845.45", "USD")).toBe(5184545n);
    expect(readCellAmount("-243.14", "USD")).toBe(-24314n);
    expect(readCellAmount("0.0", "USD")).toBe(0n);
    expect(readCellAmount("", "USD")).toBe(0n);
    expect(readCellAmount("12", "USD")).toBe(1200n);
  });

  it("drops Excel's rounding noise past the cents", () => {
    expect(readCellAmount("3206.20000001", "USD")).toBe(320620n);
    expect(readCellAmount("40369.32999999", "USD")).toBe(4036933n);
    expect(readCellAmount("-0.005", "USD")).toBe(-1n);
    expect(readCellAmount("1.5E3", "USD")).toBe(150000n);
  });

  it("reads typed amounts and refuses words", () => {
    expect(readCellAmount("$1,234.50", "USD")).toBe(123450n);
    expect(readCellAmount("n/a", "USD")).toBeNull();
  });
});

describe("parseToastSummary", () => {
  it("reads the month, the shop and every total", () => {
    const m = ok(parse());
    expect(m).toEqual({
      from: "2026-07-01",
      to: "2026-07-31",
      month: "2026-07",
      wholeMonth: true,
      locationName: "Riverside Creamery",
      grossSales: 1020000n,
      discounts: 20000n,
      netSales: 1000000n,
      tax: 90000n,
      tips: 30000n,
      giftCardsSold: 5000n,
      card: 815000n,
      cash: 300000n,
      giftCardsRedeemed: 8000n,
      otherPayments: 2000n,
      overShort: 0n, // payments equal what was owed
    });
    expect(m.overShort).toBe(0n);
  });

  it("records Toast's unpaid orders as over/short", () => {
    // Customers paid $6.32 more than owed; Toast shows unpaid orders of -6.32.
    const m = ok(parse({ cash: 3006.32, unpaid: -6.32 }));
    expect(m.overShort).toBe(632n);
    const short = ok(parse({ cash: 2999.99, unpaid: 0.01 }));
    expect(short.overShort).toBe(-1n);
  });

  it("builds a balanced entry", () => {
    const m = ok(parse({ cash: 3006.32, unpaid: -6.32 }));
    const lines = toastMonthLines(m);
    const debits = lines.reduce((t, l) => t + l.debit, 0n);
    const credits = lines.reduce((t, l) => t + l.credit, 0n);
    expect(debits).toBe(credits);
    expect(lines).toEqual([
      { code: "1100", debit: 817000n, credit: 0n }, // card + Scan to Pay
      { code: "1000", debit: 300632n, credit: 0n },
      { code: "2400", debit: 8000n, credit: 0n }, // gift cards used
      { code: "4000", debit: 0n, credit: 1020000n }, // gross sales
      { code: "4900", debit: 20000n, credit: 0n }, // discounts
      { code: "2200", debit: 0n, credit: 90000n },
      { code: "2310", debit: 0n, credit: 30000n },
      { code: "2400", debit: 0n, credit: 5000n }, // gift cards sold
      { code: "6950", debit: 0n, credit: 632n },
    ]);
    expect(toastMonthCodes(m)).toContain("6950");
    expect(toastMonthCodes(ok(parse()))).not.toContain("6950");
  });

  it("finds the month from a renamed file when the title is missing", () => {
    const sheets = toastSummarySheets(july);
    sheets[0].rows[0] = ["Sales summary"];
    const result = parseToastSummary(readXlsx(makeXlsx(sheets)), "2026-07_Riverside_SalesSummary.xlsx", "USD");
    expect(ok(result).from).toBe("2026-07-01");
    expect(ok(result).to).toBe("2026-07-31");
  });

  it("allows reports without a shop name (the shop is chosen on screen)", () => {
    expect(ok(parse({ shop: null } as never)).locationName).toBeNull();
  });

  it("reads a week (any days within one month)", () => {
    const week = ok(parse({ from: "2026-07-06", to: "2026-07-12" }));
    expect(week.wholeMonth).toBe(false);
    expect(week.month).toBe("2026-07");
    expect(week.to).toBe("2026-07-12");
    expect(ok(parse({ from: "2026-02-01", to: "2026-02-28" })).wholeMonth).toBe(true);
  });

  it("refuses a week that runs into the next month, saying how to split it", () => {
    expect(parse({ from: "2026-06-29", to: "2026-07-05" })).toEqual({
      error:
        "The report covers 2026-06-29 to 2026-07-05, which runs into the next month. In Toast, export " +
        "2026-06-29 to 2026-06-30 and 2026-07-01 to 2026-07-05 as two files, so each month's sales stay in that month.",
    });
  });

  it("refuses reports for several shops", () => {
    const sheets = toastSummarySheets(july);
    sheets[0].rows.splice(2, 0, ["-Lakeside Creamery"]);
    const result = parseToastSummary(readXlsx(makeXlsx(sheets)), "x.xlsx", "USD");
    expect(result).toEqual({
      error: "The report covers 2 shops (Riverside Creamery, Lakeside Creamery). Export one shop per file.",
    });
  });

  it("refuses totals that don't add up", () => {
    const result = parse({ cash: 3010 }); // $10 more cash, with no unpaid orders to explain it
    expect("error" in result && result.error).toMatch(/don't add up to the report's total/);
  });

  it("refuses payment types it can't record", () => {
    const result = parse({ extraPaymentType: "House Account" });
    expect(result).toEqual({ error: 'The report has "House Account" payments, which Augustan can\'t import yet.' });
  });

  it("refuses workbooks that aren't a Sales Summary", () => {
    const result = parseToastSummary(
      readXlsx(makeXlsx([{ name: "Sheet1", rows: [["SalesSummary_2026-07-01_2026-07-31"]] }])),
      "x.xlsx",
      "USD",
    );
    expect("error" in result && result.error).toMatch(/doesn't look like a Toast Sales Summary/);
  });
});

describe("monthLabel", () => {
  it("names the month", () => {
    expect(monthLabel("2026-07")).toBe("July 2026");
    expect(monthLabel("2025-12")).toBe("December 2025");
  });
});

describe("the sample file in docs/samples", () => {
  it("imports as Riverside, December 2026", async () => {
    const { readFileSync } = await import("node:fs");
    const bytes = new Uint8Array(readFileSync("docs/samples/toast-monthly-summary-sample.xlsx"));
    const m = ok(parseToastSummary(readXlsx(bytes), "toast-monthly-summary-sample.xlsx", "USD"));
    expect(m.month).toBe("2026-12");
    expect(m.locationName).toBe("Demo Creamery Riverside");
    expect(m.netSales).toBe(2429755n);
    expect(m.overShort).toBe(125n);
  });
});

describe("Sales Summary date ranges", () => {
  it("checks the dates", () => {
    expect(summaryRangeProblem("2026-07-06", "2026-07-12")).toBeNull();
    expect(summaryRangeProblem("2026-07-12", "2026-07-06")).toMatch(/ends .* before it starts/);
    expect(summaryRangeProblem("2026-02-30", "2026-02-30")).toMatch(/can't be read/);
    expect(isWholeMonth("2026-07-01", "2026-07-31")).toBe(true);
    expect(isWholeMonth("2026-07-01", "2026-07-30")).toBe(false);
    expect(isWholeMonth("2028-02-01", "2028-02-29")).toBe(true);
  });

  it("gives whole months and parts of months their own fingerprints", () => {
    const month = { from: "2026-07-01", to: "2026-07-31", month: "2026-07", wholeMonth: true };
    const week = { from: "2026-07-06", to: "2026-07-12", month: "2026-07", wholeMonth: false };
    expect(summaryRef("S2", month)).toBe("toast-month:S2:2026-07");
    expect(summaryRef("S2", week)).toBe("toast-sum:S2:2026-07-06:2026-07-12");
    expect(periodLabel(month)).toBe("July 2026");
    expect(periodLabel(week)).toBe("July 6–12, 2026");
    expect(periodLabel({ ...week, to: "2026-07-06" })).toBe("July 6, 2026");
  });

  it("reads which shop and days an imported entry covers", () => {
    expect(refDays("toast-month:S2:2026-02")).toEqual({ shop: "S2", from: "2026-02-01", to: "2026-02-28" });
    expect(refDays("toast-sum:S2:2026-07-06:2026-07-12")).toEqual({ shop: "S2", from: "2026-07-06", to: "2026-07-12" });
    expect(refDays("pos:S2:2026-07-09")).toEqual({ shop: "S2", from: "2026-07-09", to: "2026-07-09" });
    expect(refDays("toast:S2:2026-07-09")).toEqual({ shop: "S2", from: "2026-07-09", to: "2026-07-09" });
    expect(refDays("bank1:abc")).toBeNull();
    expect(refDays("ofx:123")).toBeNull();
  });

  it("finds overlapping days", () => {
    const week = { from: "2026-07-06", to: "2026-07-12" };
    expect(rangesOverlap(week, { from: "2026-07-12", to: "2026-07-18" })).toBe(true);
    expect(rangesOverlap(week, { from: "2026-07-13", to: "2026-07-19" })).toBe(false);
    expect(rangesOverlap(week, { from: "2026-07-01", to: "2026-07-31" })).toBe(true);
  });
});
