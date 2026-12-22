/**
 * Loans: the payment schedule (how each payment splits into interest and principal), what's been
 * paid, and which entries in the books are probably a loan's payment. Pure: no database
 * (loan-data.ts saves and posts).
 *
 * - Money is whole cents (bigint). The yearly rate is in thousandths of a percent
 *   (`rateMilli`: 7.5% = 7500, 6.875% = 6875) because loan rates often have three decimals.
 * - Interest each month = balance × rate ÷ 12, rounded to the nearest cent (halves up).
 * - LEVEL loans pay the same amount every month (the usual bank loan): payment from the exact
 *   annuity formula in whole numbers, rounded to the cent; the last payment clears what's left.
 * - FIXED_PRINCIPAL loans pay the same principal every month plus that month's interest (some
 *   SBA and equipment loans), so payments shrink over time.
 */
import { MoneyError, parseMoney } from "@/lib/money";

export type LoanKind = "LEVEL" | "FIXED_PRINCIPAL";

export type LoanTerms = {
  kind: LoanKind;
  principal: bigint;
  rateMilli: number;
  /** "YYYY-MM-DD": the first payment; later ones fall on the same day each month (or the month's last day). */
  firstPaymentDate: string;
  /** LEVEL: number of monthly payments. FIXED_PRINCIPAL: ignored (the principal each month decides it). */
  termMonths: number | null;
  /** LEVEL: the bank's payment when it differs from the formula (else null). FIXED_PRINCIPAL: principal each month. */
  payment: bigint | null;
};

export type ScheduleRow = { number: number; date: string; payment: bigint; interest: bigint; principal: bigint; balance: bigint };

/** Thousandths of a percent per year → per month, as the divisor below. */
const MONTH_DIVISOR = 12n * 100n * 1000n;
/** Never more than 50 years of payments. */
export const MAX_PAYMENTS = 600;

const roundDiv = (a: bigint, b: bigint) => (2n * a + b) / (2n * b);

/** One month's interest on `balance`. */
export function monthInterest(balance: bigint, rateMilli: number): bigint {
  return roundDiv(balance * BigInt(rateMilli), MONTH_DIVISOR);
}

/**
 * The level monthly payment that pays off `principal` in `months`, to the nearest cent:
 * P × r ÷ (1 − (1 + r)^−n) with r = rate ÷ 12, worked in whole numbers.
 */
export function levelPayment(principal: bigint, rateMilli: number, months: number): bigint {
  if (months < 1) throw new Error("A loan needs at least one payment.");
  if (rateMilli === 0) return (principal + BigInt(months) - 1n) / BigInt(months);
  const b = MONTH_DIVISOR;
  const a = MONTH_DIVISOR + BigInt(rateMilli);
  const an = a ** BigInt(months);
  const bn = b ** BigInt(months);
  return roundDiv(principal * BigInt(rateMilli) * an, b * (an - bn));
}

/** `date` moved by `months`, keeping its day (or the month's last day when that month is shorter). */
export function addMonthsKeepingDay(date: string, months: number, day = Number(date.slice(8, 10))): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1 + months;
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, last))).toISOString().slice(0, 10);
}

/** An extra principal payment ("YYYY-MM-DD", cents): it lowers the balance before the next scheduled payment. */
export type ExtraPayment = { date: string; amount: bigint };

/** A variable-rate loan's new rate from a date (thousandths of a percent): payments dated on or after it use it. */
export type RateChange = { fromDate: string; rateMilli: number };

/** The rate a payment dated `date` uses: the newest change on or before it, else the loan's starting rate. */
export function rateOn(date: string, startRate: number, changes: readonly RateChange[]): number {
  let rate = startRate;
  for (const c of [...changes].sort((a, b) => (a.fromDate < b.fromDate ? -1 : 1))) if (c.fromDate <= date) rate = c.rateMilli;
  return rate;
}

/**
 * Every payment from the first to the last. Errors when the terms never pay the loan off.
 * Extra payments come off the balance before the first scheduled payment dated after them, so
 * later payments carry less interest: a LEVEL loan keeps its payment and ends sooner, a
 * FIXED_PRINCIPAL loan keeps its principal and ends sooner.
 * Rate changes (variable rates) apply to payments dated on or after them. A LEVEL loan set by its
 * number of payments is re-worked at each change (the balance over the payments left, so it still
 * ends on time); one set by its payment keeps the payment and ends sooner or later.
 */
export function loanSchedule(t: LoanTerms, extras: readonly ExtraPayment[] = [], rateChanges: readonly RateChange[] = []): { rows: ScheduleRow[] } | { error: string } {
  if (t.principal <= 0n) return { error: "The amount borrowed must be above zero." };
  let fixed: bigint;
  if (t.kind === "LEVEL") {
    if (t.payment === null && (t.termMonths === null || t.termMonths < 1)) return { error: "Give the number of monthly payments." };
    fixed = t.payment ?? levelPayment(t.principal, t.rateMilli, t.termMonths!);
  } else {
    if (t.payment === null || t.payment <= 0n) return { error: "Give the principal paid each month." };
    fixed = t.payment;
  }
  const day = Number(t.firstPaymentDate.slice(8, 10));
  const rows: ScheduleRow[] = [];
  let balance = t.principal;
  const sorted = [...extras].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let e = 0;
  let rate = t.rateMilli;
  for (let n = 1; balance > 0n; n++) {
    if (n > MAX_PAYMENTS) return { error: "These terms take more than 50 years to pay off. Check the payment." };
    const date = addMonthsKeepingDay(t.firstPaymentDate, n - 1, day);
    while (e < sorted.length && sorted[e].date < date) balance -= sorted[e++].amount;
    if (balance <= 0n) break;
    const nowRate = rateOn(date, t.rateMilli, rateChanges);
    if (nowRate !== rate) {
      rate = nowRate;
      if (t.kind === "LEVEL" && t.payment === null && t.termMonths !== null && n <= t.termMonths) fixed = levelPayment(balance, rate, t.termMonths - n + 1);
    }
    const interest = monthInterest(balance, rate);
    let principal = t.kind === "LEVEL" ? fixed - interest : fixed;
    if (principal <= 0n) return { error: "The payment doesn't cover the interest, so the loan never gets paid off." };
    // The last payment: whatever is left (and for a LEVEL loan, at the end of the term).
    const lastOfTerm = t.kind === "LEVEL" && t.payment === null && n === t.termMonths;
    if (principal >= balance || lastOfTerm) principal = balance;
    balance -= principal;
    rows.push({ number: n, date, payment: principal + interest, interest, principal, balance });
  }
  return { rows };
}

/** Totals over some rows: paid, interest and principal. */
export function scheduleTotals(rows: readonly ScheduleRow[]): { payment: bigint; interest: bigint; principal: bigint } {
  return rows.reduce((t, r) => ({ payment: t.payment + r.payment, interest: t.interest + r.interest, principal: t.principal + r.principal }), { payment: 0n, interest: 0n, principal: 0n });
}

/** What's still owed after the payments in `paid` (row numbers) and any extra principal paid. */
export function balanceAfter(principal: bigint, rows: readonly ScheduleRow[], paid: ReadonlySet<number>, extraPaid = 0n): bigint {
  return principal - extraPaid - rows.filter((r) => paid.has(r.number)).reduce((s, r) => s + r.principal, 0n);
}

/**
 * Why an extra payment can't be recorded: it must be above zero and no more than what's owed, and
 * not dated before the newest scheduled payment already in the books (that payment's amounts would change).
 */
export function extraPaymentProblem(p: { amount: bigint; date: string; owed: bigint; lastPaidDate: string | null; today: string }): string | null {
  if (p.amount <= 0n) return "Enter the extra amount paid.";
  if (p.amount > p.owed) return "That's more than is still owed on the loan.";
  if (p.date > p.today) return "The date can't be in the future.";
  if (p.lastPaidDate && p.date < p.lastPaidDate) return `Payment due ${p.lastPaidDate} is already in the books; date the extra payment on or after it.`;
  return null;
}

/** Why an extra payment can't be undone: a scheduled payment after it is already in the books. */
export function undoExtraProblem(extraDate: string, rows: readonly ScheduleRow[], paid: ReadonlySet<number>): string | null {
  const later = rows.find((r) => paid.has(r.number) && r.date > extraDate);
  return later ? `Payment #${later.number} (after it) is in the books. Undo the later payments first.` : null;
}

export type RowStatus = "paid" | "late" | "due" | "upcoming";

/** Paid; late (its date has passed with nothing recorded); due within 7 days; or later. */
export function rowStatus(row: ScheduleRow, paid: ReadonlySet<number>, today: string): RowStatus {
  if (paid.has(row.number)) return "paid";
  if (row.date < today) return "late";
  return row.date <= addDaysText(today, 7) ? "due" : "upcoming";
}

function addDaysText(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The first payment not recorded yet (the one to record next), or null when all are. */
export function nextToRecord(rows: readonly ScheduleRow[], paid: ReadonlySet<number>): ScheduleRow | null {
  return rows.find((r) => !paid.has(r.number)) ?? null;
}

/** Principal of unpaid payments due from `from` to `to` (for the cash forecast; interest is already in its costs). */
export function principalDue(rows: readonly ScheduleRow[], paid: ReadonlySet<number>, from: string, to: string): { due: string; amount: bigint }[] {
  return rows.filter((r) => !paid.has(r.number) && r.date >= from && r.date <= to).map((r) => ({ due: r.date, amount: r.principal }));
}

/** Interest per the schedule on payments dated in a year (e.g. for the year's total). */
export function interestInYear(rows: readonly ScheduleRow[], year: number): bigint {
  return rows.filter((r) => Number(r.date.slice(0, 4)) === year).reduce((s, r) => s + r.interest, 0n);
}

// ─── Recording a payment ───────────────────────────────────────────────────────

export type PaymentLine = { accountId: string; debit: bigint; credit: bigint; memo: string };

/** The entry for one payment: principal off the loan, interest to its expense account, all from the bank. */
export function paymentLines(row: ScheduleRow, accounts: { loan: string; interest: string; paidFrom: string }): PaymentLine[] {
  const lines: PaymentLine[] = [];
  if (row.principal > 0n) lines.push({ accountId: accounts.loan, debit: row.principal, credit: 0n, memo: "Principal" });
  if (row.interest > 0n) lines.push({ accountId: accounts.interest, debit: row.interest, credit: 0n, memo: "Interest" });
  lines.push({ accountId: accounts.paidFrom, debit: 0n, credit: row.payment, memo: "Loan payment" });
  return lines;
}

/** A payment already in the books, seen as lines on the loan and interest accounts. */
export type BookedEntry = {
  id: string;
  date: string;
  /** Debits less credits to the loan account (principal paid). */
  loanDebit: bigint;
  /** Debits less credits to the loan's interest account. */
  interestDebit: bigint;
};

/** How far from a payment's date an entry may be and still be offered as that payment. */
export const MATCH_DAYS = 10;

export type PaymentMatch = BookedEntry & {
  /** "split": principal and interest booked as scheduled; "whole": the whole payment went to the loan account; "other": different amounts. */
  fit: "split" | "whole" | "other";
};

/** Entries that are probably this payment: money onto the loan account within 10 days of its date, best fits first. */
export function paymentMatches(row: ScheduleRow, entries: readonly BookedEntry[]): PaymentMatch[] {
  const lo = addDaysText(row.date, -MATCH_DAYS);
  const hi = addDaysText(row.date, MATCH_DAYS);
  const rank = { split: 0, whole: 1, other: 2 } as const;
  return entries
    .filter((e) => e.date >= lo && e.date <= hi && e.loanDebit > 0n)
    .map((e): PaymentMatch => {
      const fit = e.loanDebit === row.principal && e.interestDebit === row.interest ? "split" : e.loanDebit === row.payment && e.interestDebit === 0n ? "whole" : "other";
      return { ...e, fit };
    })
    .sort((a, b) => rank[a.fit] - rank[b.fit] || Math.abs(dayDiff(a.date, row.date)) - Math.abs(dayDiff(b.date, row.date)));
}

const dayDiff = (a: string, b: string) => (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/**
 * When a payment came in from the bank import as one amount on the loan account, this moves the
 * interest part to interest expense (the loan account then shows only principal).
 */
export function interestMoveLines(row: ScheduleRow, accounts: { loan: string; interest: string }): PaymentLine[] {
  if (row.interest <= 0n) return [];
  return [
    { accountId: accounts.interest, debit: row.interest, credit: 0n, memo: "Interest part of the loan payment" },
    { accountId: accounts.loan, debit: 0n, credit: row.interest, memo: "Interest part of the loan payment" },
  ];
}

// ─── Reading the form ─────────────────────────────────────────────────────────

/** "7.5", "7.5%", "6.875" → thousandths of a percent (7500, 6875). Up to 3 decimals, 0 to 40%. */
export function readRate(text: string): number | null {
  const m = /^(\d{1,2})(?:\.(\d{0,3}))?\s*%?$/.exec(text.trim());
  if (!m) return null;
  const milli = Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
  return milli <= 40_000 ? milli : null;
}

/** 7500 → "7.5%", 6875 → "6.875%". */
export function formatRateMilli(milli: number): string {
  const whole = Math.floor(milli / 1000);
  const frac = String(milli % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""}%`;
}

export type LoanForm = {
  name: string;
  kind: string;
  principal: string;
  rate: string;
  firstPaymentDate: string;
  termMonths: string;
  payment: string;
};

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** Checks the loan form; on success the terms and the schedule they make. */
export function readLoan(form: LoanForm, currency: string): { error: string } | { name: string; terms: LoanTerms; rows: ScheduleRow[] } {
  const name = form.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) return { error: "Give the loan a name (2 to 80 characters), like \"Equipment loan\"." };
  const kind: LoanKind | null = form.kind === "LEVEL" || form.kind === "FIXED_PRINCIPAL" ? form.kind : null;
  if (!kind) return { error: "Choose how the loan is paid." };
  const money = (text: string, what: string): bigint | { error: string } | null => {
    if (!text.trim()) return null;
    try {
      const m = parseMoney(text.replace(/^\$/, ""), currency).amount;
      return m > 0n ? m : { error: `${what} must be above zero.` };
    } catch (e) {
      return { error: e instanceof MoneyError ? `${what}: ${e.message}` : `${what} isn't an amount.` };
    }
  };
  const principal = money(form.principal, "The amount borrowed");
  if (principal === null) return { error: "Give the amount borrowed." };
  if (typeof principal === "object") return principal;
  const rateMilli = readRate(form.rate);
  if (rateMilli === null) return { error: "Give the yearly interest rate, like 7.5 (up to 3 decimals, at most 40%)." };
  if (!isDate(form.firstPaymentDate)) return { error: "Give the date of the first payment." };
  const payment = money(form.payment, kind === "LEVEL" ? "The monthly payment" : "The principal each month");
  if (payment !== null && typeof payment === "object") return payment;
  let termMonths: number | null = null;
  if (form.termMonths.trim()) {
    const n = Number(form.termMonths.trim());
    if (!Number.isInteger(n) || n < 1 || n > MAX_PAYMENTS) return { error: `The number of payments must be a whole number from 1 to ${MAX_PAYMENTS}.` };
    termMonths = n;
  }
  if (kind === "FIXED_PRINCIPAL" && payment === null) return { error: "Give the principal paid each month." };
  if (kind === "LEVEL" && payment === null && termMonths === null) return { error: "Give the number of monthly payments, or the bank's monthly payment." };
  const terms: LoanTerms = { kind, principal, rateMilli, firstPaymentDate: form.firstPaymentDate, termMonths: kind === "LEVEL" ? termMonths : null, payment };
  const schedule = loanSchedule(terms);
  if ("error" in schedule) return schedule;
  return { name, terms, rows: schedule.rows };
}

/** Why a rate change can't be added: 0% to 40%, and only for payments not yet in the books (dated after the newest recorded one). */
export function rateChangeProblem(p: { fromDate: string; rateMilli: number; lastPaidDate: string | null; existing: readonly RateChange[] }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.fromDate)) return "Give the date the new rate starts.";
  if (!Number.isInteger(p.rateMilli) || p.rateMilli < 0 || p.rateMilli > 40000) return "Give a rate from 0% to 40%.";
  if (p.lastPaidDate && p.fromDate <= p.lastPaidDate) return `Payment due ${p.lastPaidDate} is already in the books; a new rate can start after it.`;
  if (p.existing.some((c) => c.fromDate === p.fromDate)) return "There is already a rate change on that date.";
  return null;
}

/** Why a rate change can't be removed: a payment on or after its date is already in the books. */
export function removeRateProblem(fromDate: string, rows: readonly ScheduleRow[], paid: ReadonlySet<number>): string | null {
  const later = rows.find((r) => paid.has(r.number) && r.date >= fromDate);
  return later ? `Payment #${later.number} already used this rate. Undo the later payments first.` : null;
}
