import "server-only";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { balanceDue } from "@/modules/operations/invoices";
import { budgetAccounts, budgetAmountsFor, saveBudget, type Months } from "./budget-data";
import { budgetForPeriod, daysInMonth, roundToDollar } from "./budgets";
import { shiftMonth } from "./calculators";
import { cashForecast, cashMonths, forecastAccounts, type Assumptions } from "./forecast";
import { loanPrincipalDue } from "./loan-data";
import { monthlyAccountTotals, type ReportScope } from "./report-data";
import { isCashAccount, profitAndLoss } from "./reports";

const lastDayOf = (month: string) => `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
const dayText = (d: Date) => d.toISOString().slice(0, 10);

/** The last day of the month before `today`'s: the newest finished month. */
export function lastFinishedDay(today: string): string {
  return lastDayOf(shiftMonth(today.slice(0, 7), -1));
}

/**
 * The forecast for one company (or one of its shops) for the given months, from the 24
 * finished months before `today`, with the budget's net sales and profit per month when
 * there is one.
 */
export async function loadForecast(scope: ReportScope, shopId: string | null, today: string, targets: readonly string[], changes: Assumptions) {
  const history = await monthlyAccountTotals(scope, lastFinishedDay(today), 24, shopId ? "location" : "none");
  const own = shopId ? history.map((h) => ({ month: h.month, totals: h.totals.filter((t) => t.column === shopId) })) : history;
  const rows = forecastAccounts(own, targets, changes);
  const amounts = await budgetAmountsFor({ entityIds: scope.entityIds, from: `${targets[0]}-01`, to: lastDayOf(targets.at(-1)!), shop: shopId ?? undefined });
  const budget = new Map<string, { netSales: bigint; netProfit: bigint }>();
  if (amounts.length) {
    for (const month of targets) {
      if (!amounts.some((a) => a.month === month)) continue;
      const pl = profitAndLoss(budgetForPeriod(amounts, `${month}-01`, lastDayOf(month)));
      budget.set(month, { netSales: pl.netSales.total, netProfit: pl.netProfit.total });
    }
  }
  const monthsOfHistory = own.filter((h) => h.totals.length > 0).length;
  return { rows, budget, monthsOfHistory };
}

const addDayText = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Cash today (bank and cash accounts), open bills and open invoices of one company. */
export async function cashPosition(entityId: string, today: string) {
  const [lines, bills, invoices] = await Promise.all([
    db.$queryRaw<{ code: string; type: string; balance: bigint }[]>`
      SELECT a.code, a.type::text AS type, COALESCE(SUM(l.debit - l.credit), 0)::bigint AS balance
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l.entry_id
      JOIN ledger_accounts a ON a.id = l.account_id
      WHERE e.entity_id = ${entityId}::uuid AND e.date <= ${new Date(`${today}T00:00:00Z`)}
      GROUP BY a.code, a.type`,
    db.invoice.findMany({ where: { entityId, kind: "BILL", status: "OPEN" }, select: { dueDate: true, total: true, amountPaid: true, status: true } }),
    db.invoice.findMany({ where: { entityId, kind: "INVOICE", status: "OPEN" }, select: { dueDate: true, total: true, amountPaid: true, status: true } }),
  ]);
  const cash = lines.filter((l) => isCashAccount(l.code, l.type as "ASSET")).reduce((s, l) => s + l.balance, 0n);
  const due = (rows: typeof bills) => rows.map((r) => ({ due: dayText(r.dueDate), amount: balanceDue(r) })).filter((r) => r.amount > 0n);
  return { cash, bills: due(bills), invoices: due(invoices) };
}

/** The 13-week cash forecast of one company from today. */
export async function loadCashForecast(scope: ReportScope, today: string, changes: Assumptions) {
  const entityId = scope.entityIds[0];
  const months = Array.from({ length: 5 }, (_, i) => shiftMonth(today.slice(0, 7), i));
  const [{ rows }, position] = await Promise.all([loadForecast(scope, null, today, months, changes), cashPosition(entityId, today)]);
  // Scheduled loan principal from tomorrow on (a past-due one is probably paid already: cash today shows it).
  const loans = await loanPrincipalDue(entityId, addDayText(today, 1), addDayText(today, 13 * 7));
  const weeks = cashForecast({ today, openingCash: position.cash, months: cashMonths(rows, months), bills: position.bills, invoices: position.invoices, loans });
  return { weeks, position, loans };
}

/**
 * Saves a year's forecast as that year's budget for the company or one shop: every income
 * and expense account's 12 months are replaced (accounts the forecast doesn't cover become
 * zero), in whole dollars like typed budgets. Audited by saveBudget.
 */
export async function saveForecastAsBudget(
  ctx: MemberContext,
  scope: ReportScope,
  shop: { id: string; name: string } | null,
  year: number,
  today: string,
  changes: Assumptions,
): Promise<{ error: string } | { changed: number }> {
  const entityId = scope.entityIds[0];
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const { rows } = await loadForecast(scope, shop?.id ?? null, today, months, changes);
  if (rows.length === 0) return { error: "There are no finished months in the books to forecast from." };
  // A budget is kept either by shop or for the whole company: both at once would count twice.
  const otherKind = await db.budgetLine.count({
    where: { budget: { entityId, year }, locationId: shop ? null : { not: null }, amount: { not: 0n } },
  });
  if (otherKind > 0) {
    return {
      error: shop
        ? `The ${year} budget is kept for the whole company, not by shop. Save the whole-company forecast instead, or clear that budget first.`
        : `The ${year} budget is kept shop by shop. Choose a shop and save its forecast, one shop at a time.`,
    };
  }
  const accounts = (await budgetAccounts(entityId)).filter((a) => a.type === "INCOME" || a.type === "EXPENSE");
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const amounts = new Map<string, Months>();
  for (const a of accounts) {
    const r = byCode.get(a.code);
    // Whole dollars, as on the budget screen.
    amounts.set(a.id, months.map((_, i) => (r ? roundToDollar(r.months[i]) : 0n)));
  }
  const result = await db.$transaction((tx) =>
    saveBudget(tx, {
      organizationId: ctx.organization.id,
      entityId,
      year,
      locationId: shop?.id ?? null,
      shopName: shop?.name ?? "Whole company",
      actorId: ctx.user.id,
      accounts,
      amounts,
    }),
  );
  return { changed: result.changed };
}
