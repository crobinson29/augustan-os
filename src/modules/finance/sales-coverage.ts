import "server-only";
import { db } from "@/lib/db";
import { rangesOverlap, refDays } from "./toast-summary";

/**
 * Which shop-days already have their sales in the books, from any import: daily POS files
 * and the Toast link ("pos:<shop>:<date>"), the older Toast daily import ("toast:…"), and
 * Toast Sales Summaries for a month or part of one ("toast-month:…", "toast-sum:…").
 * Returns a check for one shop and date.
 */
export async function salesCoverage(entityId: string, shopDays: readonly { locationId: string; date: string }[]) {
  if (shopDays.length === 0) return () => false;
  const prefixes = [
    ...new Set(
      shopDays.flatMap(({ locationId, date }) => {
        const month = date.slice(0, 7);
        return [
          `pos:${locationId}:${month}-`,
          `toast:${locationId}:${month}-`,
          `toast-month:${locationId}:${month}`,
          `toast-sum:${locationId}:${month}-`,
        ];
      }),
    ),
  ];
  const entries = await db.journalEntry.findMany({
    where: { entityId, OR: prefixes.map((prefix) => ({ externalRef: { startsWith: prefix } })) },
    select: { externalRef: true },
  });
  const covered = entries.map((e) => refDays(e.externalRef!)).filter((r) => r !== null);
  return (locationId: string, date: string) =>
    covered.some((r) => r.shop === locationId && rangesOverlap(r, { from: date, to: date }));
}
