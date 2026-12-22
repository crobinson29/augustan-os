import "server-only";
import { db } from "@/lib/db";
import { scheduledLaborRange } from "@/modules/scheduling/schedule-data";
import { budgetForPeriod } from "./budgets";
import { budgetAmountsFor } from "./budget-data";
import { dayNotes, dayRows, daySales, forecastDays, trendBp, TREND_DAYS } from "./daily-forecast";
import { addDays } from "./flash";
import { dailyFigures } from "./flash-data";
import { profitAndLoss } from "./reports";

/**
 * The next 14 days for one company (or one shop): expected net sales per shop per day and the
 * schedule's hours and wages against them. Wages only when `showWages` (admins and owners).
 */
export async function loadDailyForecast(organizationId: string, entityId: string, shopId: string | null, today: string, showWages: boolean) {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true, targetLaborBp: true } });
  if (!entity) return null;
  const shops = await db.location.findMany({
    where: { entityId, archivedAt: null, ...(shopId ? { id: shopId } : {}) },
    orderBy: [{ code: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  });
  const days = forecastDays(today);
  const [daily, budget, labor] = await Promise.all([
    dailyFigures(entityId, addDays(today, -(364 + TREND_DAYS)), addDays(today, -1)),
    budgetAmountsFor({ entityIds: [entityId], from: days[0], to: days.at(-1)!, shop: shopId }),
    scheduledLaborRange(entityId, days[0], days.at(-1)!),
  ]);
  const perShop = new Map(
    shops.map((s) => {
      const byDate = new Map([...(daily.get(s.id) ?? new Map()).entries()].map(([d, f]) => [d, f.netSales as bigint]));
      const own = budget.filter((b) => b.locationId === s.id && (b.group === "REVENUE" || b.group === "CONTRA_REVENUE"));
      const budgetForDay = (d: string) => (own.length ? profitAndLoss(budgetForPeriod(own, d, d)).netSales.total : null);
      return [s.id, { byDate, trend: trendBp(byDate, today), budgetForDay }] as const;
    }),
  );
  const rows = dayRows(days, shops.map((s) => s.id), (date, shop) => {
    const p = perShop.get(shop)!;
    const l = labor.get(`${date}|${shop}`) ?? { minutes: 0, wages: 0n };
    return { sales: daySales(date, today, p.byDate, p.trend, p.budgetForDay), minutes: l.minutes, wages: showWages ? l.wages : 0n };
  });
  return {
    shops: shops.map((s) => ({ ...s, trendBp: perShop.get(s.id)!.trend })),
    rows,
    notes: dayNotes(rows, entity.targetLaborBp, showWages),
    targetBp: entity.targetLaborBp,
  };
}
