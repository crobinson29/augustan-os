/**
 * "What needs attention?": looks through a period's numbers for the problems an owner
 * would want to hear about first, each with how much it cost and where to see it:
 *
 * - franchise fees (royalty, brand fund) recorded short of the agreed % of a shop's sales;
 * - a shop whose labor or food cost is well above the other shops';
 * - a month whose food cost jumped well above the usual level.
 *
 * Pure functions (no database), tested in tests/attention.test.ts. The tool in tools.ts
 * loads the numbers and turns each finding's `source` into a link.
 */
import { ratioBps, type CostBreakdown } from "./calculators";
import type { FeeCheckRow } from "./fee-check";

export type FindingSource =
  | { kind: "fees"; month: string }
  | { kind: "shop"; shopId: string; account: "labor" | "food" }
  | { kind: "month"; month: string }
  // Module 9: the rest of the business.
  | { kind: "bills" }
  | { kind: "cash" }
  | { kind: "documents"; id: string }
  | { kind: "sales-tax" };

export type Finding = {
  /** "bad" for money that's missing; "warn" for costs running high. */
  severity: "bad" | "warn";
  /** A short headline, e.g. "Riverside's July 2026 franchise fees are short". */
  title: string;
  /** One sentence with the numbers. */
  detail: string;
  /** What it cost (or is missing), for putting the biggest first. */
  amount: bigint;
  source: FindingSource;
};

/** How far above the others a shop's cost ratio must be to count: 4 percentage points
 * (labor swings a few points in slow months, so 3 flagged noise). */
export const SHOP_GAP_BPS = 400;
/** How far above the usual level a month's food cost must be to count: 2 points. */
export const MONTH_GAP_BPS = 200;

/** Part of an amount for a ratio in basis points, rounded to the cent. */
const share = (amount: bigint, bps: number) => (amount * BigInt(bps) + 5_000n) / 10_000n;
const pct = (bps: number) => `${(bps / 100).toFixed(1)}%`;

export type FeeMonth = { month: string; label: string; rows: readonly FeeCheckRow[] };

/**
 * Shops whose royalty and brand fund for a month were recorded short. Small gaps (under
 * $1, or under 1% of what was due) are rounding, not missing payments.
 */
export function feeFindings(months: readonly FeeMonth[], fmt: (cents: bigint) => string): Finding[] {
  const found: Finding[] = [];
  for (const m of months) {
    for (const r of m.rows) {
      // Each fee on its own, so the sentence names the one that's missing.
      const fees = [
        { name: "royalty", expected: r.royaltyExpected, recorded: r.royaltyRecorded },
        { name: "brand fund", expected: r.brandFundExpected, recorded: r.brandFundRecorded },
      ].filter((f) => f.expected - f.recorded >= 100n && (f.expected - f.recorded) * 100n >= f.expected);
      if (fees.length === 0) continue;
      const both = fees.length === 2;
      const expected = fees.reduce((t, f) => t + f.expected, 0n);
      const recorded = fees.reduce((t, f) => t + f.recorded, 0n);
      const short = expected - recorded;
      const what = both ? "franchise fees" : fees[0].name;
      const state = recorded <= 0n ? (both ? "were not recorded" : "was not recorded") : both ? "are short" : "is short";
      found.push({
        severity: "bad",
        title: `${r.locationName}'s ${m.label} ${what} ${state}`,
        detail: `${fmt(short)} is missing: ${recorded <= 0n ? "nothing was" : `${fmt(recorded)} was`} recorded against ${fmt(expected)} due on ${fmt(r.netSales)} of sales.`,
        amount: short,
        source: { kind: "fees", month: m.month },
      });
    }
  }
  return found;
}

export type ShopCosts = { id: string; name: string; costs: CostBreakdown };

/**
 * A shop whose labor (or food cost) as a share of sales is at least SHOP_GAP_BPS above
 * the other shops together, with what the gap cost: its sales × the difference.
 */
export function shopFindings(shops: readonly ShopCosts[], fmt: (cents: bigint) => string): Finding[] {
  const selling = shops.filter((s) => s.costs.netSales > 0n);
  if (selling.length < 2) return [];
  const found: Finding[] = [];
  const metrics = [
    { account: "labor" as const, name: "Labor", part: (c: CostBreakdown) => c.labor },
    { account: "food" as const, name: "Food cost", part: (c: CostBreakdown) => c.costOfSales },
  ];
  for (const m of metrics) {
    for (const shop of selling) {
      const others = selling.filter((s) => s !== shop);
      const otherSales = others.reduce((t, s) => t + s.costs.netSales, 0n);
      const otherPart = others.reduce((t, s) => t + m.part(s.costs), 0n);
      const mine = ratioBps(m.part(shop.costs), shop.costs.netSales);
      const theirs = ratioBps(otherPart, otherSales);
      if (mine === null || theirs === null || mine - theirs < SHOP_GAP_BPS) continue;
      const cost = share(shop.costs.netSales, mine - theirs);
      found.push({
        severity: "warn",
        title: `${shop.name}'s ${m.name.toLowerCase()} is high`,
        detail: `${m.name} was ${pct(mine)} of sales at ${shop.name} against ${pct(theirs)} at the other shops, about ${fmt(cost)} more.`,
        amount: cost,
        source: { kind: "shop", shopId: shop.id, account: m.account },
      });
    }
  }
  return found;
}

export type MonthCosts = { month: string; label: string; costs: CostBreakdown };

/** The middle value (the average of the two middle ones for an even count). */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Months whose food cost (as a share of sales) is at least MONTH_GAP_BPS above the usual
 * level: the median month, so one bad month doesn't hide itself by raising the average.
 * Needs at least three months with sales.
 */
export function monthFindings(months: readonly MonthCosts[], fmt: (cents: bigint) => string): Finding[] {
  const rated = months
    .map((m) => ({ m, bps: ratioBps(m.costs.costOfSales, m.costs.netSales) }))
    .filter((x): x is { m: MonthCosts; bps: number } => x.bps !== null && x.m.costs.netSales > 0n);
  if (rated.length < 3) return [];
  const usual = median(rated.map((x) => x.bps));
  return rated
    .filter((x) => x.bps - usual >= MONTH_GAP_BPS)
    .map(({ m, bps }) => {
      const cost = share(m.costs.netSales, bps - usual);
      return {
        severity: "warn" as const,
        title: `Food cost jumped in ${m.label}`,
        detail: `Food cost was ${pct(bps)} of sales in ${m.label} against ${pct(usual)} in a usual month, about ${fmt(cost)} more.`,
        amount: cost,
        source: { kind: "month" as const, month: m.month },
      };
    });
}

/** Missing money first, then the biggest amounts. */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort((a, b) =>
    a.severity !== b.severity ? (a.severity === "bad" ? -1 : 1) : a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0,
  );
}

/** The answer: a numbered list of findings, or a plain "nothing stands out". */
export function attentionAnswer(findings: readonly Finding[], label: string): string {
  // "Last 12 months" reads as "the last 12 months" mid-sentence.
  const periodLabel = label.replace(/^Last /, "the last ");
  if (findings.length === 0) {
    return `Nothing stands out in ${periodLabel}: franchise fees are recorded in full, no shop's labor or food cost is far above the others, no month's food cost jumped, no bill is far overdue, cash isn't forecast to run out, and no insurance, license or permit is about to expire.`;
  }
  const head = findings.length === 1 ? `One thing needs attention in ${periodLabel}:` : `${findings.length} things need attention in ${periodLabel}:`;
  return [head, ...findings.map((f, i) => `${i + 1}. ${f.title}. ${f.detail}`)].join("\n");
}
