import Link from "next/link";
import { formatMoney, money } from "@/lib/money";
import { formatBps } from "@/modules/finance/calculators";
import { showQuantity } from "@/modules/inventory/inventory";
import { countUsageReport } from "@/modules/inventory/theoretical-data";
import { card } from "../../shared";

const signed = (c: bigint, fmt: (c: bigint) => string) => (c > 0n ? `+${fmt(c)}` : c < 0n ? `−${fmt(-c)}` : fmt(0n));
const signedQty = (m: bigint) => (m > 0n ? `+${showQuantity(m)}` : m < 0n ? `−${showQuantity(-m)}` : "0");

/** "Theoretical vs actual" on a finished count: what the items sold should have used, against what was used. */
export async function UsageReport({ organizationId, countId, entityId, currency }: { organizationId: string; countId: string; entityId: string; currency: string }) {
  const r = await countUsageReport(organizationId, countId);
  if (!r || r.kind !== "report") return null;
  const fmt = (c: bigint) => formatMoney(money(c, currency));
  const menuHref = `/inventory/menu?${new URLSearchParams({ entity: entityId })}`;

  if (r.salesDays === 0) {
    return (
      <section className={`p-4 text-sm ${card}`}>
        <h2 className="font-semibold">Theoretical vs actual</h2>
        <p className="mt-1 text-muted">
          No menu item sales from the POS between the counts, so there&apos;s nothing to compare yet: that&apos;s missing data, not zero usage. Fetch or
          import them on <Link href={menuHref} className="underline">Menu items</Link>.
        </p>
      </section>
    );
  }
  const s = r.summary;
  const bad = r.summary.variance !== null && r.summary.variance > 0n;
  return (
    <section className={`flex flex-col gap-3 p-4 text-sm ${card}`}>
      <h2 className="font-semibold">Theoretical vs actual</h2>
      {r.salesDays < r.periodDays ? (
        <p className="rounded-md bg-warn-soft px-3 py-2 text-warn">
          Incomplete: item sales cover {r.salesDays} of the {r.periodDays} days between the counts, so the theoretical figure is too low. Fetch or import the
          missing days on <Link href={menuHref} className="underline">Menu items</Link>.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <span className="block text-xs text-zinc-500">Should have used (recipes × items sold)</span>
          <span className="text-lg font-semibold tabular-nums">{fmt(r.theoreticalCents)}{s.theoreticalBp !== null ? ` · ${formatBps(s.theoreticalBp)}` : ""}</span>
        </div>
        <div>
          <span className="block text-xs text-zinc-500">Used (counts and purchases)</span>
          <span className="text-lg font-semibold tabular-nums">{fmt(r.actualCents)}{s.actualBp !== null ? ` · ${formatBps(s.actualBp)}` : ""}</span>
        </div>
        <div>
          <span className="block text-xs text-zinc-500">Not explained by recipes</span>
          <span className={`text-lg font-semibold tabular-nums ${bad ? "text-bad" : "text-good"}`}>
            {s.variance === null ? "–" : signed(s.variance, fmt)}{s.varianceBp !== null ? ` · ${formatBps(s.varianceBp)} of sales` : ""}
          </span>
        </div>
      </div>
      <p className="text-xs text-zinc-500">
        {r.linked} menu item{r.linked === 1 ? "" : "s"} linked to recipes{r.ignored ? `, ${r.ignored} marked not food` : ""}. A positive difference is waste,
        bigger portions, theft, items given away or bought items missing from recipes; logged waste was {fmt(r.waste)}. Recipe costs are this count&apos;s item costs.
      </p>
      {r.unlinked.length > 0 ? (
        <p className="rounded-md bg-warn-soft px-3 py-2 text-warn">
          {r.unlinked.length} item{r.unlinked.length === 1 ? "" : "s"} sold aren&apos;t linked to a recipe yet ({r.unlinked.slice(0, 4).map((u) => u.name).join(", ")}
          {r.unlinked.length > 4 ? ", …" : ""}), so they aren&apos;t in the theoretical figure. <Link href={menuHref} className="underline">Link them</Link>.
        </p>
      ) : null}
      {r.rows.length > 0 ? (
        <table className="w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-2 text-left font-medium">Item</th>
              <th className="py-2 text-right font-medium">Should have used</th>
              {r.knowDeliveries ? (
                <>
                  <th className="py-2 text-right font-medium">Used</th>
                  <th className="py-2 text-right font-medium">Difference</th>
                  <th className="py-2 text-right font-medium">Difference worth</th>
                </>
              ) : (
                <th className="py-2 text-right font-medium">Worth</th>
              )}
              <th className="py-2 text-right font-medium">Logged waste</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row) => (
              <tr key={row.itemId} className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="py-2">{row.name}</td>
                <td className="py-2 text-right tabular-nums">{showQuantity(row.theoretical)} {row.countUnit}</td>
                {r.knowDeliveries ? (
                  <>
                    <td className="py-2 text-right tabular-nums">{row.actual === null ? "not counted" : `${showQuantity(row.actual)} ${row.countUnit}`}</td>
                    <td className={`py-2 text-right tabular-nums ${row.variance !== null && row.variance > 0n ? "text-bad" : ""}`}>{row.variance === null ? "–" : signedQty(row.variance)}</td>
                    <td className={`py-2 text-right tabular-nums ${row.varianceCents !== null && row.varianceCents > 0n ? "text-bad" : ""}`}>{row.varianceCents === null ? "–" : signed(row.varianceCents, fmt)}</td>
                  </>
                ) : (
                  <td className="py-2 text-right tabular-nums">{fmt(row.theoreticalCents)}</td>
                )}
                <td className="py-2 text-right tabular-nums">{row.waste ? showQuantity(row.waste) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {!r.knowDeliveries ? (
        <p className="text-xs text-zinc-500">
          &quot;Used&quot; per item needs deliveries received on purchase orders (Purchasing → Receive); none were between these counts, so the table shows
          only what each item should have used; the dollar comparison above still holds. Deliveries bought another way are in the books but not by quantity.
        </p>
      ) : (
        <p className="text-xs text-zinc-500">Used per item = start count + received on purchase orders + transfers in − transfers out − this count.</p>
      )}
    </section>
  );
}
