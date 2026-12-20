import { describe, expect, test } from "vitest";
import { findColumn, parseCsv } from "@/lib/csv";
import { feeOn, formatRate, monthRange, parseRate, previousMonth } from "@/modules/finance/franchise-fees";
import {
  matchLocation,
  parseBankCsv,
  parseImportAmount,
  parseImportDate,
  possibleMatches,
  suggestCategory,
} from "@/modules/finance/imports";

describe("parseCsv", () => {
  test("handles quotes, commas inside quotes, doubled quotes and Windows line endings", () => {
    const text = '\uFEFFDate,Description,Amount\r\n12/01/2026,"Sysco, Inc.",-45.00\r\n12/02/2026,"Say ""hi""",10\r\n\r\n';
    expect(parseCsv(text)).toEqual([
      ["Date", "Description", "Amount"],
      ["12/01/2026", "Sysco, Inc.", "-45.00"],
      ["12/02/2026", 'Say "hi"', "10"],
    ]);
  });

  test("finds columns by name, ignoring case and spacing", () => {
    expect(findColumn(["Posted Date", "AMOUNT"], ["amount"])).toBe(1);
    expect(findColumn(["Posted  date"], ["posted date"])).toBe(0);
    expect(findColumn(["x"], ["amount"])).toBe(-1);
  });
});

describe("dates and amounts in imported files", () => {
  test("reads common date formats, US month-first", () => {
    expect(parseImportDate("2026-12-01")).toBe("2026-12-01");
    expect(parseImportDate("12/01/2026")).toBe("2026-12-01");
    expect(parseImportDate("12/1/26")).toBe("2026-12-01");
    expect(parseImportDate("2026-12-01T00:00:00")).toBe("2026-12-01");
    expect(parseImportDate("02/30/2026")).toBeNull();
    expect(parseImportDate("yesterday")).toBeNull();
  });

  test("reads amounts with $, commas, minus signs and brackets, exactly", () => {
    expect(parseImportAmount("1,234.56", "USD")).toBe(123456n);
    expect(parseImportAmount("$1,234.56", "USD")).toBe(123456n);
    expect(parseImportAmount("-45.00", "USD")).toBe(-4500n);
    expect(parseImportAmount("(45.00)", "USD")).toBe(-4500n);
    expect(parseImportAmount("12.500", "USD")).toBe(1250n);
    expect(parseImportAmount("", "USD")).toBe(0n);
    expect(parseImportAmount("12.345", "USD")).toBeNull();
    expect(parseImportAmount("abc", "USD")).toBeNull();
  });
});

describe("bank statements", () => {
  test("reads a signed Amount column, suggests categories and fingerprints rows", () => {
    const csv = [
      "Date,Description,Amount",
      "12/01/2026,TOAST DEP 4471 DOWNTOWN,5123.40",
      "12/02/2026,SYSCO FOODS #22,-1650.10",
      "12/02/2026,MONTHLY SERVICE CHARGE,-15.00",
      "12/02/2026,MONTHLY SERVICE CHARGE,-15.00",
      "12/03/2026,MYSTERY VENDOR,-20.00",
      "bad,ROW,1",
    ].join("\n");
    const result = parseBankCsv(csv, "USD");
    if ("error" in result) throw new Error(result.error);
    expect(result.rows).toHaveLength(5);
    expect(result.rows[0]).toMatchObject({ date: "2026-12-01", amount: 512340n, suggestedCode: "1100" });
    expect(result.rows[1]).toMatchObject({ amount: -165010n, suggestedCode: "5000" });
    expect(result.rows[4].suggestedCode).toBeNull();
    // Two identical fees on one day are both kept, with different fingerprints.
    expect(result.rows[2].ref).not.toBe(result.rows[3].ref);
    expect(result.problems).toEqual(['Row 7: couldn\'t read the date "bad".']);
  });

  test("reads separate Debit and Credit (Withdrawal / Deposit) columns", () => {
    const csv = "Posting Date,Payee,Withdrawal,Deposit\n2026-12-05,GUSTO PAYROLL,3400.00,\n2026-12-06,CASH DEPOSIT,,850.00";
    const result = parseBankCsv(csv, "USD");
    if ("error" in result) throw new Error(result.error);
    expect(result.rows.map((r) => [r.amount, r.suggestedCode])).toEqual([
      [-340000n, "6000"],
      [85000n, "1000"],
    ]);
  });

  test("explains missing columns", () => {
    const result = parseBankCsv("When,What\n1,2", "USD");
    expect(result).toEqual({ error: expect.stringContaining("This file has: When, What") });
  });

  test("direction matters for some suggestions", () => {
    expect(suggestCategory("TOAST INC", 100n)).toBe("1100");
    expect(suggestCategory("TOAST INC SUBSCRIPTION", -100n)).toBeNull();
    expect(suggestCategory("SQUARE INC DEPOSIT", 100n)).toBe("1100");
    expect(suggestCategory("BRAND ROYALTY NOV", -100n)).toBe("2500");
  });
});

describe("matching shops", () => {
  test("matches locations by name or code", () => {
    const shops = [
      { name: "Downtown", code: "S1" },
      { name: "Riverside", code: "S2" },
    ];
    expect(matchLocation("S1 Downtown", shops)?.name).toBe("Downtown");
    expect(matchLocation("riverside", shops)?.name).toBe("Riverside");
    expect(matchLocation("S2", shops)?.name).toBe("Riverside");
    expect(matchLocation("Airport", shops)).toBeUndefined();
  });
});

describe("franchise fees", () => {
  test("rounds to the nearest cent", () => {
    expect(feeOn(100000n, 600)).toBe(6000n); // $1,000 × 6% = $60
    expect(feeOn(12345n, 600)).toBe(741n); // $123.45 × 6% = $7.407 → $7.41
    expect(feeOn(12341n, 600)).toBe(740n); // $7.4046 → $7.40
    expect(feeOn(-5n, 600)).toBe(0n);
  });

  test("reads and shows percentages", () => {
    expect(parseRate("6")).toBe(600);
    expect(parseRate("6.5%")).toBe(650);
    expect(parseRate("2.25")).toBe(225);
    expect(parseRate("")).toBeNull();
    expect(parseRate("abc")).toBe("invalid");
    expect(parseRate("6.125")).toBe("invalid");
    expect(formatRate(650)).toBe("6.5%");
    expect(formatRate(600)).toBe("6%");
  });

  test("month ranges", () => {
    const r = monthRange("2026-11");
    expect(r?.start.toISOString().slice(0, 10)).toBe("2026-11-01");
    expect(r?.lastDay.toISOString().slice(0, 10)).toBe("2026-11-30");
    expect(monthRange("2026-13")).toBeNull();
    expect(previousMonth(new Date("2026-01-15T00:00:00Z"))).toBe("2025-12");
  });
});

describe("bank lines already in the books", () => {
  const book = [
    { entryId: "a", number: 10, date: "2026-12-02", memo: "Bill: Dairy Co", amount: -45_000n },
    { entryId: "b", number: 11, date: "2026-12-09", memo: "Card payment", amount: -120_000n },
    { entryId: "c", number: 12, date: "2026-12-09", memo: "Card payment", amount: -120_000n },
  ];

  test("same amount and direction within 4 days is a possible match", () => {
    const m = possibleMatches([{ date: "2026-12-05", amount: -45_000n }], book);
    expect(m[0]?.entryId).toBe("a");
  });

  test("too far apart, other direction or other amount is not", () => {
    const m = possibleMatches(
      [
        { date: "2026-12-08", amount: -45_000n },
        { date: "2026-12-02", amount: 45_000n },
        { date: "2026-12-02", amount: -45_001n },
      ],
      book,
    );
    expect(m).toEqual([null, null, null]);
  });

  test("each recorded entry matches one line only", () => {
    const rows = [
      { date: "2026-12-10", amount: -120_000n },
      { date: "2026-12-10", amount: -120_000n },
      { date: "2026-12-10", amount: -120_000n },
    ];
    const m = possibleMatches(rows, book);
    expect(m.map((x) => x?.entryId ?? null)).toEqual(["b", "c", null]);
  });

  test("the nearest date wins, and lines already imported are skipped", () => {
    const near = [
      { entryId: "x", number: 1, date: "2026-12-01", memo: "", amount: -500n },
      { entryId: "y", number: 2, date: "2026-12-04", memo: "", amount: -500n },
    ];
    expect(possibleMatches([{ date: "2026-12-05", amount: -500n }], near)[0]?.entryId).toBe("y");
    expect(possibleMatches([{ date: "2026-12-05", amount: -500n, alreadyImported: true }], near)).toEqual([null]);
  });
});
