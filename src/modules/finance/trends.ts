/**
 * Trends: how a period compares with the same months last year, for the whole business,
 * each shop and each cost line. Comparing July with last July (not with June) keeps the
 * seasons out of it, which matters for a business that sells 4× more in summer.
 *
 * Pure calculations (no database), so they can be tested; tools.ts loads the numbers.
 * A trend is reported when it is big enough to matter and, for a shop, when it differs
 * from the business as a whole (otherwise every shop would repeat the same news).
 */
import { formatBps, percentChange, shopRatios, type CostBreakdown, type ShopRatios } from "./calculators";

/** One month this year and the same month last year. */
export type TrendMonth = { label: string; now: CostBreakdown; then: CostBreakdown };

/** The whole business or one shop: the period's totals and the same months last year. */
export type TrendGroup = {
  /** A shop's id, or null for the whole business. */
  id: string | null;
  name: string;
  now: CostBreakdown;
  then: CostBreakdown;
  /** Month by month, oldest first, to see whether a change is steady or a one-off. */
  months: readonly TrendMonth[];
};

/** One cost account's total for the period and for the same months last year. */
export type CostLine = { code: string; name: string; now: bigint; then: bigint };

export type TrendMetric = "sales" | "momentum" | "food" | "labor" | "prime" | "margin";
export type TrendSource = { kind: "group"; groupId: string | null; metric: TrendMetric } | { kind: "account"; code: string };

export type Trend = {
  /** "worse" is worth addressing; "better" is going well. */
  direction: "worse" | "better";
  /** A short headline, e.g. "Labor at Lakeside is up 3.8 points". */
  title: string;
  /** One or two sentences with the numbers. */
  detail: string;
  /** The change in a few characters, e.g. "+3.8 pts" or "−3.1%". */
  change: string;
  /** What the change is worth over the period, for putting the biggest first. */
  amount: bigint;
  source: TrendSource;
};

/** A cost ratio (or the margin) must move at least 1 percentage point to count. */
export const RATIO_TREND_BPS = 100;
/** Sales falling 2% or more on last year count. */
export const SALES_DROP_BPS = 200;
/** A shop whose sales growth is 5 points away from the business's stands out. */
export const SHOP_SALES_GAP_BPS = 500;
/** The last 3 months growing 5 points slower (or faster) than the whole period. */
export const MOMENTUM_GAP_BPS = 500;
/** A cost line must grow 15% or more, and 10 points faster than sales... */
export const COST_LINE_GROWTH_BPS = 1500;
export const COST_LINE_FASTER_BPS = 1000;
/** ...and by at least $1,000, so small accounts don't fill the list. */
export const COST_LINE_MIN_CENTS = 100_000n;

const abs = (n: bigint) => (n < 0n ? -n : n);
const signedPct = (bps: number) => `${bps >= 0 ? "+" : "−"}${formatBps(Math.abs(bps))}`;
const pts = (bps: number) => `${(Math.abs(bps) / 100).toFixed(1)} points`;
const signedPts = (bps: number) => `${bps >= 0 ? "+" : "−"}${(Math.abs(bps) / 100).toFixed(1)} pts`;
/** A share of an amount in basis points, rounded down to the cent. */
const share = (amount: bigint, bps: number) => (amount * BigInt(Math.round(Math.abs(bps)))) / 10_000n;
const possessive = (name: string) => (name.endsWith("s") ? `${name}'` : `${name}'s`);

/** The middle value (the average of the two middle ones for an even count); null for none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const sum = (months: readonly TrendMonth[], side: "now" | "then", pick: (c: CostBreakdown) => bigint) =>
  months.reduce((total, m) => total + pick(m[side]), 0n);

// ─── Sales ───────────────────────────────────────────────────────────────────

/**
 * Sales against last year: the whole business when it moved 2% or more, a shop that fell
 * 2% or more or grew 5 points slower (or faster) than the business, and growth that
 * slowed down or picked up in the last 3 months.
 */
export function salesTrends(whole: TrendGroup, shops: readonly TrendGroup[], fmt: (cents: bigint) => string): Trend[] {
  const out: Trend[] = [];
  const growth = percentChange(whole.now.netSales, whole.then.netSales);
  const wholeName = shops.length > 0 ? "Sales" : `${possessive(whole.name)} sales`;
  if (growth !== null && Math.abs(growth) >= SALES_DROP_BPS) {
    const up = growth > 0;
    out.push({
      direction: up ? "better" : "worse",
      title: `${wholeName} ${up ? "grew" : "fell"} ${formatBps(Math.abs(growth))} on last year`,
      detail: `${fmt(whole.now.netSales)} against ${fmt(whole.then.netSales)} in the same months last year.`,
      change: signedPct(growth),
      amount: abs(whole.now.netSales - whole.then.netSales),
      source: { kind: "group", groupId: whole.id, metric: "sales" },
    });
  }

  for (const shop of shops) {
    const g = percentChange(shop.now.netSales, shop.then.netSales);
    if (g === null || growth === null) continue;
    const gap = g - growth;
    const said = `${fmt(shop.now.netSales)} against ${fmt(shop.then.netSales)} last year (${signedPct(g)}), while the business as a whole changed ${signedPct(growth)}.`;
    if (g <= -SALES_DROP_BPS || gap <= -SHOP_SALES_GAP_BPS) {
      out.push({
        direction: "worse",
        title: g < 0 ? `${possessive(shop.name)} sales fell ${formatBps(-g)} on last year` : `${possessive(shop.name)} sales are falling behind`,
        detail: said,
        change: signedPct(g),
        // The sales it would have had at the business's pace (or at least last year's).
        amount: share(shop.then.netSales, growth > 0 ? growth - g : -g),
        source: { kind: "group", groupId: shop.id, metric: "sales" },
      });
    } else if (gap >= SHOP_SALES_GAP_BPS && g > 0) {
      out.push({
        direction: "better",
        title: `${possessive(shop.name)} sales grew fastest`,
        detail: said,
        change: signedPct(g),
        amount: share(shop.then.netSales, gap),
        source: { kind: "group", groupId: shop.id, metric: "sales" },
      });
    }
  }

  for (const group of [whole, ...shops]) {
    const m = momentum(group, fmt);
    if (m) out.push(m);
  }
  return out;
}

/** The last 3 months against the whole period, both compared with last year. */
function momentum(group: TrendGroup, fmt: (cents: bigint) => string): Trend | null {
  if (group.months.length < 6) return null;
  const overall = percentChange(group.now.netSales, group.then.netSales);
  const last3 = group.months.slice(-3);
  const recentNow = sum(last3, "now", (c) => c.netSales);
  const recentThen = sum(last3, "then", (c) => c.netSales);
  const recent = percentChange(recentNow, recentThen);
  if (overall === null || recent === null || Math.abs(recent - overall) < MOMENTUM_GAP_BPS) return null;
  const slower = recent < overall;
  const who = group.id === null ? "Sales" : `${possessive(group.name)} sales`;
  const span = `${last3[0].label}–${last3[2].label}`;
  return {
    direction: slower ? "worse" : "better",
    title: slower ? `${who} growth slowed in the last 3 months` : `${who} picked up in the last 3 months`,
    detail: `${signedPct(recent)} on last year in ${span} (${fmt(recentNow)} against ${fmt(recentThen)}), against ${signedPct(overall)} over the whole period.`,
    change: `${signedPct(recent)} lately`,
    amount: share(recentThen, recent - overall),
    source: { kind: "group", groupId: group.id, metric: "momentum" },
  };
}

// ─── Cost ratios and margin ──────────────────────────────────────────────────

const ratioNames = { food: "Food cost", labor: "Labor", prime: "Prime cost", margin: "Net margin" } as const;
const ratioKeys: Record<keyof typeof ratioNames, keyof ShopRatios> = {
  food: "foodCostBps",
  labor: "laborBps",
  prime: "primeCostBps",
  margin: "netMarginBps",
};

/**
 * Food cost, labor and prime cost as a share of sales (and the net margin for the whole
 * business) against the same months last year. A move of 1 point or more counts; a shop
 * counts only when its move is 1 point or more away from the business's, so news that's
 * true of every shop is said once. Prime cost is said only when food and labor aren't.
 */
export function ratioTrends(whole: TrendGroup, shops: readonly TrendGroup[], fmt: (cents: bigint) => string): Trend[] {
  const out: Trend[] = [];
  const diffOf = (g: TrendGroup, key: keyof ShopRatios) => {
    const now = shopRatios(g.now)[key];
    const then = shopRatios(g.then)[key];
    return now === null || then === null ? null : { now, then, diff: now - then };
  };

  for (const group of [whole, ...shops]) {
    const isWhole = group === whole;
    const said = new Set<string>();
    const metrics: (keyof typeof ratioNames)[] = isWhole ? ["food", "labor", "prime", "margin"] : ["food", "labor", "prime"];
    for (const metric of metrics) {
      if (metric === "prime" && (said.has("food") || said.has("labor"))) continue;
      const key = ratioKeys[metric];
      const d = diffOf(group, key);
      if (!d || Math.abs(d.diff) < RATIO_TREND_BPS) continue;
      // A shop counts only when it moved differently from the middle shop: one shop's big
      // move would drag the business's own figure, making the others look unusual too.
      if (!isWhole && shops.length > 1) {
        const typical = median(shops.flatMap((s) => (diffOf(s, key) ? [diffOf(s, key)!.diff] : [])));
        if (typical !== null && Math.abs(d.diff - typical) < RATIO_TREND_BPS) continue;
      }
      said.add(metric);
      const upIsBad = metric !== "margin";
      const worse = d.diff > 0 === upIsBad;
      // In how many months it went the same way, to tell a steady trend from one bad month.
      const sameWay = group.months.filter((m) => {
        const now = shopRatios(m.now)[key];
        const then = shopRatios(m.then)[key];
        return now !== null && then !== null && (d.diff > 0 ? now > then : now < then);
      }).length;
      const compared = group.months.filter((m) => shopRatios(m.now)[key] !== null && shopRatios(m.then)[key] !== null).length;
      const name = ratioNames[metric];
      const at = isWhole && shops.length > 0 ? "" : ` at ${group.name}`;
      const steady = compared > 1 ? ` ${d.diff > 0 ? "Higher" : "Lower"} than last year in ${sameWay} of ${compared} months.` : "";
      const amount = share(group.now.netSales, d.diff);
      const worth =
        metric === "margin"
          ? ` That's about ${fmt(amount)} ${worse ? "less" : "more"} profit than last year's margin would have made.`
          : ` That's about ${fmt(amount)} ${worse ? "more" : "less"} than last year's rate would have cost.`;
      out.push({
        direction: worse ? "worse" : "better",
        title: `${name}${at} is ${d.diff > 0 ? "up" : "down"} ${pts(d.diff)}`,
        detail: `${formatBps(d.now)} of sales against ${formatBps(d.then)} in the same months last year.${steady}${worth}`,
        change: signedPts(d.diff),
        amount,
        source: { kind: "group", groupId: group.id, metric },
      });
    }
  }
  return out;
}

// ─── Cost lines ──────────────────────────────────────────────────────────────

/**
 * Cost accounts that grew much faster than sales (15% or more, 10 points faster than
 * sales, and by $1,000 or more), new costs of $1,000 or more, and accounts that fell 15%
 * or more by $1,000 or more. Pass the lines worth looking at: tools.ts leaves out food,
 * labor and franchise fees, which the ratios already cover.
 */
export function costLineTrends(lines: readonly CostLine[], salesGrowthBps: number | null, fmt: (cents: bigint) => string): Trend[] {
  const out: Trend[] = [];
  const salesText = salesGrowthBps === null ? "" : `, while sales changed ${signedPct(salesGrowthBps)}`;
  for (const line of lines) {
    const change = line.now - line.then;
    if (abs(change) < COST_LINE_MIN_CENTS) continue;
    const growth = percentChange(line.now, line.then);
    const source: TrendSource = { kind: "account", code: line.code };
    if (line.then <= 0n && change > 0n) {
      out.push({
        direction: "worse",
        title: `New cost: ${line.name}`,
        detail: `${fmt(line.now)} this period, against nothing in the same months last year.`,
        change: `+${fmt(change)}`,
        amount: change,
        source,
      });
    } else if (growth !== null && change > 0n && growth >= COST_LINE_GROWTH_BPS && growth - (salesGrowthBps ?? 0) >= COST_LINE_FASTER_BPS) {
      out.push({
        direction: "worse",
        title: `${line.name} is up ${formatBps(growth)}`,
        detail: `${fmt(line.now)} against ${fmt(line.then)} in the same months last year (${fmt(change)} more)${salesText}.`,
        change: signedPct(growth),
        amount: change,
        source,
      });
    } else if (growth !== null && change < 0n && growth <= -COST_LINE_GROWTH_BPS) {
      out.push({
        direction: "better",
        title: `${line.name} is down ${formatBps(-growth)}`,
        detail: `${fmt(line.now)} against ${fmt(line.then)} in the same months last year (${fmt(-change)} less).`,
        change: signedPct(growth),
        amount: -change,
        source,
      });
    }
  }
  return out;
}

// ─── Putting it together ─────────────────────────────────────────────────────

/** Everything worth addressing first (biggest amount first), then what's going well. */
export function sortTrends(trends: readonly Trend[]): Trend[] {
  const rank = (t: Trend) => (t.direction === "worse" ? 0 : 1);
  return [...trends].sort((a, b) => rank(a) - rank(b) || (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
}

export function findTrends(
  input: { whole: TrendGroup; shops: readonly TrendGroup[]; lines: readonly CostLine[] },
  fmt: (cents: bigint) => string,
): Trend[] {
  const growth = percentChange(input.whole.now.netSales, input.whole.then.netSales);
  return sortTrends([
    ...salesTrends(input.whole, input.shops, fmt),
    ...ratioTrends(input.whole, input.shops, fmt),
    ...costLineTrends(input.lines, growth, fmt),
  ]);
}

/** One or two sentences: what's getting worse, then what's going well (three of each at most). */
export function trendsAnswer(trends: readonly Trend[], label: string): string {
  const worse = trends.filter((t) => t.direction === "worse");
  const better = trends.filter((t) => t.direction === "better");
  if (trends.length === 0) {
    return `Compared with the same months last year, nothing has moved much in ${label.replace(/^(Last|This) /, (w) => w.toLowerCase())}: sales, food cost, labor and the other costs are all close to last year.`;
  }
  const list = (items: readonly Trend[]) => {
    // Our own words go lower case mid-sentence; shop and account names keep their capitals.
    const lower = (title: string) => (/^(?:Labor|Food cost|Prime cost|Net margin|Sales|New cost)\b/.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : title);
    const names = items.slice(0, 3).map((t) => lower(t.title));
    const more = items.length > 3 ? `, and ${items.length - 3} more` : "";
    return names.join("; ") + more;
  };
  // "Last 12 months" reads better in a sentence as "last 12 months"; month names keep their capital.
  const period = label.replace(/^(Last|This) /, (w) => w.toLowerCase());
  const parts = [`Compared with the same months last year (${period}):`];
  parts.push(worse.length > 0 ? `worth addressing: ${list(worse)}.` : "nothing is getting worse.");
  if (better.length > 0) parts.push(`Going well: ${list(better)}.`);
  return parts.join(" ");
}
