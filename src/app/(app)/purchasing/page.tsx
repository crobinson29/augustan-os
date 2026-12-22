import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { InventoryTabs } from "../inventory/shared";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { formatPoNumber, poTotal } from "@/modules/purchasing/purchasing";
import { card, EntitySwitch, Notices, one, pickEntity, primary } from "../inventory/shared";
import { fromParAction } from "./actions";

const filters = [
  { key: "open", label: "Open", where: ["DRAFT", "SENT", "PARTIAL"] },
  { key: "received", label: "Received", where: ["RECEIVED"] },
  { key: "cancelled", label: "Cancelled", where: ["CANCELLED"] },
  { key: "all", label: "All", where: ["DRAFT", "SENT", "PARTIAL", "RECEIVED", "CANCELLED"] },
] as const;
const statusWords = { DRAFT: "Draft", SENT: "Sent", PARTIAL: "Partly received", RECEIVED: "Received", CANCELLED: "Cancelled" } as const;

export default function Page({ searchParams }: PageProps<"/purchasing">) {
  return (
    <>
      <PageHeader title="Purchasing" description="Orders to vendors: what to order, what's on its way, and what arrived." />
      <div className="mt-4">
        <InventoryTabs active="purchasing" />
      </div>
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Orders searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Orders({ searchParams }: { searchParams: PageProps<"/purchasing">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const filter = filters.find((f) => f.key === one(params.status)) ?? filters[0];
  const [orders, shops] = await Promise.all([
    db.purchaseOrder.findMany({
      where: { entityId: entity.id, status: { in: [...filter.where] } },
      orderBy: [{ orderDate: "desc" }, { number: "desc" }],
      take: 300,
      include: { contact: { select: { name: true } }, location: { select: { name: true } }, lines: { select: { quantityMilli: true, unitCost: true } }, bill: { select: { id: true, status: true } } },
    }),
    db.location.findMany({ where: { entityId: entity.id, archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
  ]);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const canEdit = hasRole(role, "MEMBER");

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Show" className="flex flex-wrap gap-2 text-sm">
          {filters.map((f) => (
            <Link
              key={f.key}
              href={`/purchasing?entity=${entity.id}&status=${f.key}`}
              aria-current={f.key === filter.key ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${f.key === filter.key ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
            >
              {f.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <EntitySwitch entities={entities} current={entity.id} path="/purchasing" />
          {canEdit ? <Link href={`/purchasing/new?entity=${entity.id}`} className={primary}>New order</Link> : null}
        </div>
      </div>
      <Notices error={one(params.error)} done={one(params.done)} />
      {canEdit && shops.length > 0 ? (
        <form action={fromParAction} className={`flex flex-wrap items-end gap-3 p-4 text-sm ${card}`}>
          <input type="hidden" name="entityId" value={entity.id} />
          <label>
            <span className="font-medium">Order what&apos;s below par at</span>
            <select name="locationId" className={inputClass}>
              {shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <button className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">Make draft orders</button>
          <p className="w-full text-xs text-zinc-500">
            Uses the shop&apos;s latest finished count and each item&apos;s par and usual vendor (set on <Link href={`/inventory?entity=${entity.id}`} className="underline">Inventory</Link>): one draft per vendor, rounded up to whole units.
          </p>
        </form>
      ) : null}
      <section className={`overflow-x-auto ${card}`}>
        <table className="w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Order</th>
              <th className="py-2 pr-4 text-left font-medium">Vendor</th>
              <th className="py-2 pr-4 text-left font-medium">Shop</th>
              <th className="py-2 pr-4 text-left font-medium">Ordered</th>
              <th className="py-2 pr-4 text-left font-medium">Expected</th>
              <th className="py-2 pr-4 text-left font-medium">Status</th>
              <th className="py-2 pr-4 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-3 text-zinc-500">No orders here.</td></tr>
            ) : (
              orders.map((o) => (
                <tr key={o.id} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-2"><Link href={`/purchasing/${o.id}`} className="underline">{formatPoNumber(o.number)}</Link></td>
                  <td className="py-2 pr-4">{o.contact.name}</td>
                  <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">{o.location?.name ?? "–"}</td>
                  <td className="py-2 pr-4 tabular-nums">{toDateInput(o.orderDate)}</td>
                  <td className="py-2 pr-4 tabular-nums">{o.expectedDate ? toDateInput(o.expectedDate) : "–"}</td>
                  <td className="py-2 pr-4">
                    {statusWords[o.status]}
                    {o.bill ? <> · <Link href={`/bills/${o.bill.id}`} className="underline">bill</Link></> : null}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">{fmt(poTotal(o.lines))}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
