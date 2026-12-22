import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { lineValue, showQuantity, wasteByShop } from "@/modules/inventory/inventory";
import { movementAction, undoMovementAction } from "../actions";
import { card, EntitySwitch, InventoryTabs, Notices, one, pickEntity, primary } from "../shared";

const reasons = ["Spoiled", "Expired", "Dropped or spilled", "Made wrong", "Melted", "Staff meal", "Free to a customer"];

export default function Page({ searchParams }: PageProps<"/inventory/movements">) {
  return (
    <>
      <PageHeader title="Inventory & recipes" description="Waste & transfers: what was thrown out at each shop, and stock moved between shops." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Movements searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Movements({ searchParams }: { searchParams: PageProps<"/inventory/movements">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const n = new Date();
  const monthStart = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1));
  const since = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 2, 1));
  const [rows, shops, items] = await Promise.all([
    db.inventoryMovement.findMany({
      where: { entityId: entity.id, date: { gte: since } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 300,
      include: {
        item: { select: { name: true, countUnit: true } },
        location: { select: { name: true } },
        toLocation: { select: { name: true } },
      },
    }),
    db.location.findMany({ where: { entityId: entity.id, archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    db.inventoryItem.findMany({ where: { entityId: entity.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, countUnit: true, accountId: true } }),
  ]);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const thisMonth = wasteByShop(rows.filter((r) => r.date >= monthStart));
  const canEdit = hasRole(role, "MEMBER");
  const isAdmin = hasRole(role, "ADMIN");

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InventoryTabs active="movements" entity={entity.id} />
        <EntitySwitch entities={entities} current={entity.id} path="/inventory/movements" />
      </div>
      <Notices error={one(params.error)} done={one(params.done)} />

      <section className={`grid gap-3 p-4 sm:grid-cols-4 ${card}`}>
        <h2 className="text-sm font-semibold sm:col-span-4">Waste this month, at the cost of the day</h2>
        {shops.map((s) => (
          <div key={s.id}>
            <span className="block text-xs text-zinc-500">{s.name}</span>
            <span className="text-lg font-semibold tabular-nums">{fmt(thisMonth.get(s.id) ?? 0n)}</span>
          </div>
        ))}
      </section>

      {canEdit && items.length > 0 && shops.length > 0 ? (
        <section className={`p-4 ${card}`}>
          <h2 className="mb-2 font-semibold">Log waste or a transfer</h2>
          <form action={movementAction} className="grid gap-3 text-sm sm:grid-cols-3">
            <input type="hidden" name="entityId" value={entity.id} />
            <fieldset className="flex items-end gap-4 sm:col-span-3">
              <label className="flex items-center gap-2"><input type="radio" name="kind" value="WASTE" defaultChecked /> Waste</label>
              <label className="flex items-center gap-2"><input type="radio" name="kind" value="TRANSFER" disabled={shops.length < 2} /> Moved to another shop</label>
            </fieldset>
            <label>
              <span className="font-medium">Date</span>
              <input type="date" name="date" required defaultValue={toDateInput(n)} className={inputClass} />
            </label>
            <label>
              <span className="font-medium">Item</span>
              <select name="itemId" required className={inputClass}>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>{i.name} ({i.countUnit})</option>
                ))}
              </select>
            </label>
            <label>
              <span className="font-medium">How much (in the item&apos;s unit)</span>
              <input name="quantity" required inputMode="decimal" placeholder="e.g. 1.5" className={inputClass} />
            </label>
            <label>
              <span className="font-medium">Shop (where it was wasted, or left)</span>
              <select name="from" required className={inputClass}>
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="font-medium">Moved to (transfers only)</span>
              <select name="to" defaultValue="" className={inputClass}>
                <option value="">—</option>
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="font-medium">Reason (optional)</span>
              <input name="reason" list="waste-reasons" maxLength={200} className={inputClass} />
              <datalist id="waste-reasons">
                {reasons.map((r) => <option key={r} value={r} />)}
              </datalist>
            </label>
            <div className="sm:col-span-3"><button className={primary}>Save</button></div>
            <p className="text-xs text-zinc-500 sm:col-span-3">
              Waste doesn&apos;t change the books: the next count already shows it as usage, and the count page says how much of it was logged waste.
              A transfer moves the item&apos;s cost (today&apos;s cost) from one shop to the other on its cost account, so each shop&apos;s usage stays right.
            </p>
          </form>
        </section>
      ) : null}

      <section className={`overflow-x-auto ${card}`}>
        <table className="w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Date</th>
              <th className="py-2 pr-4 text-left font-medium">What</th>
              <th className="py-2 pr-4 text-left font-medium">Item</th>
              <th className="py-2 pr-4 text-right font-medium">Amount</th>
              <th className="py-2 pr-4 text-right font-medium">Value</th>
              <th className="py-2 pr-4" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-zinc-500">Nothing logged in the last three months.</td></tr>
            ) : null}
            {rows.map((r) => (
              <tr key={r.id} className={`border-t border-zinc-100 dark:border-zinc-900 ${r.undoneAt ? "text-zinc-400 line-through" : ""}`}>
                <td className="px-4 py-2 tabular-nums">{toDateInput(r.date)}</td>
                <td className="py-2 pr-4">
                  {r.kind === "WASTE" ? `Waste at ${r.location.name}` : `${r.location.name} → ${r.toLocation?.name ?? ""}`}
                  {r.reason ? <span className="block text-xs text-zinc-500">{r.reason}</span> : null}
                </td>
                <td className="py-2 pr-4">{r.item.name}</td>
                <td className="py-2 pr-4 text-right tabular-nums">{showQuantity(r.quantityMilli)} {r.item.countUnit}</td>
                <td className="py-2 pr-4 text-right tabular-nums">
                  {r.entryId ? <Link href={`/transactions/${r.entryId}`} className="underline">{fmt(lineValue(r.quantityMilli, r.unitCost))}</Link> : fmt(lineValue(r.quantityMilli, r.unitCost))}
                </td>
                <td className="py-2 pr-4 text-right">
                  {!r.undoneAt && canEdit && (r.kind === "WASTE" || isAdmin) ? (
                    <form action={undoMovementAction}>
                      <input type="hidden" name="entityId" value={entity.id} />
                      <input type="hidden" name="id" value={r.id} />
                      <button className="text-xs underline">Undo</button>
                    </form>
                  ) : r.undoneAt ? <span className="text-xs no-underline">undone</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
