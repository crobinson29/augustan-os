/**
 * Exact money math for Augustan.
 *
 * Amounts are stored as whole "minor units" (cents for USD, yen for JPY, fils for BHD)
 * in a `bigint`, so there is never any rounding error. `0.1 + 0.2` is not exactly `0.3`
 * with ordinary JavaScript numbers; with minor units, 10n + 20n is exactly 30n.
 *
 * Every amount carries its currency, and math between different currencies is refused,
 * since converting currencies needs an exchange rate and must be done on purpose.
 */

export type Money = {
  /** Amount in minor units, e.g. 1050n = $10.50 when currency is "USD". */
  readonly amount: bigint;
  /** ISO 4217 currency code, e.g. "USD", "EUR", "JPY". */
  readonly currency: string;
};

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

const minorDigitsCache = new Map<string, number>();

/** How many digits after the decimal point a currency uses: USD 2, JPY 0, BHD 3. */
export function minorDigits(currency: string): number {
  const code = normalizeCurrency(currency);
  const cached = minorDigitsCache.get(code);
  if (cached !== undefined) return cached;
  const digits = new Intl.NumberFormat("en", {
    style: "currency",
    currency: code,
  }).resolvedOptions().maximumFractionDigits;
  if (digits === undefined) {
    throw new MoneyError(`Could not determine decimal places for ${code}`);
  }
  minorDigitsCache.set(code, digits);
  return digits;
}

function normalizeCurrency(currency: string): string {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new MoneyError(`"${currency}" is not a valid 3-letter currency code`);
  }
  return code;
}

/** Create money from minor units, e.g. `money(1050n, "USD")` is $10.50. */
export function money(amount: bigint, currency: string): Money {
  const code = normalizeCurrency(currency);
  minorDigits(code); // validates that the currency is known
  return Object.freeze({ amount, currency: code });
}

/** Zero in the given currency. */
export function zero(currency: string): Money {
  return money(0n, currency);
}

/**
 * Parse a decimal string such as "1,234.56" or "-10.5" into money.
 * Refuses more decimal places than the currency allows instead of silently rounding.
 */
export function parseMoney(input: string, currency: string): Money {
  const code = normalizeCurrency(currency);
  const digits = minorDigits(code);
  const cleaned = input.trim().replace(/,/g, "");
  const match = /^([+-])?(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) {
    throw new MoneyError(`"${input}" is not a valid amount`);
  }
  const [, sign, whole, fraction = ""] = match;
  if (fraction.length > digits) {
    throw new MoneyError(
      `"${input}" has more than ${digits} decimal place(s), which ${code} does not allow`,
    );
  }
  const minor = BigInt(whole + fraction.padEnd(digits, "0"));
  return money(sign === "-" ? -minor : minor, code);
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new MoneyError(
      `Cannot combine ${a.currency} and ${b.currency} without an exchange rate`,
    );
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

export function negate(a: Money): Money {
  return money(-a.amount, a.currency);
}

/** Add up a list of amounts. An empty list needs the currency to know what zero is. */
export function sum(items: readonly Money[], currency: string): Money {
  return items.reduce((total, item) => add(total, item), zero(currency));
}

export function isZero(a: Money): boolean {
  return a.amount === 0n;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.amount === b.amount;
}

/** -1 if a < b, 0 if equal, 1 if a > b. */
export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0;
}

/**
 * Split an amount by ratios without losing or inventing a single cent.
 * `allocate($100.00, [1, 1, 1])` gives $33.34, $33.33, $33.33 (the extra cent goes first).
 */
export function allocate(a: Money, ratios: readonly number[]): Money[] {
  if (ratios.length === 0) {
    throw new MoneyError("allocate needs at least one ratio");
  }
  if (ratios.some((r) => !Number.isInteger(r) || r < 0)) {
    throw new MoneyError("allocate ratios must be whole numbers of zero or more");
  }
  const weights = ratios.map((r) => BigInt(r));
  const totalWeight = weights.reduce((t, w) => t + w, 0n);
  if (totalWeight === 0n) {
    throw new MoneyError("allocate ratios cannot all be zero");
  }
  const negative = a.amount < 0n;
  const amount = negative ? -a.amount : a.amount;
  const shares = weights.map((w) => (amount * w) / totalWeight);
  let remainder = amount - shares.reduce((t, s) => t + s, 0n);
  for (let i = 0; remainder > 0n; i = (i + 1) % shares.length) {
    if (weights[i] > 0n) {
      shares[i] += 1n;
      remainder -= 1n;
    }
  }
  return shares.map((s) => money(negative ? -s : s, a.currency));
}

/** The amount as a plain decimal string, e.g. "1234.56" or "-0.05". */
export function toDecimalString(a: Money): string {
  const digits = minorDigits(a.currency);
  const negative = a.amount < 0n;
  const abs = (negative ? -a.amount : a.amount).toString().padStart(digits + 1, "0");
  const whole = digits === 0 ? abs : abs.slice(0, -digits);
  const fraction = digits === 0 ? "" : `.${abs.slice(-digits)}`;
  return `${negative ? "-" : ""}${whole}${fraction}`;
}

/** Format for display, e.g. "$1,234.56". Uses exact digits, never floating point. */
export function formatMoney(a: Money, locale = "en-US"): string {
  // Intl.NumberFormat accepts decimal strings, so precision is kept for any size of amount.
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: a.currency,
  }).format(toDecimalString(a) as unknown as number);
}
