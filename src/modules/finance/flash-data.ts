import "server-only";
import { db } from "@/lib/db";
import { budgetForPeriod } from "./budgets";
import { budgetAmountsFor } from "./budget-data";
import { earliestNeeded, flashPeriods, flashReport, flashTrend, type Daily, type DayFigures } from "./flash";
import { profitAndLoss } from "./reports";

/**
 * The Daily flash's figures from the books: per shop per day, net sales (sales less
 * discounts, as on the P&L), discounts, tips collected (credits to 2310) and cash
 * over/short (6950, positive = short). Only entries with a sales line count, so payroll
 * paying out tips doesn't look like a day of sales. Year-end closes are left out.
 */
export async function dailyFigures(entityId: string, from: string, to: string): Promise<Daily> {
  const rows = await db.$queryRaw<
    { location_id: string | null; date: Date; net_sales: bigint; discounts: bigint; tips: bigint; over_short: bigint }[]
  >`
    SELECT jl.location_id, je.date,
      COALESCE(SUM(CASE WHEN la."group" IN ('REVENUE', 'CONTRA_REVENUE') THEN jl.credit - jl.debit ELSE 0 END), 0)::bigint AS net_sales,
      COALESCE(SUM(CASE WHEN la."group" = 'CONTRA_REVENUE' THEN jl.debit - jl.credit ELSE 0 END), 0)::bigint AS discounts,
      COALESCE(SUM(CASE WHEN la.code = '2310' THEN jl.credit ELSE 0 END), 0)::bigint AS tips,
      COALESCE(SUM(CASE WHEN la.code = '6950' THEN jl.debit - jl.credit ELSE 0 END), 0)::bigint AS over_short
    FROM journal_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    JOIN ledger_accounts la ON la.id = jl.account_id
    WHERE je.entity_id = ${entityId}::uuid
      AND je.kind <> 'YEAR_END_CLOSE'
      AND je.date >= ${new Date(`${from}T00:00:00Z`)} AND je.date <= ${new Date(`${to}T00:00:00Z`)}
      AND EXISTS (
        SELECT 1 FROM journal_lines s JOIN ledger_accounts sa ON sa.id = s.account_id
        WHERE s.entry_id = je.id AND sa."group" IN ('REVENUE', 'CONTRA_REVENUE')
      )
    GROUP BY jl.location_id, je.date`;
  const daily: Daily = new Map();
  for (const r of rows) {
    const key = r.location_id ?? "none";
    const days = daily.get(key) ?? new Map<string, DayFigures>();
    const date = r.date.toISOString().slice(0, 10);
    const t = days.get(date) ?? { netSales: 0n, discounts: 0n, tips: 0n, overShort: 0n };
    days.set(date, {
      netSales: t.netSales + r.net_sales,
      discounts: t.discounts + r.discounts,
      tips: t.tips + r.tips,
      overShort: t.overShort + r.over_short,
    });
    daily.set(key, days);
  }
  return daily;
}

/**
 * The newest day on or before `onOrBefore` when at least half the shops (at least one) had
 * sales in the books, or null: a lone invoice on a quiet day isn't a sales day to show first.
 */
export async function latestSalesDay(entityId: string, onOrBefore: string): Promise<string | null> {
  const shops = await db.location.count({ where: { entityId, archivedAt: null } });
  const needed = Math.max(1, Math.ceil(shops / 2));
  const rows = await db.$queryRaw<{ date: Date }[]>`
    SELECT je.date
    FROM journal_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    JOIN ledger_accounts la ON la.id = jl.account_id
    WHERE je.entity_id = ${entityId}::uuid AND je.kind <> 'YEAR_END_CLOSE'
      AND la."group" IN ('REVENUE', 'CONTRA_REVENUE')
      AND je.date <= ${new Date(`${onOrBefore}T00:00:00Z`)}
    GROUP BY je.date
    HAVING COUNT(DISTINCT jl.location_id) >= ${needed}
    ORDER BY je.date DESC
    LIMIT 1`;
  return rows[0] ? rows[0].date.toISOString().slice(0, 10) : null;
}

/** Everything the Daily flash shows for one company and day. */
export async function loadFlash(organizationId: string, entityId: string, day: string) {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true } });
  if (!entity) return null;
  const periods = flashPeriods(day);
  const month = day.slice(0, 7);
  const [shops, daily, stats, budget] = await Promise.all([
    db.location.findMany({
      where: { entityId, archivedAt: null },
      orderBy: [{ code: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
    dailyFigures(entityId, earliestNeeded(periods), day),
    db.salesDayStat.findMany({
      where: { location: { entityId }, date: new Date(`${day}T00:00:00Z`) },
      select: { locationId: true, orders: true },
    }),
    budgetAmountsFor({ entityIds: [entityId], from: `${month}-01`, to: day }),
  ]);
  const orders = new Map(stats.map((s) => [s.locationId, new Map([[day, s.orders]])]));
  // The month's whole net sales budget per shop (null key = lines for the whole company).
  const monthBudget = new Map<string | null, bigint>();
  const keys = [...new Set(budget.map((b) => b.locationId))];
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  for (const key of keys) {
    const amounts = budget.filter((b) => b.locationId === key && (b.group === "REVENUE" || b.group === "CONTRA_REVENUE"));
    if (amounts.length === 0) continue;
    monthBudget.set(key, profitAndLoss(budgetForPeriod(amounts, `${month}-01`, lastDay)).netSales.total);
  }
  const report = flashReport({ day, shops, daily, orders, monthBudget });
  return { ...report, trend: flashTrend(daily, day) };
}
