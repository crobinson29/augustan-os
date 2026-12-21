/**
 * Turning account totals into financial reports: Profit & Loss, Balance Sheet and a
 * cash flow summary. Pure functions (no database), tested in tests/reports.test.ts.
 *
 * Accounts are matched by code, so several companies that share the numbering scheme
 * can be combined into one report.
 */
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import { accountGroupLabels } from "./accounts";
import { signedAmount } from "./journal";

/** The sum of debits and credits on one account for one column (e.g. one shop). */
export type AccountTotal = {
  code: string;
  name: string;
  type: AccountType;
  group: AccountGroup;
  /** Which column this belongs to (a shop, a company), or null for "not assigned". */
  column: string | null;
  debit: bigint;
  credit: bigint;
};

export type ReportLine = {
  code: string;
  name: string;
  /** Amount per column id, in the account's natural direction (income and costs positive). */
  amounts: Map<string | null, bigint>;
  total: bigint;
};

export type ReportSection = {
  key: string;
  title: string;
  lines: ReportLine[];
  totals: Map<string | null, bigint>;
  total: bigint;
};

export type Subtotal = {
  key: string;
  title: string;
  amounts: Map<string | null, bigint>;
  total: bigint;
};

const addTo = (map: Map<string | null, bigint>, key: string | null, value: bigint) =>
  map.set(key, (map.get(key) ?? 0n) + value);

/** Groups totals into one line per account code, for the given account groups. */
function section(key: string, title: string, totals: readonly AccountTotal[], groups: AccountGroup[]): ReportSection {
  const lines = new Map<string, ReportLine>();
  const sectionTotals = new Map<string | null, bigint>();
  let total = 0n;
  for (const t of totals) {
    if (!groups.includes(t.group)) continue;
    const amount = signedAmount(t.type, t);
    let line = lines.get(t.code);
    if (!line) {
      line = { code: t.code, name: t.name, amounts: new Map(), total: 0n };
      lines.set(t.code, line);
    }
    addTo(line.amounts, t.column, amount);
    line.total += amount;
    addTo(sectionTotals, t.column, amount);
    total += amount;
  }
  const sorted = [...lines.values()]
    .filter((l) => l.total !== 0n || [...l.amounts.values()].some((v) => v !== 0n))
    .sort((a, b) => a.code.localeCompare(b.code));
  return { key, title, lines: sorted, totals: sectionTotals, total };
}

/** a - b - c… per column. */
function combine(key: string, title: string, parts: { s: { totals: Map<string | null, bigint>; total: bigint } | Subtotal; sign: 1n | -1n }[]): Subtotal {
  const amounts = new Map<string | null, bigint>();
  let total = 0n;
  for (const { s, sign } of parts) {
    const map = "totals" in s ? s.totals : s.amounts;
    for (const [column, value] of map) addTo(amounts, column, sign * value);
    total += sign * s.total;
  }
  return { key, title, amounts, total };
}

export type ProfitAndLoss = {
  revenue: ReportSection;
  contraRevenue: ReportSection;
  netSales: Subtotal;
  costOfSales: ReportSection;
  grossProfit: Subtotal;
  operatingExpenses: ReportSection;
  operatingProfit: Subtotal;
  otherIncome: ReportSection;
  otherExpenses: ReportSection;
  netProfit: Subtotal;
};

/**
 * Profit & Loss: net sales − cost of sales = gross profit; − operating expenses =
 * operating profit; + other income − other expenses = net profit.
 * Pass only income and expense totals for the period.
 */
export function profitAndLoss(totals: readonly AccountTotal[]): ProfitAndLoss {
  const revenue = section("revenue", accountGroupLabels.REVENUE, totals, ["REVENUE"]);
  const contraRevenue = section("contra", accountGroupLabels.CONTRA_REVENUE, totals, ["CONTRA_REVENUE"]);
  // Contra revenue (discounts, refunds) is income that goes up with debits: signedAmount
  // already shows it as negative, so it is added, not subtracted.
  const netSales = combine("netSales", "Net sales", [
    { s: revenue, sign: 1n },
    { s: contraRevenue, sign: 1n },
  ]);
  const costOfSales = section("cogs", accountGroupLabels.COST_OF_SALES, totals, ["COST_OF_SALES"]);
  const grossProfit = combine("grossProfit", "Gross profit", [
    { s: netSales, sign: 1n },
    { s: costOfSales, sign: -1n },
  ]);
  const operatingExpenses = section("opex", accountGroupLabels.OPERATING_EXPENSE, totals, ["OPERATING_EXPENSE"]);
  const operatingProfit = combine("operatingProfit", "Operating profit", [
    { s: grossProfit, sign: 1n },
    { s: operatingExpenses, sign: -1n },
  ]);
  const otherIncome = section("otherIncome", accountGroupLabels.OTHER_INCOME, totals, ["OTHER_INCOME"]);
  const otherExpenses = section("otherExpense", accountGroupLabels.OTHER_EXPENSE, totals, ["OTHER_EXPENSE"]);
  const netProfit = combine("netProfit", "Net profit", [
    { s: operatingProfit, sign: 1n },
    { s: otherIncome, sign: 1n },
    { s: otherExpenses, sign: -1n },
  ]);
  return {
    revenue,
    contraRevenue,
    netSales,
    costOfSales,
    grossProfit,
    operatingExpenses,
    operatingProfit,
    otherIncome,
    otherExpenses,
    netProfit,
  };
}

export type BalanceSheet = {
  currentAssets: ReportSection;
  fixedAssets: ReportSection;
  otherAssets: ReportSection;
  totalAssets: Subtotal;
  currentLiabilities: ReportSection;
  longTermLiabilities: ReportSection;
  totalLiabilities: Subtotal;
  equity: ReportSection;
  /** Profit not yet moved to retained earnings by a year-end close. */
  unclosedProfit: bigint;
  /** The same, per column (one entry, under null, without columns). */
  unclosedProfitBy: Map<string | null, bigint>;
  /**
   * By shop only: what makes each column balance. An entry split between shops (a sale at a
   * shop, banked in an account that belongs to no shop) leaves each column out by its share;
   * these add up to zero across the columns. Empty without columns.
   */
  sharedBy: Map<string | null, bigint>;
  totalEquity: Subtotal;
  totalLiabilitiesAndEquity: Subtotal;
  /** Assets − liabilities − equity. Always zero when the books are right. */
  difference: bigint;
};

/**
 * Balance sheet on a date: what the business owns (assets), owes (liabilities) and the
 * owners' share (equity). Pass totals for ALL accounts from the beginning up to the date,
 * in one column; income and expenses become "profit not yet closed" inside equity.
 * With `byColumn` (totals from columns "location"), every amount is also kept per shop.
 */
export function balanceSheet(totals: readonly AccountTotal[], options: { byColumn?: boolean } = {}): BalanceSheet {
  const single = options.byColumn ? [...totals] : totals.map((t) => ({ ...t, column: null }));
  const currentAssets = section("currentAssets", accountGroupLabels.CURRENT_ASSET, single, ["CURRENT_ASSET"]);
  const fixedAssets = section("fixedAssets", accountGroupLabels.FIXED_ASSET, single, ["FIXED_ASSET"]);
  const otherAssets = section("otherAssets", accountGroupLabels.OTHER_ASSET, single, ["OTHER_ASSET"]);
  const totalAssets = combine("totalAssets", "Total assets", [
    { s: currentAssets, sign: 1n },
    { s: fixedAssets, sign: 1n },
    { s: otherAssets, sign: 1n },
  ]);
  const currentLiabilities = section("currentLiabilities", accountGroupLabels.CURRENT_LIABILITY, single, ["CURRENT_LIABILITY"]);
  const longTermLiabilities = section("longTermLiabilities", accountGroupLabels.LONG_TERM_LIABILITY, single, ["LONG_TERM_LIABILITY"]);
  const totalLiabilities = combine("totalLiabilities", "Total liabilities", [
    { s: currentLiabilities, sign: 1n },
    { s: longTermLiabilities, sign: 1n },
  ]);
  const equity = section("equity", accountGroupLabels.EQUITY, single, ["EQUITY"]);
  const profit = profitAndLoss(single).netProfit;
  const unclosedProfit = profit.total;
  const columns = new Set<string | null>([...totalAssets.amounts.keys(), ...totalLiabilities.amounts.keys(), ...equity.totals.keys(), ...profit.amounts.keys()]);
  const at = (m: Map<string | null, bigint>, c: string | null) => m.get(c) ?? 0n;
  const sharedBy = new Map<string | null, bigint>();
  if (options.byColumn) {
    for (const c of columns) {
      const gap = at(totalAssets.amounts, c) - at(totalLiabilities.amounts, c) - at(equity.totals, c) - at(profit.amounts, c);
      if (gap !== 0n) sharedBy.set(c, gap);
    }
  }
  const totalEquityValue = equity.total + unclosedProfit;
  const equityBy = new Map<string | null, bigint>();
  for (const c of columns) equityBy.set(c, at(equity.totals, c) + at(profit.amounts, c) + at(sharedBy, c));
  const totalEquity: Subtotal = {
    key: "totalEquity",
    title: "Total equity",
    amounts: options.byColumn ? equityBy : new Map([[null, totalEquityValue]]),
    total: totalEquityValue,
  };
  const both = totalLiabilities.total + totalEquityValue;
  const bothBy = new Map<string | null, bigint>();
  for (const c of columns) bothBy.set(c, at(totalLiabilities.amounts, c) + at(equityBy, c));
  return {
    currentAssets,
    fixedAssets,
    otherAssets,
    totalAssets,
    currentLiabilities,
    longTermLiabilities,
    totalLiabilities,
    equity,
    unclosedProfit,
    unclosedProfitBy: options.byColumn ? profit.amounts : new Map([[null, unclosedProfit]]),
    sharedBy,
    totalEquity,
    totalLiabilitiesAndEquity: {
      key: "totalLE",
      title: "Total liabilities & equity",
      amounts: options.byColumn ? bothBy : new Map([[null, both]]),
      total: both,
    },
    difference: totalAssets.total - both,
  };
}

// ─── Cash flow ──────────────────────────────────────────────────────────────

/** Cash accounts: assets numbered 1000–1099 (registers, safe, bank accounts). */
export function isCashAccount(code: string, type: AccountType): boolean {
  return type === "ASSET" && /^10\d\d$/.test(code);
}

export type CashLine = {
  code: string;
  name: string;
  type: AccountType;
  debit: bigint;
  credit: bigint;
  /** The line's shop (null = the whole company), for cash flow by shop. */
  locationId?: string | null;
};

export type CashFlowRow = {
  key: string;
  title: string;
  amount: bigint;
  /** Per shop: each line counts for the shop it is tagged with (null = no shop). */
  amounts: Map<string | null, bigint>;
};

const cashHeadings: Record<string, string> = {
  sales: "Sales received",
  otherIncome: "Other income received",
  costOfSales: "Paid for food & supplies",
  operating: "Paid for running costs (wages, rent, fees…)",
  otherExpense: "Other costs paid",
  owedNow: "Owed, collected or prepaid (short-term)",
  assets: "Equipment & other long-term assets",
  loans: "Loans",
  owners: "Owners' money in and out",
};

function cashHeading(line: CashLine & { group: AccountGroup }): string {
  switch (line.group) {
    case "REVENUE":
    case "CONTRA_REVENUE":
      return "sales";
    case "OTHER_INCOME":
      return "otherIncome";
    case "COST_OF_SALES":
      return "costOfSales";
    case "OPERATING_EXPENSE":
      return "operating";
    case "OTHER_EXPENSE":
      return "otherExpense";
    case "CURRENT_ASSET":
    case "CURRENT_LIABILITY":
      return "owedNow";
    case "FIXED_ASSET":
    case "OTHER_ASSET":
      return "assets";
    case "LONG_TERM_LIABILITY":
      return "loans";
    case "EQUITY":
      return "owners";
  }
}

/**
 * Where cash came from and went. For every entry that moves cash, each of its other
 * lines is filed under its kind with its own effect (a credit brought cash in, a debit
 * used it). Because every entry balances, these always add up to the cash change.
 * Moves between two cash accounts (register → bank) change nothing and don't appear.
 */
export function cashFlow(entries: readonly (readonly (CashLine & { group: AccountGroup })[])[]): CashFlowRow[] {
  const sums = new Map<string, bigint>();
  const byShop = new Map<string, Map<string | null, bigint>>();
  for (const lines of entries) {
    const cashChange = lines
      .filter((l) => isCashAccount(l.code, l.type))
      .reduce((t, l) => t + l.debit - l.credit, 0n);
    if (cashChange === 0n) continue;
    for (const l of lines) {
      if (isCashAccount(l.code, l.type)) continue;
      const key = cashHeading(l);
      sums.set(key, (sums.get(key) ?? 0n) + l.credit - l.debit);
      const shops = byShop.get(key) ?? new Map<string | null, bigint>();
      addTo(shops, l.locationId ?? null, l.credit - l.debit);
      byShop.set(key, shops);
    }
  }
  return Object.entries(cashHeadings)
    .map(([key, title]) => ({ key, title, amount: sums.get(key) ?? 0n, amounts: byShop.get(key) ?? new Map() }))
    .filter((r) => r.amount !== 0n || [...r.amounts.values()].some((v) => v !== 0n));
}

// ─── Periods ────────────────────────────────────────────────────────────────

export type Period = { from: string; to: string; label: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));

/** Quick choices for the date range, relative to today. */
export function quickPeriods(today: Date): (Period & { key: string })[] {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const monthName = (mm: number) => utc(y, mm, 1).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  return [
    { key: "this-month", from: iso(utc(y, m, 1)), to: iso(today), label: `${monthName(m)} so far` },
    { key: "last-month", from: iso(utc(y, m - 1, 1)), to: iso(utc(y, m, 0)), label: monthName(m - 1) },
    { key: "last-3", from: iso(utc(y, m - 2, 1)), to: iso(today), label: "Last 3 months" },
    { key: "this-year", from: iso(utc(y, 0, 1)), to: iso(today), label: `${y} so far` },
  ];
}

/** Profit as a share of net sales, e.g. 12.3 (percent), or null when there are no sales. */
export function margin(profit: bigint, netSales: bigint): number | null {
  if (netSales <= 0n) return null;
  return Number((profit * 1000n) / netSales) / 10;
}
