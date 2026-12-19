import { describe, expect, test } from "vitest";
import type { AccountGroup } from "@/generated/prisma/enums";
import { expenseReport, type ExpenseAccount } from "@/modules/finance/expenses";
import type { AccountTotal } from "@/modules/finance/reports";

const account = (code: string, name: string, group: AccountGroup, archived = false): ExpenseAccount => ({
  id: `id-${code}`,
  code,
  name,
  group,
  archived,
  isSystem: false,
});
const total = (code: string, group: AccountGroup, column: string | null, debit: number, credit = 0): AccountTotal => ({
  code,
  name: code,
  type: group === "REVENUE" ? "INCOME" : "EXPENSE",
  group,
  column,
  debit: BigInt(debit),
  credit: BigInt(credit),
});

const accounts = [
  account("6200", "Rent", "OPERATING_EXPENSE"),
  account("5000", "Food", "COST_OF_SALES"),
  account("6120", "Local marketing", "OPERATING_EXPENSE"),
  account("7000", "Interest", "OTHER_EXPENSE"),
  account("6800", "Old account", "OPERATING_EXPENSE", true),
];

describe("the expenses report", () => {
  test("every open account in order, grouped, with what was spent per shop", () => {
    const report = expenseReport(
      accounts,
      [total("5000", "COST_OF_SALES", "s1", 1000), total("5000", "COST_OF_SALES", "s2", 500, 100), total("6200", "OPERATING_EXPENSE", "s1", 3000), total("4000", "REVENUE", "s1", 0, 9000)],
      { showArchived: false, oneCompany: true },
    );
    expect(report.sections.map((s) => [s.group, s.rows.map((r) => r.code)])).toEqual([
      ["COST_OF_SALES", ["5000"]],
      ["OPERATING_EXPENSE", ["6120", "6200"]], // nothing spent on marketing, still listed
      ["OTHER_EXPENSE", ["7000"]],
    ]);
    const food = report.sections[0].rows[0];
    expect(food.amounts).toEqual(new Map([["s1", 1000n], ["s2", 400n]])); // debits − credits
    expect(food.total).toBe(1400n);
    expect(food.account?.id).toBe("id-5000");
    expect(report.sections[1].total).toBe(3000n);
    expect(report.totals).toEqual(new Map([["s1", 4000n], ["s2", 400n]]));
    expect(report.total).toBe(4400n); // sales are not expenses
  });

  test("archived accounts show when asked for, or when they have amounts", () => {
    const codes = (r: ReturnType<typeof expenseReport>) => r.sections.flatMap((s) => s.rows.map((x) => x.code));
    expect(codes(expenseReport(accounts, [], { showArchived: false, oneCompany: true }))).not.toContain("6800");
    expect(codes(expenseReport(accounts, [], { showArchived: true, oneCompany: true }))).toContain("6800");
    expect(codes(expenseReport(accounts, [total("6800", "OPERATING_EXPENSE", null, 250)], { showArchived: false, oneCompany: true }))).toContain("6800");
  });

  test("with several companies, the same code is one row without account links", () => {
    const two = [...accounts, account("6200", "Rent", "OPERATING_EXPENSE")];
    const report = expenseReport(two, [total("6200", "OPERATING_EXPENSE", "co1", 100), total("6200", "OPERATING_EXPENSE", "co2", 200)], {
      showArchived: false,
      oneCompany: false,
    });
    const rent = report.sections[1].rows.filter((r) => r.code === "6200");
    expect(rent).toHaveLength(1);
    expect(rent[0]).toMatchObject({ total: 300n, account: null });
  });

  test("no accounts, no sections", () => {
    expect(expenseReport([], [], { showArchived: false, oneCompany: true })).toEqual({ sections: [], totals: new Map(), total: 0n });
  });
});
