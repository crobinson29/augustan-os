/**
 * Comparing shops side by side: the numbers for a table (one column per shop) and a
 * sentence naming who did best and where they differ most. Pure functions (no database),
 * tested in tests/shop-compare.test.ts.
 */
import { formatBps, shopRatios, type CostBreakdown, type ShopRatios } from "./calculators";
import { signedBps, type Variance } from "./budgets";

export type ShopNumbers = {
  name: string;
  costs: CostBreakdown;
  /** Net profit against budget, when there is a budget for the period. */
  budget?: Variance | null;
};

export type CompareCell = { value: string; tone?: "good" | "bad" };
export type CompareRowKey = "sales" | "profit" | "margin" | "food" | "labor" | "prime" | "fees" | "budget";
export type CompareTable = {
  columns: string[];
  rows: { key: CompareRowKey; label: string; cells: CompareCell[] }[];
};

type RatioKey = "foodCostBps" | "laborBps" | "primeCostBps" | "franchiseFeesBps";

/** Cost ratios compared in the sentence, with how each is named. */
const gapMetrics: { key: RatioKey; name: string }[] = [
  { key: "foodCostBps", name: "food cost" },
  { key: "laborBps", name: "labor" },
  { key: "franchiseFeesBps", name: "franchise fees" },
];

/**
 * The comparison table and its sentence. In each cost row the highest shop is marked
 * red when it is at least a point above the lowest; franchise fees are a fixed % by
 * contract, so there the lowest is marked when it is 0.1 points below the highest (a fee
 * may be missing).
 */
export function compareShops(
  shops: readonly ShopNumbers[],
  periodLabel: string,
  fmt: (cents: bigint) => string,
): { answer: string; table: CompareTable } {
  const ratios = shops.map((s) => shopRatios(s.costs));
  const pct = (bps: number | null) => (bps === null ? "–" : formatBps(bps));

  /** Marks the cell that stands out in a ratio row. */
  const ratioRow = (key: RatioKey, label: string, rowKey: CompareRowKey, pick: "highest" | "lowest", minSpread: number) => {
    const values = ratios.map((r) => r[key]);
    const known = values.filter((v): v is number => v !== null);
    const spread = known.length > 1 ? Math.max(...known) - Math.min(...known) : 0;
    const target = pick === "highest" ? Math.max(...known) : Math.min(...known);
    return {
      key: rowKey,
      label,
      cells: values.map((v) => ({ value: pct(v), ...(v !== null && spread >= minSpread && v === target ? { tone: "bad" as const } : {}) })),
    };
  };

  const rows: CompareTable["rows"] = [
    { key: "sales", label: "Net sales", cells: shops.map((s) => ({ value: fmt(s.costs.netSales) })) },
    {
      key: "profit",
      label: "Net profit",
      cells: shops.map((s) => ({ value: fmt(s.costs.netProfit), ...(s.costs.netProfit < 0n ? { tone: "bad" as const } : {}) })),
    },
    { key: "margin", label: "Margin", cells: ratios.map((r) => ({ value: pct(r.netMarginBps) })) },
    ratioRow("foodCostBps", "Food cost", "food", "highest", 100),
    ratioRow("laborBps", "Labor", "labor", "highest", 100),
    ratioRow("primeCostBps", "Prime cost", "prime", "highest", 100),
    ratioRow("franchiseFeesBps", "Franchise fees", "fees", "lowest", 10),
  ];
  if (shops.some((s) => s.budget)) {
    rows.push({
      key: "budget",
      label: "Net profit vs budget",
      cells: shops.map((s) => {
        const v = s.budget;
        if (!v || (v.budget === 0n && v.actual === 0n)) return { value: "–" };
        const money = v.difference > 0n ? `+${fmt(v.difference)}` : fmt(v.difference);
        const tone = v.favorable === true ? "good" : v.favorable === false ? "bad" : undefined;
        return { value: v.differenceBps === null ? money : `${money} (${signedBps(v.differenceBps)})`, ...(tone ? { tone } : {}) };
      }),
    });
  }

  return { answer: compareSentence(shops, ratios, periodLabel, fmt), table: { columns: shops.map((s) => s.name), rows } };
}

function compareSentence(
  shops: readonly ShopNumbers[],
  ratios: readonly ShopRatios[],
  periodLabel: string,
  fmt: (cents: bigint) => string,
): string {
  const selling = shops.map((s, i) => ({ s, r: ratios[i] })).filter((x) => x.s.costs.netSales > 0n);
  if (selling.length === 0) return `None of these shops had sales recorded in ${periodLabel}.`;

  const result = (x: (typeof selling)[number], withSales: boolean) => {
    const p = x.s.costs.netProfit;
    const made = p >= 0n ? `made ${fmt(p)}` : `lost ${fmt(-p)}`;
    const margin = x.r.netMarginBps === null ? "" : ` (${formatBps(x.r.netMarginBps)} margin)`;
    return `${x.s.name} ${made}${withSales ? ` on ${fmt(x.s.costs.netSales)} of sales` : ""}${margin}`;
  };

  let first: string;
  if (shops.length === 2 && selling.length === 2) {
    first = `In ${periodLabel}, ${result(selling[0], true)} and ${result(selling[1], true)}.`;
  } else {
    const byProfit = [...selling].sort((a, b) => (b.s.costs.netProfit > a.s.costs.netProfit ? 1 : b.s.costs.netProfit < a.s.costs.netProfit ? -1 : 0));
    const best = byProfit[0];
    const worst = byProfit.at(-1)!;
    first =
      best === worst
        ? `In ${periodLabel}, ${result(best, true)}.`
        : `In ${periodLabel}, ${result(best, false)}, the most, and ${result(worst, false)}, the least.`;
    const silent = shops.filter((s) => s.costs.netSales <= 0n).map((s) => s.name);
    if (silent.length > 0) first += ` No sales were recorded for ${silent.join(" and ")}.`;
  }
  if (selling.length < 2) return first;

  // Where the shops differ most, in percentage points.
  let gap: { name: string; high: (typeof selling)[number]; low: (typeof selling)[number]; key: RatioKey; spread: number } | null = null;
  for (const m of gapMetrics) {
    const known = selling.filter((x) => x.r[m.key] !== null);
    if (known.length < 2) continue;
    const sorted = [...known].sort((a, b) => a.r[m.key]! - b.r[m.key]!);
    const spread = sorted.at(-1)!.r[m.key]! - sorted[0].r[m.key]!;
    if (!gap || spread > gap.spread) gap = { name: m.name, high: sorted.at(-1)!, low: sorted[0], key: m.key, spread };
  }
  if (!gap || gap.spread < 100) return `${first} Their food cost, labor and franchise fees are within a point of each other.`;
  return `${first} The biggest difference is ${gap.name}: ${gap.high.s.name} ${formatBps(gap.high.r[gap.key]!)} against ${gap.low.s.name} ${formatBps(gap.low.r[gap.key]!)}.`;
}
