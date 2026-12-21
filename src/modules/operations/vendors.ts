// Vendor management (Module 8): spend and the yearly 1099 list. Pure (no database),
// tested in tests/documents.test.ts.
import { formatTaxId, type TaxIdKind } from "@/lib/tax-ids";

/**
 * Form 1099-NEC / 1099-MISC (services) threshold per payment year, in cents. $600 through
 * 2025; $2,000 from payments made in 2026 (One Big Beautiful Bill Act), adjusted for
 * inflation from 2027: update this table when the IRS publishes the 2027 figure.
 */
export const NEC_THRESHOLDS: Record<number, bigint> = { 2025: 60_000n, 2026: 200_000n };

/** The threshold for a year; `checked` is false when a newer year falls back to the latest known one. */
export function necThreshold(year: number): { amount: bigint; checked: boolean } {
  if (NEC_THRESHOLDS[year] !== undefined) return { amount: NEC_THRESHOLDS[year], checked: true };
  const years = Object.keys(NEC_THRESHOLDS).map(Number).sort((a, b) => a - b);
  const known = year < years[0] ? years[0] : years.filter((y) => y <= year).at(-1)!;
  return { amount: NEC_THRESHOLDS[known], checked: false };
}

export type VendorPayment = {
  contactId: string;
  name: string;
  is1099: boolean;
  w9OnFile: boolean;
  /** The saved tax ID's kind and last 4 digits (the number itself is only in the encrypted store). */
  taxIdKind?: TaxIdKind | null;
  taxIdLast4?: string | null;
  /** Payment date, YYYY-MM-DD. */
  date: string;
  amount: bigint;
  /** Paid with a credit card: card companies report those (1099-K), so they're left out. */
  byCard: boolean;
};

export type Vendor1099 = {
  contactId: string;
  name: string;
  is1099: boolean;
  w9OnFile: boolean;
  /** The saved tax ID's kind and last 4 digits (the number itself is only in the encrypted store). */
  taxIdKind?: TaxIdKind | null;
  taxIdLast4?: string | null;
  /** Everything paid in the year. */
  paid: bigint;
  /** Of which by card (left out). */
  byCard: bigint;
  /** Paid by cash, check or bank transfer: what a 1099 reports. */
  reportable: bigint;
  /** Marked 1099 and at or over the threshold. */
  needs1099: boolean;
};

/**
 * Totals per vendor for payments dated in `year`. Vendors marked 1099 come first, the
 * biggest first; the rest follow so someone can spot a vendor that should be marked.
 */
export function vendor1099s(payments: readonly VendorPayment[], year: number): Vendor1099[] {
  const threshold = necThreshold(year).amount;
  const by = new Map<string, Vendor1099>();
  for (const p of payments) {
    if (Number(p.date.slice(0, 4)) !== year) continue;
    const v = by.get(p.contactId) ?? { contactId: p.contactId, name: p.name, is1099: p.is1099, w9OnFile: p.w9OnFile, taxIdKind: p.taxIdKind ?? null, taxIdLast4: p.taxIdLast4 ?? null, paid: 0n, byCard: 0n, reportable: 0n, needs1099: false };
    v.paid += p.amount;
    if (p.byCard) v.byCard += p.amount;
    else v.reportable += p.amount;
    by.set(p.contactId, v);
  }
  const rows = [...by.values()].map((v) => ({ ...v, needs1099: v.is1099 && v.reportable >= threshold }));
  return rows.sort((a, b) => Number(b.is1099) - Number(a.is1099) || (b.reportable > a.reportable ? 1 : b.reportable < a.reportable ? -1 : 0) || a.name.localeCompare(b.name));
}

/**
 * CSV rows for the vendors that need a 1099 (amounts as decimal text from `fmt`).
 * `taxIds`: contact id → 9 digits from the encrypted store, for admins and owners; null for
 * everyone else, whose file says so instead of showing any number.
 */
export function vendor1099Csv(
  rows: readonly Vendor1099[],
  year: number,
  fmt: (cents: bigint) => string,
  taxIds: ReadonlyMap<string, string> | null = null,
): string[][] {
  const taxIdText = (r: Vendor1099) => {
    if (!taxIds) return "Admins and owners only";
    const digits = taxIds.get(r.contactId);
    return digits && r.taxIdKind ? `${r.taxIdKind} ${formatTaxId(r.taxIdKind, digits)}` : "Missing";
  };
  return [
    ["Vendor", "Year", "Nonemployee compensation (box 1)", "Paid by card (left out)", "W-9 on file", "Tax ID"],
    ...rows.filter((r) => r.needs1099).map((r) => [r.name, String(year), fmt(r.reportable), fmt(r.byCard), r.w9OnFile ? "Yes" : "No", taxIdText(r)]),
  ];
}

/** Bill totals per month ("YYYY-MM"), for the given months; bills dated in other months are left out. */
export function spendByMonth(bills: readonly { issueDate: string; total: bigint }[], months: readonly string[]): bigint[] {
  return months.map((m) => bills.filter((b) => b.issueDate.slice(0, 7) === m).reduce((s, b) => s + b.total, 0n));
}

/** Is this the account a credit card company pays from (liabilities 2100–2199)? */
export function isCardAccount(account: { code: string; type: string }): boolean {
  const code = Number(account.code);
  return account.type === "LIABILITY" && code >= 2100 && code <= 2199;
}
