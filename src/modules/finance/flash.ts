/**
 * Daily sales flash (Module 2): one day's sales per shop at a glance, compared with the
 * same weekday a week and a year earlier and with the budget, plus week and month to
 * date. Pure: no database here (the figures come from the books in flash-data.ts).
 *
 * "Last year" for a day or a week means 364 days earlier, so a Saturday is compared with
 * a Saturday. Month to date compares the same calendar dates (Dec 1–18 with Dec 1–18).
 */
import { divRound, percentChange, yearEarlier } from "./calculators";
import { daysInMonth } from "./budgets";

/** One shop's day from the books, in cents. Net sales as on the P&L (sales less discounts). */
export type DayFigures = { netSales: bigint; discounts: bigint; tips: bigint; overShort: bigint };

export type Daily = Map<string, Map<string, DayFigures>>;

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value;
}

/** Monday of the day's week. */
export function weekStart(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(day, -((weekday + 6) % 7));
}

export type FlashPeriods = {
  day: string;
  lastWeek: string;
  lastYear: string;
  week: { from: string; to: string };
  weekLastYear: { from: string; to: string };
  month: { from: string; to: string };
  monthLastYear: { from: string; to: string };
};

export function flashPeriods(day: string): FlashPeriods {
  const week = { from: weekStart(day), to: day };
  const month = { from: `${day.slice(0, 7)}-01`, to: day };
  return {
    day,
    lastWeek: addDays(day, -7),
    lastYear: addDays(day, -364),
    week,
    weekLastYear: { from: addDays(week.from, -364), to: addDays(day, -364) },
    month,
    monthLastYear: { from: yearEarlier(month.from)!, to: yearEarlier(day)! },
  };
}

/** The earliest day the flash needs from the books. */
export function earliestNeeded(p: FlashPeriods, chartDays = 14): string {
  return [p.weekLastYear.from, p.monthLastYear.from, addDays(p.day, -364 - (chartDays - 1))].sort()[0];
}

const ZERO: DayFigures = { netSales: 0n, discounts: 0n, tips: 0n, overShort: 0n };

function sum(days: Map<string, DayFigures> | undefined, from: string, to: string, field: keyof DayFigures = "netSales"): bigint {
  let total = 0n;
  if (!days) return total;
  for (const [date, f] of days) if (date >= from && date <= to) total += f[field];
  return total;
}

export type FlashRow = {
  id: string | null;
  name: string;
  /** Anything in the books for the day. */
  recorded: boolean;
  netSales: bigint;
  lastWeek: bigint;
  lastYear: bigint;
  vsLastWeekBps: number | null;
  vsLastYearBps: number | null;
  /** The day's share of the month's net sales budget; null without one. */
  budget: bigint | null;
  vsBudget: bigint | null;
  orders: number | null;
  avgCheck: bigint | null;
  discounts: bigint;
  tips: bigint;
  overShort: bigint;
  weekToDate: bigint;
  weekLastYear: bigint;
  weekChangeBps: number | null;
  monthToDate: bigint;
  monthLastYear: bigint;
  monthChangeBps: number | null;
  monthBudget: bigint | null;
  monthVsBudget: bigint | null;
};

export type FlashInput = {
  day: string;
  shops: { id: string; name: string }[];
  daily: Daily;
  /** Orders per shop per day, where the POS reported them. */
  orders: Map<string, Map<string, number>>;
  /** The month's net sales budget per shop; key null = budget for the whole company only. */
  monthBudget: Map<string | null, bigint>;
};

/** A month's budget for the first `days` days of it, to the cent. */
export function budgetToDay(monthBudget: bigint, month: string, days: number): bigint {
  return divRound(monthBudget * BigInt(days), BigInt(daysInMonth(month)));
}

export function flashReport(input: FlashInput): { rows: FlashRow[]; total: FlashRow; periods: FlashPeriods } {
  const p = flashPeriods(input.day);
  const month = input.day.slice(0, 7);
  const dayOfMonth = Number(input.day.slice(8, 10));

  const row = (id: string | null, name: string, days: Map<string, DayFigures> | undefined, orders: number | null, monthBudget: bigint | null): FlashRow => {
    const today = days?.get(input.day);
    const f = today ?? ZERO;
    const lastWeek = days?.get(p.lastWeek)?.netSales ?? 0n;
    const lastYear = days?.get(p.lastYear)?.netSales ?? 0n;
    const weekToDate = sum(days, p.week.from, p.week.to);
    const weekLastYear = sum(days, p.weekLastYear.from, p.weekLastYear.to);
    const monthToDate = sum(days, p.month.from, p.month.to);
    const monthLastYear = sum(days, p.monthLastYear.from, p.monthLastYear.to);
    const budget = monthBudget === null ? null : budgetToDay(monthBudget, month, 1);
    const mtdBudget = monthBudget === null ? null : budgetToDay(monthBudget, month, dayOfMonth);
    return {
      id,
      name,
      recorded: today !== undefined,
      netSales: f.netSales,
      lastWeek,
      lastYear,
      vsLastWeekBps: today ? percentChange(f.netSales, lastWeek) : null,
      vsLastYearBps: today ? percentChange(f.netSales, lastYear) : null,
      budget,
      vsBudget: budget === null || !today ? null : f.netSales - budget,
      orders,
      avgCheck: orders && orders > 0 ? divRound(f.netSales, BigInt(orders)) : null,
      discounts: f.discounts,
      tips: f.tips,
      overShort: f.overShort,
      weekToDate,
      weekLastYear,
      weekChangeBps: percentChange(weekToDate, weekLastYear),
      monthToDate,
      monthLastYear,
      monthChangeBps: percentChange(monthToDate, monthLastYear),
      monthBudget: mtdBudget,
      monthVsBudget: mtdBudget === null ? null : monthToDate - mtdBudget,
    };
  };

  const rows = input.shops.map((s) =>
    row(s.id, s.name, input.daily.get(s.id), input.orders.get(s.id)?.get(input.day) ?? null, input.monthBudget.get(s.id) ?? null),
  );

  // The total adds up every shop, plus anything recorded without a shop.
  const all = new Map<string, DayFigures>();
  for (const days of input.daily.values()) {
    for (const [date, f] of days) {
      const t = all.get(date) ?? { ...ZERO };
      all.set(date, {
        netSales: t.netSales + f.netSales,
        discounts: t.discounts + f.discounts,
        tips: t.tips + f.tips,
        overShort: t.overShort + f.overShort,
      });
    }
  }
  const budgets = [...input.monthBudget.values()];
  const totalBudget = budgets.length > 0 ? budgets.reduce((a, b) => a + b, 0n) : null;
  const total = row(null, "All shops", all, null, totalBudget);
  // Orders and average check for the total only when every shop that sold reported orders.
  const sold = rows.filter((r) => r.recorded);
  if (sold.length > 0 && sold.every((r) => r.orders !== null)) {
    total.orders = sold.reduce((n, r) => n + (r.orders ?? 0), 0);
    const sales = sold.reduce((n, r) => n + r.netSales, 0n);
    total.avgCheck = total.orders > 0 ? divRound(sales, BigInt(total.orders)) : null;
  }
  return { rows, total, periods: p };
}

/** The last `days` days' total net sales with the same weekday a year earlier, oldest first. */
export function flashTrend(daily: Daily, day: string, days = 14): { date: string; thisYear: bigint; lastYear: bigint }[] {
  const total = (date: string) => {
    let n = 0n;
    for (const shop of daily.values()) n += shop.get(date)?.netSales ?? 0n;
    return n;
  };
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(day, i - (days - 1));
    return { date, thisYear: total(date), lastYear: total(addDays(date, -364)) };
  });
}

/** Plain sentences worth reading first: shops not in yet, and the biggest moves against last year. */
export function flashNotes(rows: FlashRow[], fmt: (cents: bigint) => string): string[] {
  const notes: string[] = [];
  const missing = rows.filter((r) => !r.recorded);
  if (missing.length > 0) notes.push(`No sales recorded yet for ${missing.map((r) => r.name).join(", ")}.`);
  const moved = rows
    .filter((r) => r.recorded && r.vsLastYearBps !== null && Math.abs(r.vsLastYearBps) >= 1000)
    .sort((a, b) => Math.abs(b.vsLastYearBps!) - Math.abs(a.vsLastYearBps!));
  for (const r of moved.slice(0, 2)) {
    const up = r.vsLastYearBps! > 0;
    notes.push(`${r.name} sold ${fmt(r.netSales)}, ${up ? "up" : "down"} ${Math.abs(r.vsLastYearBps! / 100).toFixed(1)}% on the same day last year (${fmt(r.lastYear)}).`);
  }
  const shortOver = rows.filter((r) => r.recorded && (r.overShort >= 2000n || r.overShort <= -2000n));
  for (const r of shortOver) {
    notes.push(`${r.name}'s cash was ${r.overShort > 0n ? "short" : "over"} by ${fmt(r.overShort > 0n ? r.overShort : -r.overShort)}.`);
  }
  return notes;
}
