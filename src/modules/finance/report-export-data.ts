// The report tabs as plain tables for downloading (see ./report-export.ts). Each uses the
// same report functions as its page, so a download shows exactly the page's figures.
import "server-only";
import { budgetAmountsFor } from "./budget-data";
import { budgetForPeriod, budgetVsActual, type BudgetSection, type Variance } from "./budgets";
import { formatBps } from "./calculators";
import { accountTotals, cashEntries, type ReportScope } from "./report-data";
import { balanceSheet, cashFlow, isCashAccount, margin, profitAndLoss, type ReportSection, type Subtotal } from "./reports";
import type { ExportRow, ExportTable } from "./report-export";

export type ExportReport = "pl" | "bs" | "cf" | "budget";
export const exportReports: Record<ExportReport, string> = {
  pl: "Profit and loss",
  bs: "Balance sheet",
  cf: "Cash flow",
  budget: "Budget vs actual",
};

/** Profit & loss with a column per shop (or per company when combined), like the page. */
export async function profitAndLossTable(scope: ReportScope, from: string, to: string): Promise<ExportTable> {
  const byCompany = scope.key === "all";
  const totals = await accountTotals({ scope, from, to, columns: byCompany ? "entity" : "location", incomeAndExpenseOnly: true });
  const pl = profitAndLoss(totals);
  const columns: { id: string | null; label: string }[] = byCompany
    ? scope.entities.map((e) => ({ id: e.id, label: e.name }))
    : (scope.locations ?? []).map((l) => ({ id: l.id, label: l.name }));
  if (!byCompany && totals.some((t) => t.column === null)) columns.push({ id: null, label: "No shop" });
  const many = columns.length > 1 || (columns.length === 1 && columns[0].id !== null);
  const shown = many ? columns : [];
  const rows: ExportRow[] = [];
  const section = (s: ReportSection) => {
    if (s.lines.length === 0) return;
    rows.push({ label: s.title, cells: [], style: "heading" });
    for (const l of s.lines) rows.push({ label: `${l.code} ${l.name}`, cells: [...shown.map((c) => l.amounts.get(c.id) ?? 0n), l.total] });
    rows.push({ label: `Total ${s.title.toLowerCase()}`, cells: [...shown.map((c) => s.totals.get(c.id) ?? 0n), s.total], style: "total" });
  };
  const subtotal = (s: Subtotal) => rows.push({ label: s.title, cells: [...shown.map((c) => s.amounts.get(c.id) ?? 0n), s.total], style: "strong" });
  section(pl.revenue);
  section(pl.contraRevenue);
  subtotal(pl.netSales);
  section(pl.costOfSales);
  subtotal(pl.grossProfit);
  section(pl.operatingExpenses);
  subtotal(pl.operatingProfit);
  section(pl.otherIncome);
  section(pl.otherExpenses);
  subtotal(pl.netProfit);
  const pct = (p: number | null) => (p === null ? "–" : `${p.toFixed(1)}%`);
  rows.push({
    label: "Profit margin (net profit ÷ net sales)",
    cells: [...shown.map((c) => pct(margin(pl.netProfit.amounts.get(c.id) ?? 0n, pl.netSales.amounts.get(c.id) ?? 0n))), pct(margin(pl.netProfit.total, pl.netSales.total))],
  });
  return {
    title: "Profit and loss",
    subtitle: `${scope.label} · ${from} to ${to}`,
    currency: scope.currency,
    columns: [...shown.map((c) => c.label), "Total"],
    rows,
    notes: shown.some((c) => c.id === null) ? ["“No shop” holds costs recorded for the whole company; they are in the total but not shared out between shops."] : undefined,
  };
}

/** The balance sheet on a date, in one column like the page's standard view. */
export async function balanceSheetTable(scope: ReportScope, to: string): Promise<ExportTable> {
  const bs = balanceSheet(await accountTotals({ scope, from: null, to, columns: "none" }));
  const rows: ExportRow[] = [];
  const section = (s: ReportSection) => {
    if (s.lines.length === 0) return;
    rows.push({ label: s.title, cells: [], style: "heading" });
    for (const l of s.lines) rows.push({ label: `${l.code} ${l.name}`, cells: [l.total] });
  };
  const total = (s: Subtotal) => rows.push({ label: s.title, cells: [s.total], style: "strong" });
  section(bs.currentAssets);
  section(bs.fixedAssets);
  section(bs.otherAssets);
  total(bs.totalAssets);
  section(bs.currentLiabilities);
  section(bs.longTermLiabilities);
  total(bs.totalLiabilities);
  section(bs.equity);
  rows.push({ label: "Profit not yet closed", cells: [bs.unclosedProfit] });
  total(bs.totalEquity);
  total(bs.totalLiabilitiesAndEquity);
  return {
    title: "Balance sheet",
    subtitle: `${scope.label} · on ${to}`,
    currency: scope.currency,
    columns: ["Amount"],
    rows,
    notes: [bs.difference === 0n ? "Balanced: what the business owns equals what it owes plus the owners' share." : "These don't balance; please report it."],
  };
}

/** Where cash came from and went, with cash at the start and end, like the page. */
export async function cashFlowTable(scope: ReportScope, from: string, to: string): Promise<ExportTable> {
  const dayBefore = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const [flows, opening, closing] = await Promise.all([
    cashEntries(scope, from, to).then(cashFlow),
    accountTotals({ scope, from: null, to: dayBefore, columns: "none" }),
    accountTotals({ scope, from: null, to, columns: "none" }),
  ]);
  const cash = (totals: typeof opening) => totals.filter((t) => isCashAccount(t.code, t.type)).reduce((s, t) => s + t.debit - t.credit, 0n);
  const change = flows.reduce((t, r) => t + r.amount, 0n);
  return {
    title: "Cash flow",
    subtitle: `${scope.label} · ${from} to ${to}`,
    currency: scope.currency,
    columns: ["Amount"],
    rows: [
      { label: `Cash at the start (${from})`, cells: [cash(opening)], style: "strong" },
      ...flows.map((r) => ({ label: r.title, cells: [r.amount] })),
      { label: "Change in cash", cells: [change], style: "total" as const },
      { label: `Cash at the end (${to})`, cells: [cash(closing)], style: "strong" as const },
    ],
  };
}

/** Budget vs actual for the period and shop filter ("" all, "none" whole company, or a shop id). */
export async function budgetTable(scope: ReportScope, from: string, to: string, shopValue: string): Promise<ExportTable> {
  const shops = scope.locations ?? [];
  const value = shopValue === "none" || shops.some((s) => s.id === shopValue) ? shopValue : "";
  const shop: string | null | undefined = value === "" ? undefined : value === "none" ? null : value;
  const shopLabel = value === "" ? "All shops" : value === "none" ? "Whole company (no shop)" : shops.find((s) => s.id === value)!.name;
  const [amounts, actual] = await Promise.all([
    budgetAmountsFor({ entityIds: scope.entityIds, from, to, shop }),
    accountTotals({ scope, from, to, columns: "none", incomeAndExpenseOnly: true, locationId: shop }),
  ]);
  const report = budgetVsActual(budgetForPeriod(amounts, from, to), actual);
  const cells = (v: Variance) => [v.budget, v.actual, v.difference, v.differenceBps === null ? "–" : `${v.differenceBps > 0 ? "+" : ""}${formatBps(v.differenceBps)}`];
  const rows: ExportRow[] = [];
  const section = (s: BudgetSection) => {
    if (s.rows.length === 0) return;
    rows.push({ label: s.title, cells: [], style: "heading" });
    for (const r of s.rows) rows.push({ label: `${r.code} ${r.name}`, cells: cells(r) });
    rows.push({ label: `Total ${s.title.toLowerCase()}`, cells: cells(s.total), style: "total" });
  };
  const subtotal = (title: string, v: Variance) => rows.push({ label: title, cells: cells(v), style: "strong" });
  section(report.revenue);
  section(report.contraRevenue);
  subtotal("Net sales", report.netSales);
  section(report.costOfSales);
  subtotal("Gross profit", report.grossProfit);
  section(report.operatingExpenses);
  subtotal("Operating profit", report.operatingProfit);
  section(report.otherIncome);
  section(report.otherExpenses);
  subtotal("Net profit", report.netProfit);
  return {
    title: "Budget vs actual",
    subtitle: `${scope.label} · ${shopLabel} · ${from} to ${to}`,
    currency: scope.currency,
    columns: ["Budget", "Actual", "Difference", "%"],
    rows,
  };
}

