import { describe, expect, test } from "vitest";
import {
  bankAccountKind,
  bankFeed,
  byCategory,
  feedSummary,
  filterFeed,
  shareOut,
  type FeedLine,
} from "@/modules/finance/bank";
import { looksLikeOfx, parseBankFile, parseOfx } from "@/modules/finance/imports";

const BANK = "bank-1";
const CARD = "card-1";
const other = (accountId: string, code: string, name: string, debit: bigint, credit: bigint) => ({
  accountId,
  code,
  name,
  debit,
  credit,
});
const line = (n: number, accountId: string, debit: bigint, credit: bigint, others: FeedLine["others"], memo = `Line ${n}`): FeedLine => ({
  id: `l${n}`,
  entryId: `e${n}`,
  number: n,
  date: `2026-11-${String(n).padStart(2, "0")}`,
  memo,
  source: "MANUAL",
  accountId,
  debit,
  credit,
  location: null,
  others,
});

const lines: FeedLine[] = [
  line(1, BANK, 500_000n, 0n, [other("x", "1100", "Card deposits in transit", 0n, 500_000n)], "Toast payout"),
  line(2, BANK, 0n, 288_000n, [other("r", "6200", "Rent", 288_000n, 0n)], "November rent"),
  line(3, BANK, 0n, 10_000n, [other("f", "5000", "Food", 7_000n, 0n), other("p", "5100", "Packaging", 3_000n, 0n)], "Sysco"),
  line(4, BANK, 0n, 50_000n, [other(CARD, "2100", "Business credit card", 50_000n, 0n)], "Card payment"),
];
const ids = new Set([BANK, CARD]);

describe("bankAccountKind", () => {
  test("cash and bank are 1000–1099 assets; cards are 2100–2199 liabilities", () => {
    expect(bankAccountKind({ type: "ASSET", code: "1010" })).toBe("bank");
    expect(bankAccountKind({ type: "ASSET", code: "1100" })).toBeNull();
    expect(bankAccountKind({ type: "LIABILITY", code: "2100" })).toBe("card");
    expect(bankAccountKind({ type: "LIABILITY", code: "2200" })).toBeNull();
  });
});

describe("shareOut", () => {
  test("shares whole cents and gives the remainder to the biggest", () => {
    expect(shareOut(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
    expect(shareOut(1000n, [700n, 300n])).toEqual([700n, 300n]);
    expect(shareOut(10n, [0n, 5n])).toEqual([0n, 10n]);
  });
});

describe("bankFeed", () => {
  const rows = bankFeed(lines, { bankAccountIds: ids, single: { kind: "bank", opening: 1_000_000n } });

  test("money in is positive, money out negative, with a running balance", () => {
    expect(rows.map((r) => r.amount)).toEqual([500_000n, -288_000n, -10_000n, -50_000n]);
    expect(rows.map((r) => r.balance)).toEqual([1_500_000n, 1_212_000n, 1_202_000n, 1_152_000n]);
  });

  test("names the other side, splits, and spots transfers", () => {
    expect(rows[1].category).toBe("6200 Rent");
    expect(rows[2].category).toBe("Split: Food, Packaging");
    expect(rows[2].parts).toEqual([
      { code: "5000", name: "Food", amount: 7_000n },
      { code: "5100", name: "Packaging", amount: 3_000n },
    ]);
    expect(rows[3].transfer).toBe(true);
    expect(rows[1].transfer).toBe(false);
  });

  test("a card's balance is what is owed: charges add, payments take away", () => {
    const card = bankFeed(
      [
        line(1, CARD, 0n, 4_000n, [other("o", "6400", "Supplies", 4_000n, 0n)]),
        line(2, CARD, 50_000n, 0n, [other(BANK, "1010", "Operating bank", 0n, 50_000n)]),
      ],
      { bankAccountIds: ids, single: { kind: "card", opening: 60_000n } },
    );
    expect(card.map((r) => r.balance)).toEqual([64_000n, 14_000n]);
    expect(card[0].amount).toBe(-4_000n);
  });

  test("no running balance when several accounts are shown", () => {
    expect(bankFeed(lines, { bankAccountIds: ids }).every((r) => r.balance === null)).toBe(true);
  });

  test("a sale entry with several lines names only the side the money came from", () => {
    const [row] = bankFeed(
      [
        line(1, BANK, 10_800n, 0n, [
          other("s", "4000", "Sales", 0n, 10_000n),
          other("t", "2200", "Sales tax payable", 0n, 800n),
          other("x", "1100", "Card deposits in transit", 5_000n, 0n),
        ]),
      ],
      { bankAccountIds: ids },
    );
    expect(row.category).toBe("Split: Sales, Sales tax payable");
    expect(row.parts.reduce((t, p) => t + p.amount, 0n)).toBe(10_800n);
  });
});

describe("summary, categories and filters", () => {
  const rows = bankFeed(lines, { bankAccountIds: ids });

  test("money in and out keep transfers apart; net counts everything", () => {
    expect(feedSummary(rows)).toEqual({
      moneyIn: 500_000n,
      moneyOut: 298_000n,
      transfersIn: 0n,
      transfersOut: 50_000n,
      net: 152_000n,
    });
  });

  test("spending by category, biggest first, with the rest folded", () => {
    expect(byCategory(rows, "out").map((p) => [p.code, p.amount])).toEqual([
      ["6200", 288_000n],
      ["5000", 7_000n],
      ["5100", 3_000n],
    ]);
    expect(byCategory(rows, "out", 2)).toEqual([
      { code: "6200", name: "Rent", amount: 288_000n },
      { code: "", name: "Everything else", amount: 10_000n },
    ]);
    expect(byCategory(rows, "in").map((p) => p.code)).toEqual(["1100"]);
  });

  test("search reads description, category and amount; direction filters", () => {
    expect(filterFeed(rows, { search: "rent" }).map((r) => r.number)).toEqual([2]);
    expect(filterFeed(rows, { search: "packaging" }).map((r) => r.number)).toEqual([3]);
    expect(filterFeed(rows, { search: "$2,880" }).map((r) => r.number)).toEqual([2]);
    expect(filterFeed(rows, { direction: "in" }).map((r) => r.number)).toEqual([1]);
    expect(filterFeed(rows, { direction: "out" })).toHaveLength(3);
    expect(filterFeed(rows, { code: "5100" }).map((r) => r.number)).toEqual([3]);
    expect(filterFeed(rows, { code: "2100" })).toEqual([]);
  });
});

// A made-up OFX 1 (SGML) download: tags are not closed.
const ofx = `OFXHEADER:100
DATA:OFXSGML
VERSION:102

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261130120000</SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD
<BANKACCTFROM><BANKID>000000000<ACCTID>1234<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261101<DTEND>20261130
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261103120000.000[-5:EST]<TRNAMT>-2880.00<FITID>A1<NAME>LANDLORD LLC<MEMO>NOV RENT
</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261104<TRNAMT>1,250.50<FITID>A2<NAME>TOAST DEPOSIT
</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261105<TRNAMT>0.00<FITID>A3<NAME>ZERO
</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261106<TRNAMT>-12.00<FITID>A4<NAME>SYSCO &amp; CO
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL><BALAMT>10358.50<DTASOF>20261130</LEDGERBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe("parseOfx", () => {
  test("reads each transaction, with the bank's id as the fingerprint", () => {
    const result = parseOfx(ofx, "USD");
    if ("error" in result) throw new Error(result.error);
    expect(result.rows.map((r) => [r.date, r.amount, r.description, r.ref])).toEqual([
      ["2026-11-03", -288_000n, "LANDLORD LLC · NOV RENT", "ofx:A1"],
      ["2026-11-04", 125_050n, "TOAST DEPOSIT", "ofx:A2"],
      ["2026-11-06", -1_200n, "SYSCO & CO", "ofx:A4"],
    ]);
    expect(result.problems).toEqual(["Line 3: the amount is zero, so it was left out."]);
    expect(result.rows[0].suggestedCode).toBe("6200");
    expect(result.balance).toEqual({ date: "2026-11-30", amount: 1_035_850n });
  });

  test("OFX 2 (XML, closed tags) reads the same", () => {
    const xml = `<?xml version="1.0"?><?OFX OFXHEADER="200"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><DTPOSTED>20261110</DTPOSTED><TRNAMT>-45.00</TRNAMT><FITID>X9</FITID><NAME>Gusto payroll</NAME></STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const result = parseOfx(xml, "USD");
    if ("error" in result) throw new Error(result.error);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ date: "2026-11-10", amount: -4_500n, ref: "ofx:X9", suggestedCode: "6000" });
    expect(result.balance).toBeNull();
  });

  test("refuses files with two accounts or no transactions", () => {
    expect(parseOfx(`<OFX><ACCTID>1<ACCTID>2<STMTTRN><TRNAMT>1</OFX>`, "USD")).toEqual({
      error: "This file holds more than one account. Download one account at a time.",
    });
    expect(parseOfx(`<OFX></OFX>`, "USD")).toEqual({ error: "The file has no transactions to import." });
  });

  test("parseBankFile picks OFX or CSV by what the file holds", () => {
    expect(looksLikeOfx(ofx)).toBe(true);
    expect(looksLikeOfx("Date,Description,Amount")).toBe(false);
    const csv = parseBankFile("Date,Description,Amount\n2026-11-03,Rent,-2880.00\n", "USD");
    if ("error" in csv) throw new Error(csv.error);
    expect(csv.rows[0].amount).toBe(-288_000n);
    expect(csv.balance).toBeNull();
  });
});
