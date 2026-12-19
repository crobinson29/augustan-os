/**
 * Franchise fees: a franchisee pays the brand a share of each shop's net sales,
 * usually a royalty (e.g. 6%) and a brand marketing fund (e.g. 2%).
 * Augustan works out what each shop should owe and compares it with what was recorded,
 * so overcharges or missed payments stand out.
 */

/** Account codes in the food & beverage franchise chart. */
export const feeAccounts = {
  royalty: "6100", // Franchise royalties (expense)
  brandFund: "6110", // Brand marketing fund (expense)
  payable: "2500", // Royalties & fund fees payable (owed to the brand)
} as const;

/** A fee on sales, rounded to the nearest cent (half a cent rounds up). */
export function feeOn(netSales: bigint, rateBps: number): bigint {
  if (netSales <= 0n || rateBps <= 0) return 0n;
  return (netSales * BigInt(rateBps) + 5000n) / 10000n;
}

/** Reads a percentage like "6", "6.5" or "6.25%" into basis points (625). Empty = none. */
export function parseRate(input: string): number | null | "invalid" {
  const s = input.trim().replace(/%$/, "").trim();
  if (s === "") return null;
  const match = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(s);
  if (!match) return "invalid";
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** 625 → "6.25%" */
export function formatRate(bps: number): string {
  return `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;
}

/** "2026-11" → first day of that month and first day of the next (UTC). */
export function monthRange(month: string): { start: Date; end: Date; lastDay: Date } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) return null;
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  return { start, end, lastDay: new Date(end.getTime() - 86_400_000) };
}

/** The month before the one containing `date`, as "YYYY-MM". */
export function previousMonth(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}
