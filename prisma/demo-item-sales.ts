// Demo menu item sales (pure): each shop-day's net sales shared out over the demo's menu, so theoretical vs actual
// usage has something to show. Not money: nothing here touches the books. Same input → same output.

export type DemoMenuItem = { posItemId: string; name: string; recipe: string | null; priceCents: bigint; shareBp: number };

/** The menu as the demo POS names it; `recipe` is the demo recipe's key (null: not food). Shares add up to 100%. */
export const demoMenu: DemoMenuItem[] = [
  { posItemId: "demo-single-cone", name: "Single Cone", recipe: "single", priceCents: 425n, shareBp: 3800 },
  { posItemId: "demo-double-waffle", name: "Double Waffle Cone", recipe: "double", priceCents: 675n, shareBp: 2900 },
  { posItemId: "demo-hot-fudge", name: "Hot Fudge Sundae", recipe: "sundae", priceCents: 750n, shareBp: 2000 },
  { posItemId: "demo-kids-cup", name: "Kids Cup", recipe: "kids", priceCents: 350n, shareBp: 1000 },
  { posItemId: "demo-water", name: "Bottled Water", recipe: null, priceCents: 200n, shareBp: 300 },
];

/** The days item sales are made for: between the demo's October and November counts. */
export const DEMO_ITEM_SALES_FROM = "2026-11-01";
export const DEMO_ITEM_SALES_TO = "2026-11-30";

/** One shop-day: each item's quantity is its share of the day's net sales at its price, whole portions. */
export function demoItemSales(netSalesCents: bigint): { posItemId: string; name: string; quantityMilli: bigint; netCents: bigint }[] {
  if (netSalesCents <= 0n) return [];
  return demoMenu
    .map((m) => {
      const qty = (netSalesCents * BigInt(m.shareBp) + (m.priceCents * 10_000n) / 2n) / (m.priceCents * 10_000n);
      return { posItemId: m.posItemId, name: m.name, quantityMilli: qty * 1000n, netCents: qty * m.priceCents };
    })
    .filter((s) => s.quantityMilli > 0n);
}
