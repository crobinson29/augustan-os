/**
 * The Expenses report (Reports → Expenses): every expense account with what was spent in
 * a period, per column (shop or company), grouped as cost of goods sold, operating
 * expenses and other expenses. Pure (no database), so it can be tested.
 */
import type { AccountGroup } from "@/generated/prisma/enums";
import type { AccountTotal } from "./reports";

export type ExpenseAccount = {
  id: string;
  code: string;
  name: string;
  group: AccountGroup;
  archived: boolean;
  isSystem: boolean;
};

export type ExpenseRow = {
  code: string;
  name: string;
  /** The account, when the report covers one company (for its Edit and Archive links). */
  account: ExpenseAccount | null;
  /** Spent per column (debits − credits); a missing column is nothing spent. */
  amounts: Map<string | null, bigint>;
  total: bigint;
};

export type ExpenseSection = {
  group: AccountGroup;
  rows: ExpenseRow[];
  totals: Map<string | null, bigint>;
  total: bigint;
};

export type ExpenseReport = { sections: ExpenseSection[]; totals: Map<string | null, bigint>; total: bigint };

const expenseGroups: AccountGroup[] = ["COST_OF_SALES", "OPERATING_EXPENSE", "OTHER_EXPENSE"];

const add = (map: Map<string | null, bigint>, key: string | null, amount: bigint) => map.set(key, (map.get(key) ?? 0n) + amount);

/**
 * Builds the report from the expense accounts and the period's totals. Every open account
 * is listed, even with nothing spent, so the report doubles as the list of expense
 * accounts; archived ones only when `showArchived` is set or they have amounts in the
 * period. With several companies (`oneCompany` false) accounts with the same code are
 * one row and have no account links.
 */
export function expenseReport(
  accounts: readonly ExpenseAccount[],
  totals: readonly AccountTotal[],
  options: { showArchived: boolean; oneCompany: boolean },
): ExpenseReport {
  const rows = new Map<string, ExpenseRow & { group: AccountGroup; open: boolean }>();
  for (const a of accounts) {
    if (!expenseGroups.includes(a.group)) continue;
    const had = rows.get(a.code);
    if (had) had.open ||= !a.archived;
    else rows.set(a.code, { code: a.code, name: a.name, group: a.group, account: options.oneCompany ? a : null, amounts: new Map(), total: 0n, open: !a.archived });
  }
  for (const t of totals) {
    if (t.type !== "EXPENSE" || !expenseGroups.includes(t.group)) continue;
    const row = rows.get(t.code) ?? { code: t.code, name: t.name, group: t.group, account: null, amounts: new Map(), total: 0n, open: false };
    rows.set(t.code, row);
    const spent = t.debit - t.credit;
    add(row.amounts, t.column, spent);
    row.total += spent;
  }

  const report: ExpenseReport = { sections: [], totals: new Map(), total: 0n };
  for (const group of expenseGroups) {
    const section: ExpenseSection = { group, rows: [], totals: new Map(), total: 0n };
    const inGroup = [...rows.values()]
      .filter((r) => r.group === group && (r.open || options.showArchived || r.total !== 0n || [...r.amounts.values()].some((v) => v !== 0n)))
      .sort((a, b) => a.code.localeCompare(b.code));
    for (const r of inGroup) {
      const row: ExpenseRow = { code: r.code, name: r.name, account: r.account, amounts: r.amounts, total: r.total };
      section.rows.push(row);
      for (const [column, amount] of row.amounts) {
        add(section.totals, column, amount);
        add(report.totals, column, amount);
      }
      section.total += row.total;
    }
    report.total += section.total;
    if (section.rows.length > 0) report.sections.push(section);
  }
  return report;
}
