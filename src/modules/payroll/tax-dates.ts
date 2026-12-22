/**
 * Due dates for payroll tax deposits and filings: pure date rules, no database.
 *
 * IRS rules (Publication 15, "Depositing Taxes"):
 * - Monthly depositors: a month's taxes are due by the 15th of the next month.
 * - Semiweekly depositors: paydays Wednesday–Friday are due the following Wednesday;
 *   Saturday–Tuesday the following Friday. There are always at least 3 business days
 *   after the semiweekly period ends, so a holiday in between moves the date a day later.
 * - $100,000 or more owed on one day: due the next business day.
 * - Form 941: the last day of the month after the quarter. Form 940 and W-2s: January 31.
 * - A due date on a weekend or legal holiday moves to the next business day.
 * Legal holidays are those of the District of Columbia (federal holidays plus DC
 * Emancipation Day, April 16, and Inauguration Day every four years).
 */
import type { DepositSchedule } from "./employees";

export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** The nth (1-based) given weekday of a month; n = -1 for the last. */
export function nthWeekday(year: number, month: number, day: number, n: number): string {
  if (n > 0) {
    const first = weekday(ymd(year, month, 1));
    return ymd(year, month, 1 + ((day - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDate = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = weekday(ymd(year, month, lastDate));
  return ymd(year, month, lastDate - ((last - day + 7) % 7));
}

/** A fixed-date holiday falling on a weekend is observed on Friday (Saturday) or Monday (Sunday). */
function observed(date: string): string {
  const w = weekday(date);
  return w === 6 ? addDays(date, -1) : w === 0 ? addDays(date, 1) : date;
}

const holidayCache = new Map<number, Set<string>>();
const federalCache = new Map<number, Set<string>>();

/** The eleven federal holidays for a year, as observed (most states close on these too). */
export function federalHolidays(year: number): Set<string> {
  const cached = federalCache.get(year);
  if (cached) return cached;
  const days = [
    observed(ymd(year, 1, 1)),
    nthWeekday(year, 1, 1, 3), // Martin Luther King Jr. Day
    nthWeekday(year, 2, 1, 3), // Washington's Birthday
    nthWeekday(year, 5, 1, -1), // Memorial Day
    observed(ymd(year, 6, 19)), // Juneteenth
    observed(ymd(year, 7, 4)),
    nthWeekday(year, 9, 1, 1), // Labor Day
    nthWeekday(year, 10, 1, 2), // Columbus Day
    observed(ymd(year, 11, 11)), // Veterans Day
    nthWeekday(year, 11, 4, 4), // Thanksgiving
    observed(ymd(year, 12, 25)),
  ];
  // New Year's Day on a Saturday is observed on the Friday before, in the old year.
  if (weekday(ymd(year + 1, 1, 1)) === 6) days.push(ymd(year, 12, 31));
  const set = new Set(days);
  federalCache.set(year, set);
  return set;
}

/** The date itself if it's a weekday and not a federal holiday, otherwise the next such day. */
export function onOrAfterWorkday(date: string): string {
  let d = date;
  while (weekday(d) === 0 || weekday(d) === 6 || federalHolidays(Number(d.slice(0, 4))).has(d)) d = addDays(d, 1);
  return d;
}

/** Legal holidays in Washington, DC for a year (the days the IRS doesn't count). */
export function legalHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;
  const set = new Set(federalHolidays(year));
  set.add(observed(ymd(year, 4, 16))); // DC Emancipation Day
  if (year % 4 === 1) set.add(observed(ymd(year, 1, 20))); // Inauguration Day
  holidayCache.set(year, set);
  return set;
}

export const isBusinessDay = (date: string) => {
  const w = weekday(date);
  return w !== 0 && w !== 6 && !legalHolidays(Number(date.slice(0, 4))).has(date);
};

/** The date itself if it's a business day, otherwise the next one. */
export function onOrAfterBusinessDay(date: string): string {
  let d = date;
  while (!isBusinessDay(d)) d = addDays(d, 1);
  return d;
}

/** The nth business day after a date. */
export function businessDaysAfter(date: string, n: number): string {
  let d = date;
  for (let i = 0; i < n; ) {
    d = addDays(d, 1);
    if (isBusinessDay(d)) i++;
  }
  return d;
}

const lastOfMonth = (year: number, month: number) => ymd(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate());

/** Quarter 1–4 of a date. */
export const quarterOf = (date: string) => Math.ceil(Number(date.slice(5, 7)) / 3) as 1 | 2 | 3 | 4;

/** First and last day of a quarter. */
export function quarterRange(year: number, quarter: number): { start: string; end: string } {
  return { start: ymd(year, quarter * 3 - 2, 1), end: lastOfMonth(year, quarter * 3) };
}

/** Last day of the month after a quarter (Form 941, FUTA deposits), moved off weekends and holidays. */
export function afterQuarterDue(year: number, quarter: number): string {
  return onOrAfterBusinessDay(quarter === 4 ? lastOfMonth(year + 1, 1) : lastOfMonth(year, quarter * 3 + 1));
}

/** January 31 of the next year (Form 940, W-2s and W-3), moved off weekends and holidays. */
export const yearEndDue = (year: number) => onOrAfterBusinessDay(ymd(year + 1, 1, 31));

/** $100,000 in cents: owing this much from one payday makes the deposit due the next business day. */
export const NEXT_DAY_THRESHOLD = 10_000_000n;

/**
 * When federal taxes (income tax withheld, Social Security and Medicare) from a payday are due.
 * `owedThatDay` is the total from that payday, for the $100,000 next-day rule.
 */
export function federalDepositDue(payDate: string, schedule: DepositSchedule, owedThatDay = 0n): string {
  if (owedThatDay >= NEXT_DAY_THRESHOLD) return businessDaysAfter(payDate, 1);
  if (schedule === "MONTHLY") {
    const y = Number(payDate.slice(0, 4));
    const m = Number(payDate.slice(5, 7));
    return onOrAfterBusinessDay(m === 12 ? ymd(y + 1, 1, 15) : ymd(y, m + 1, 15));
  }
  // Semiweekly: the period ends on Tuesday (paydays Sat–Tue) or Friday (paydays Wed–Fri).
  const w = weekday(payDate);
  const toPeriodEnd = w >= 3 && w <= 5 ? 5 - w : (2 - w + 7) % 7;
  return businessDaysAfter(addDays(payDate, toPeriodEnd), 3);
}
