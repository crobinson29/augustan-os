import fs from "node:fs";
import { describe, expect, test } from "vitest";
import { checkBalanced } from "@/modules/finance/journal";
import {
  detectPos,
  guessMapping,
  owed,
  paid,
  posDayLines,
  readMapping,
  readPosFile,
  type PosDay,
} from "@/modules/finance/pos-import";

const balanced = (day: PosDay) =>
  checkBalanced(posDayLines(day).map((l) => ({ ...l, accountId: l.code, locationId: null })));
const read = (text: string) => {
  const result = readPosFile(text, "USD");
  if ("error" in result) throw new Error(result.error);
  return result;
};

describe("guessing columns", () => {
  test("Toast-style daily file", () => {
    const headers = ["Business Date", "Location", "Net Sales", "Tax", "Tips", "Credit/Debit", "Cash", "Gift Card"];
    const m = guessMapping(headers);
    expect(m).toMatchObject({ date: 0, location: 1, netSales: 2, tax: 3, tips: 4, card: 5, cash: 6, giftRedeemed: 7, fees: -1 });
    expect(detectPos(headers)).toBe("daily summary");
  });

  test("Square Transactions CSV: Net Sales not Gross, Fees not Third Party Fees", () => {
    const headers = fs.readFileSync("docs/samples/square-transactions-sample.csv", "utf8").split("\n")[0].split(",");
    const m = guessMapping(headers);
    const name = (i: number) => headers[i];
    expect(name(m.netSales)).toBe("Net Sales");
    expect(name(m.fees)).toBe("Fees");
    expect(name(m.giftRedeemed)).toBe("Square Gift Card");
    expect(name(m.refunds)).toBe("Partial Refunds");
    expect(name(m.otherPayments)).toBe("Other Tender");
    expect(name(m.location)).toBe("Location");
    expect(detectPos(headers)).toBe("Square");
  });

  test("the person's choices win; bad values mean 'not in the file'", () => {
    const headers = ["Day", "Amount", "VAT", "Paid by card"];
    const m = readMapping({ netSales: "1", tax: "2", card: "3", cash: "-1", tips: "99" }, headers);
    expect(m).toMatchObject({ date: 0, netSales: 1, tax: 2, card: 3, cash: -1, tips: -1 });
  });
});

describe("reading days", () => {
  test("adds payment rows up per shop per day, with refunds, fees and gift cards", () => {
    const csv = [
      "Date,Location,Net Sales,Gift Card Sales,Tax,Tip,Partial Refunds,Card,Cash,Square Gift Card,Fees",
      "12/08/2026,Downtown,$10.00,$0.00,$0.80,$1.00,$0.00,$11.80,$0.00,$0.00,-$0.46",
      "12/08/2026,Downtown,$20.00,$25.00,$1.60,$0.00,-$5.00,$0.00,$41.60,$0.00,$0.00",
      "12/08/2026,Lakeside,$5.00,$0.00,$0.40,$0.00,$0.00,$0.00,$0.00,$5.40,$0.00",
      "12/08/2026,Downtown,-$4.00,$0.00,-$0.32,$0.00,$0.00,-$4.32,$0.00,$0.00,$0.00",
    ].join("\n");
    const { days, problems } = read(csv);
    expect(problems).toEqual([]);
    expect(days).toHaveLength(2);
    const [downtown, lakeside] = days;
    expect(downtown).toMatchObject({ date: "2026-12-08", locationName: "Downtown", rows: 3, netSales: 2_600n, refunds: 500n, fees: 46n, giftCardSales: 2_500n, overShort: 0n });
    expect(paid(downtown)).toBe(owed(downtown));
    expect(balanced(downtown)).toBeNull();
    expect(posDayLines(downtown)).toEqual([
      { code: "1100", debit: 702n, credit: 0n }, // card 7.48 less fees 0.46
      { code: "1000", debit: 4_160n, credit: 0n },
      { code: "2400", debit: 0n, credit: 2_500n }, // gift cards sold
      { code: "6300", debit: 46n, credit: 0n },
      { code: "4000", debit: 0n, credit: 2_100n }, // 26.00 sales less 5.00 refunded
      { code: "2200", debit: 0n, credit: 208n },
      { code: "2310", debit: 0n, credit: 100n },
    ]);
    expect(posDayLines(lakeside)).toEqual([
      { code: "2400", debit: 540n, credit: 0n },
      { code: "4000", debit: 0n, credit: 500n },
      { code: "2200", debit: 0n, credit: 40n },
    ]);
  });

  test("a few cents off goes to over/short; more is left out with the reason", () => {
    const csv = "Date,Net Sales,Tax,Card,Cash\n2026-12-01,100.00,8.00,108.40,0\n2026-12-02,100.00,8.00,100.00,0";
    const { days, problems } = read(csv);
    expect(days).toHaveLength(1);
    expect(days[0].overShort).toBe(40n);
    expect(posDayLines(days[0])).toContainEqual({ code: "6950", debit: 0n, credit: 40n });
    expect(balanced(days[0])).toBeNull();
    expect(problems).toEqual(["2026-12-02: payments (100.00) don't match what was owed (108.00). Check the columns chosen."]);
  });

  test("names missing columns, and refuses days with more refunded than sold", () => {
    expect(readPosFile("Date,Net Sales\n2026-12-01,100", "USD")).toEqual({
      error: "Choose the column for: Tax, Card payments or Cash payments. This file has: Date, Net Sales.",
    });
    const { days, problems } = read("Date,Net Sales,Tax,Card\n2026-12-01,-10.00,-0.80,-10.80");
    expect(days).toEqual([]);
    expect(problems[0]).toMatch(/more was refunded than sold/);
  });

  test("the Toast daily sample: 28 shop-days, all balanced", () => {
    const { days, problems } = read(fs.readFileSync("docs/samples/pos-daily-sales-sample.csv", "utf8"));
    expect(problems).toEqual([]);
    expect(days).toHaveLength(28);
    expect(days.every((d) => balanced(d) === null && d.overShort === 0n)).toBe(true);
  });

  test("the Square sample: 4 shop-days from 25 payments, with a refund", () => {
    const { days, problems } = read(fs.readFileSync("docs/samples/square-transactions-sample.csv", "utf8"));
    expect(problems).toEqual([]);
    expect(days.map((d) => [d.date, d.locationName, d.rows])).toEqual([
      ["2026-12-08", "Downtown", 6],
      ["2026-12-08", "Lakeside", 6],
      ["2026-12-09", "Downtown", 6],
      ["2026-12-09", "Lakeside", 7],
    ]);
    expect(days.every((d) => balanced(d) === null && d.overShort === 0n && d.fees > 0n)).toBe(true);
  });
});
