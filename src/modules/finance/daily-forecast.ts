/**
 * Forecast by day (pure, no database): expected net sales for each of the next days per shop, and
 * the labor already scheduled against them. Amounts are cents; percentages basis points.
 *
 * A day's sales: the same weekday a year earlier (364 days back) × the shop's recent trend (the last
 * 28 finished days against the same 28 days a year earlier, held to ±50%); with no sales that day last
 * year, the shop's budget for the day; with no budget either, the average of the same weekday over
 * the last 4 weeks. Data side in ./daily-forecast-data.ts.
 */
import { addDays } from "./flash";

export const TREND_DAYS = 28;
export const FORECAST_DAYS = 14;
const MAX_TREND_BP = 5000;

export type DayBasis = "last year" | "budget" | "recent weeks";
export type DaySales = { sales: bigint; basis: DayBasis } | null;

const sumDays = (byDate: ReadonlyMap<string, bigint>, from: string, days: number) => {
  let total = 0n;
  let seen = 0;
  for (let i = 0; i < days; i++) {
    const v = byDate.get(addDays(from, i));
    if (v !== undefined) {
      total += v;
      seen++;
    }
  }
  return { total, seen };
};

/** The recent trend in basis points (+800 = 8% up on a year earlier), or 0 when there isn't enough of both years. */
export function trendBp(byDate: ReadonlyMap<string, bigint>, today: string): number {
  const from = addDays(today, -TREND_DAYS);
  const recent = sumDays(byDate, from, TREND_DAYS);
  const before = sumDays(byDate, addDays(from, -364), TREND_DAYS);
  if (recent.seen < TREND_DAYS / 2 || before.seen < TREND_DAYS / 2 || before.total <= 0n || recent.total <= 0n) return 0;
  const bp = Number(((recent.total - before.total) * 10000n) / before.total);
  return Math.max(-MAX_TREND_BP, Math.min(MAX_TREND_BP, bp));
}

/** Rounds half up: n × (10000 + bp) / 10000. */
export const withTrend = (n: bigint, bp: number) => (n * BigInt(10000 + bp) + 5000n) / 10000n;

/** One shop's expected sales on `date` (see the file comment). */
export function daySales(date: string, today: string, byDate: ReadonlyMap<string, bigint>, trend: number, budgetForDay: (d: string) => bigint | null): DaySales {
  const ly = byDate.get(addDays(date, -364));
  if (ly !== undefined && ly > 0n) return { sales: withTrend(ly, trend), basis: "last year" };
  const b = budgetForDay(date);
  if (b !== null && b > 0n) return { sales: b, basis: "budget" };
  // Same weekday in the last 4 finished weeks.
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const recent: bigint[] = [];
  for (let i = 1; i <= TREND_DAYS; i++) {
    const d = addDays(today, -i);
    if (new Date(`${d}T00:00:00Z`).getUTCDay() !== weekday) continue;
    const v = byDate.get(d);
    if (v !== undefined && v > 0n) recent.push(v);
  }
  if (recent.length === 0) return null;
  const total = recent.reduce((s, v) => s + v, 0n);
  return { sales: (total + BigInt(recent.length) / 2n) / BigInt(recent.length), basis: "recent weeks" };
}

/** The days to forecast: today and the next ones. */
export function forecastDays(today: string, n = FORECAST_DAYS): string[] {
  return Array.from({ length: n }, (_, i) => addDays(today, i));
}

export type ShopDay = { sales: DaySales; minutes: number; wages: bigint };
export type DayRow = { date: string; shops: Map<string, ShopDay>; sales: bigint; minutes: number; wages: bigint; laborBp: number | null; unknownShops: number };

/** Adds the shops up per day; labor % = scheduled wages / expected sales (null when no sales are expected). */
export function dayRows(days: readonly string[], shops: readonly string[], cell: (date: string, shop: string) => ShopDay): DayRow[] {
  return days.map((date) => {
    const map = new Map<string, ShopDay>();
    let sales = 0n;
    let minutes = 0;
    let wages = 0n;
    let unknownShops = 0;
    for (const s of shops) {
      const c = cell(date, s);
      map.set(s, c);
      if (c.sales) sales += c.sales.sales;
      else unknownShops++;
      minutes += c.minutes;
      wages += c.wages;
    }
    return { date, shops: map, sales, minutes, wages, laborBp: sales > 0n ? Number((wages * 10000n) / sales) : null, unknownShops };
  });
}

/** Days that need a look: no one scheduled where sales are expected, or labor above the target. */
export function dayNotes(rows: readonly DayRow[], targetBp: number | null, showWages: boolean): { date: string; text: string; tone: "warn" | "bad" }[] {
  const notes: { date: string; text: string; tone: "warn" | "bad" }[] = [];
  for (const r of rows) {
    if (r.sales > 0n && r.minutes === 0) notes.push({ date: r.date, text: "Sales expected but nobody is scheduled yet.", tone: "warn" });
    else if (showWages && targetBp !== null && r.laborBp !== null && r.laborBp > targetBp) notes.push({ date: r.date, text: "Scheduled labor is above the target.", tone: "bad" });
  }
  return notes;
}
