// Division pricing (Platform admin): pure rules, tested in tests/pricing.test.ts.
// Rule: monthly price = 2.5 × the division's monthly cost per paying active subscriber,
// rounded up to the next whole dollar, never below $25/month. Prices change only when the
// platform admin clicks "Apply new price"; existing subscribers move at their first renewal at
// least 30 days after their email notice.
import type { CostKind } from "@/generated/prisma/enums";

/** 2.5 as a fraction (5 / 2), so the math stays in whole cents. */
export const PRICE_MULTIPLIER = { num: 5n, den: 2n } as const;
export const MIN_PRICE_CENTS = 2500n;
/** Days between the email notice and the renewal that brings the new price. */
export const NOTICE_DAYS = 30;

export const costKindLabels: Record<CostKind, string> = {
  HOSTING: "Hosting",
  DATABASE: "Database",
  AI: "AI usage",
  STRIPE_FEES: "Stripe fees",
  POS_API: "POS / API fees",
  OTHER: "Other",
};

export type PriceCalc = {
  totalCostCents: bigint;
  subscribers: number;
  /** Subscribers the cost is shared by: at least 1, so a division nobody pays for yet isn't free. */
  countedSubscribers: number;
  /** Cost per subscriber, rounded half up to the cent (shown; the price uses the exact figure). */
  costPerSubscriberCents: bigint;
  /** 2.5 × cost per subscriber, rounded up to the next whole dollar. */
  calculatedCents: bigint;
  /** The calculated price or the $25 minimum, whichever is higher. */
  priceCents: bigint;
  minimumApplied: boolean;
};

/** The price the rule gives for a division's costs and paying subscribers. */
export function priceFromCosts(totalCostCents: bigint, subscribers: number): PriceCalc {
  if (totalCostCents < 0n) throw new Error("Costs can't be negative.");
  const counted = Math.max(1, Math.floor(subscribers));
  const n = BigInt(counted);
  const costPerSubscriberCents = (totalCostCents * 2n + n) / (2n * n);
  // dollars = ceil(total × 5 / (2 × subscribers × 100))
  const num = totalCostCents * PRICE_MULTIPLIER.num;
  const den = PRICE_MULTIPLIER.den * n * 100n;
  const calculatedCents = ((num + den - 1n) / den) * 100n;
  const priceCents = calculatedCents > MIN_PRICE_CENTS ? calculatedCents : MIN_PRICE_CENTS;
  return { totalCostCents, subscribers, countedSubscribers: counted, costPerSubscriberCents, calculatedCents, priceCents, minimumApplied: priceCents > calculatedCents };
}

/** Monthly profit and margin (basis points of revenue) at a price; null margin with no revenue. */
export function profitAt(priceCents: bigint, subscribers: number, totalCostCents: bigint): { revenueCents: bigint; profitCents: bigint; marginBp: number | null } {
  const revenueCents = priceCents * BigInt(Math.max(0, subscribers));
  const profitCents = revenueCents - totalCostCents;
  const marginBp = revenueCents > 0n ? Number((profitCents * 10000n) / revenueCents) : null;
  return { revenueCents, profitCents, marginBp };
}

/** The same day of the month `months` later, kept within shorter months (Jan 31 + 1 → Feb 28). */
export function addMonths(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
}

/**
 * The renewal that brings the new price: the first monthly renewal (counting from the current
 * period's end) at least 30 days after the notice was sent.
 */
export function effectiveRenewal(currentPeriodEnd: Date, noticeSentAt: Date): Date {
  const earliest = noticeSentAt.getTime() + NOTICE_DAYS * 86_400_000;
  for (let k = 0; k < 24; k++) {
    const renewal = addMonths(currentPeriodEnd, k);
    if (renewal.getTime() >= earliest) return renewal;
  }
  throw new Error("Renewal too far away.");
}

/** Whether a noticed price move should be made in Stripe now: its renewal is the end of the
 *  subscription's current period (the renewal before it has passed), within 3 days. With no
 *  proration, Stripe then charges the new price from that renewal on. */
export function moveDueNow(effectiveAt: Date, currentPeriodEnd: Date | null, now: Date): boolean {
  if (!currentPeriodEnd) return false;
  const sameRenewal = Math.abs(currentPeriodEnd.getTime() - effectiveAt.getTime()) < 86_400_000;
  return sameRenewal && now.getTime() >= effectiveAt.getTime() - 3 * 86_400_000;
}

/** A cost line typed in by the platform admin. */
export function readCostLine(form: { kind: string; label: string; amount: string }, parseCents: (s: string) => bigint): { kind: CostKind; label: string; monthlyCents: bigint } | { error: string } {
  const kind = form.kind as CostKind;
  if (!(kind in costKindLabels)) return { error: "Choose what the cost is for." };
  const label = form.label.trim() || costKindLabels[kind];
  if (label.length > 80) return { error: "Keep the description to 80 characters." };
  let monthlyCents: bigint;
  try {
    monthlyCents = parseCents(form.amount);
  } catch {
    return { error: `"${form.amount}" isn't an amount.` };
  }
  if (monthlyCents < 0n) return { error: "A cost can't be negative." };
  if (monthlyCents > 100_000_000n) return { error: "That's more than $1,000,000 a month: check the amount." };
  return { kind, label, monthlyCents };
}

/** The email an organization's owners get about a price change. */
export function priceNotice(input: { organizationName: string; divisionName: string; oldCents: bigint | null; newCents: bigint; firstRenewalAfter: Date }): { subject: string; text: string } {
  const usd = (c: bigint) => `$${(Number(c) / 100).toFixed(2)}`;
  const day = input.firstRenewalAfter.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  return {
    subject: `${input.divisionName}: new monthly price`,
    text: [
      `Hello,`,
      ``,
      `The monthly price of ${input.divisionName} for ${input.organizationName} changes from ${input.oldCents === null ? "the current price" : usd(input.oldCents)} to ${usd(input.newCents)}.`,
      `The new price starts at your first renewal on or after ${day} (at least 30 days from this email). Nothing changes before then.`,
      ``,
      `You can see your plan, change your card or cancel any time in Augustan: Settings → Billing → Manage billing.`,
      ``,
      `Augustan OS`,
    ].join("\n"),
  };
}
