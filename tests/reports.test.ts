import { describe, expect, test } from "vitest";
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import {
  balanceSheet,
  cashFlow,
  isCashAccount,
  margin,
  profitAndLoss,
  quickPeriods,
  type AccountTotal,
} from "@/modules/finance/reports";

const t = (
  code: string,
  type: AccountType,
  group: AccountGroup,
  column: string | null,
  debit: number,
  credit: number,
): AccountTotal => ({ code, name: `Account ${code}`, type, group, column, debit: BigInt(debit), credit: BigInt(credit) });

describe("profit and loss", () => {
  const totals = [
    t("4000", "INCOME", "REVENUE", "shopA", 0, 10000),
    t("4000", "INCOME", "REVENUE", "shopB", 0, 5000),
    t("4900", "INCOME", "CONTRA_REVENUE", "shopA", 500, 0),
    t("5000", "EXPENSE", "COST_OF_SALES", "shopA", 3000, 0),
    t("5000", "EXPENSE", "COST_OF_SALES", "shopB", 1500, 0),
    t("6200", "EXPENSE", "OPERATING_EXPENSE", "shopA", 2000, 0),
    t("6200", "EXPENSE", "OPERATING_EXPENSE", "shopB", 2000, 0),
    t("6800", "EXPENSE", "OPERATING_EXPENSE", null, 100, 0),
    t("4950", "INCOME", "OTHER_INCOME", null, 0, 50),
  ];
  const pl = profitAndLoss(totals);

  test("works out each subtotal for the whole business", () => {
    expect(pl.netSales.total).toBe(14500n); // 15,000 sales − 500 refunds
    expect(pl.grossProfit.total).toBe(10000n); // − 4,500 cost of sales
    expect(pl.operatingProfit.total).toBe(5900n); // − 4,100 running costs
    expect(pl.netProfit.total).toBe(5950n); // + 50 other income
  });

  test("works out each shop separately, and the columns add up to the total", () => {
    expect(pl.netProfit.amounts.get("shopA")).toBe(4500n); // 10,000 − 500 − 3,000 − 2,000
    expect(pl.netProfit.amounts.get("shopB")).toBe(1500n);
    expect(pl.netProfit.amounts.get(null)).toBe(-50n); // bank fee − other income, no shop
    const sumOfColumns = [...pl.netProfit.amounts.values()].reduce((a, b) => a + b, 0n);
    expect(sumOfColumns).toBe(pl.netProfit.total);
  });

  test("one line per account, sorted by code; refunds show as negative sales", () => {
    expect(pl.revenue.lines.map((l) => [l.code, l.total])).toEqual([["4000", 15000n]]);
    expect(pl.contraRevenue.lines[0].total).toBe(-500n);
    expect(pl.operatingExpenses.lines.map((l) => l.code)).toEqual(["6200", "6800"]);
  });

  test("margin", () => {
    expect(margin(5950n, 14500n)).toBe(41);
    expect(margin(1n, 0n)).toBeNull();
  });
});

describe("balance sheet", () => {
  test("assets = liabilities + equity, with unclosed profit inside equity", () => {
    const totals = [
      t("1010", "ASSET", "CURRENT_ASSET", null, 20000, 4000),
      t("1500", "ASSET", "FIXED_ASSET", null, 8000, 0),
      t("2100", "LIABILITY", "CURRENT_LIABILITY", null, 0, 3000),
      t("2700", "LIABILITY", "LONG_TERM_LIABILITY", null, 0, 6000),
      t("3000", "EQUITY", "EQUITY", null, 0, 10000),
      t("4000", "INCOME", "REVENUE", null, 0, 9000),
      t("6200", "EXPENSE", "OPERATING_EXPENSE", null, 4000, 0),
    ];
    const bs = balanceSheet(totals);
    expect(bs.totalAssets.total).toBe(24000n);
    expect(bs.totalLiabilities.total).toBe(9000n);
    expect(bs.unclosedProfit).toBe(5000n);
    expect(bs.totalEquity.total).toBe(15000n);
    expect(bs.difference).toBe(0n);
  });
});

describe("cash flow", () => {
  const line = (code: string, type: AccountType, group: AccountGroup, debit: number, credit: number) => ({
    code,
    name: code,
    type,
    group,
    debit: BigInt(debit),
    credit: BigInt(credit),
  });

  test("files cash movements by where they came from or went", () => {
    const rows = cashFlow([
      // Cash sale: register +1,080 for sales 1,000 and tax 80.
      [line("1000", "ASSET", "CURRENT_ASSET", 1080, 0), line("4000", "INCOME", "REVENUE", 0, 1000), line("2200", "LIABILITY", "CURRENT_LIABILITY", 0, 80)],
      // Rent paid from the bank.
      [line("6200", "EXPENSE", "OPERATING_EXPENSE", 500, 0), line("1010", "ASSET", "CURRENT_ASSET", 0, 500)],
      // Register cash to the bank: not a cash flow at all.
      [line("1010", "ASSET", "CURRENT_ASSET", 300, 0), line("1000", "ASSET", "CURRENT_ASSET", 0, 300)],
    ]);
    expect(rows.map((r) => ({ key: r.key, title: r.title, amount: r.amount }))).toEqual([
      { key: "sales", title: "Sales received", amount: 1000n },
      { key: "operating", title: "Paid for running costs (wages, rent, fees…)", amount: -500n },
      { key: "owedNow", title: "Owed, collected or prepaid (short-term)", amount: 80n },
    ]);
  });

  test("an entry's rows always add up to its cash change", () => {
    // Toast day: cash 100 + card 200 in, gift card 20 redeemed; sales 300, tips 20.
    const rows = cashFlow([
      [
        line("1000", "ASSET", "CURRENT_ASSET", 100, 0),
        line("1100", "ASSET", "CURRENT_ASSET", 200, 0),
        line("2400", "LIABILITY", "CURRENT_LIABILITY", 20, 0),
        line("4000", "INCOME", "REVENUE", 0, 300),
        line("2310", "LIABILITY", "CURRENT_LIABILITY", 0, 20),
      ],
    ]);
    expect(rows.reduce((s, r) => s + r.amount, 0n)).toBe(100n);
    // Sales of 300 count in full; the 200 still on its way from the card processor and
    // the 20 gift card redemption show as short-term items (−220), tips owed as +20.
    expect(rows.map((r) => ({ key: r.key, title: r.title, amount: r.amount }))).toEqual([
      { key: "sales", title: "Sales received", amount: 300n },
      { key: "owedNow", title: "Owed, collected or prepaid (short-term)", amount: -200n },
    ]);
  });

  test("by shop: each line counts for its own shop, and the shops add up to the total", () => {
    const at = (l: ReturnType<typeof line>, locationId: string | null) => ({ ...l, locationId });
    const rows = cashFlow([
      // Shop A's sale banked in the company account (no shop on the cash line).
      [at(line("1010", "ASSET", "CURRENT_ASSET", 1000, 0), null), at(line("4000", "INCOME", "REVENUE", 0, 1000), "A")],
      // Rent split between shops A and B, paid once.
      [
        at(line("6200", "EXPENSE", "OPERATING_EXPENSE", 300, 0), "A"),
        at(line("6200", "EXPENSE", "OPERATING_EXPENSE", 200, 0), "B"),
        at(line("1010", "ASSET", "CURRENT_ASSET", 0, 500), null),
      ],
      // Insurance for the whole company.
      [at(line("6400", "EXPENSE", "OPERATING_EXPENSE", 50, 0), null), at(line("1010", "ASSET", "CURRENT_ASSET", 0, 50), null)],
    ]);
    const operating = rows.find((r) => r.key === "operating")!;
    expect(operating.amount).toBe(-550n);
    expect(Object.fromEntries(operating.amounts)).toEqual({ A: -300n, B: -200n, null: -50n });
    expect(Object.fromEntries(rows.find((r) => r.key === "sales")!.amounts)).toEqual({ A: 1000n });
    for (const r of rows) expect([...r.amounts.values()].reduce((x, y) => x + y, 0n)).toBe(r.amount);
  });

  test("cash accounts are assets numbered 10xx", () => {
    expect(isCashAccount("1010", "ASSET")).toBe(true);
    expect(isCashAccount("1100", "ASSET")).toBe(false);
  });
});

describe("quick periods", () => {
  test("month boundaries, including January", () => {
    const [thisMonth, lastMonth] = quickPeriods(new Date("2026-12-18T00:00:00Z"));
    expect(thisMonth).toMatchObject({ from: "2026-12-01", to: "2026-12-18", label: "December so far" });
    expect(lastMonth).toMatchObject({ from: "2026-11-01", to: "2026-11-30", label: "November" });
    const [, lastJan] = quickPeriods(new Date("2027-01-05T00:00:00Z"));
    expect(lastJan).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
  });
});

describe("balance sheet by shop", () => {
  // Shop A sold 1,000 and shop B 400, both banked in the company account (no shop);
  // shop A owns an oven of 2,000 bought with a loan for the whole company.
  const totals = [
    t("1010", "ASSET", "CURRENT_ASSET", null, 1400, 0),
    t("4000", "INCOME", "REVENUE", "A", 0, 1000),
    t("4000", "INCOME", "REVENUE", "B", 0, 400),
    t("1500", "ASSET", "FIXED_ASSET", "A", 2000, 0),
    t("2700", "LIABILITY", "LONG_TERM_LIABILITY", null, 0, 2000),
  ];
  const bs = balanceSheet(totals, { byColumn: true });

  test("keeps each shop's amounts and the same totals as the one-column sheet", () => {
    const one = balanceSheet(totals);
    expect(bs.totalAssets.total).toBe(one.totalAssets.total);
    expect(bs.totalLiabilitiesAndEquity.total).toBe(one.totalLiabilitiesAndEquity.total);
    expect(bs.difference).toBe(0n);
    expect(bs.totalAssets.amounts.get("A")).toBe(2000n);
    expect(bs.unclosedProfitBy.get("A")).toBe(1000n);
    expect(bs.unclosedProfitBy.get("B")).toBe(400n);
  });

  test("every column balances through 'shared with the rest of the business', which adds up to zero", () => {
    for (const c of ["A", "B", null]) {
      expect(bs.totalAssets.amounts.get(c) ?? 0n).toBe(bs.totalLiabilitiesAndEquity.amounts.get(c) ?? 0n);
    }
    expect(Object.fromEntries(bs.sharedBy)).toEqual({ A: 1000n, B: -400n, null: -600n });
    expect([...bs.sharedBy.values()].reduce((x, y) => x + y, 0n)).toBe(0n);
  });

  test("without columns nothing is shared", () => {
    expect(balanceSheet(totals).sharedBy.size).toBe(0);
  });
});
