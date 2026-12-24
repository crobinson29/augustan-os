import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatBps } from "@/modules/finance/calculators";
import { formatEntryNumber, toDateInput } from "@/modules/finance/journal";
import { ledgerHref } from "../../../reports/report-parts";
import { belowPar, countValue, lineValue, showQuantity } from "@/modules/inventory/inventory";
import { costAccounts, usageSincePrevious } from "@/modules/inventory/inventory-data";
import { deleteCountAction, reopenCountAction, saveCountAction } from "../../actions";
import { card, Notices, one, primary } from "../../shared";
import { UsageReport } from "./usage-report";

export default function Page({ params, searchParams }: PageProps<"/inventory/counts/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <Count params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Count({ params, searchParams }: { params: PageProps<"/inventory/counts/[id]">["params"]; searchParams: PageProps<"/inventory/counts/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const count = await db.inventoryCount.findFirst({
    where: { id, entity: { organizationId: organization.id } },
    include: { lines: true, location: { select: { name: true } }, entity: { select: { currency: true } } },
  });
  if (!count) notFound();
  const draft = count.status === "DRAFT";
  const [items, accounts, entry, usage] = await Promise.all([
    db.inventoryItem.findMany({
      where: { entityId: count.entityId, OR: [{ archivedAt: null }, { id: { in: count.lines.map((l) => l.itemId) } }] },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    costAccounts(count.entityId),
    count.entryId ? db.journalEntry.findUnique({ where: { id: count.entryId }, select: { id: true, number: true } }) : null,
    usageSincePrevious(count),
  ]);
  const lineByItem = new Map(count.lines.map((l) => [l.itemId, l]));
  const fmt = (c: bigint) => formatMoney(money(c, count.entity.currency));
  const canEdit = hasRole(role, "MEMBER");
  const day = toDateInput(count.date);
  const total = countValue(count.lines);
  const short = new Map(belowPar(items, new Map(count.lines.map((l) => [l.itemId, l.quantityMilli]))).map((s) => [s.id, s.short]));
  const categories = [...new Set(items.map((i) => i.category ?? "Other"))];
  const food = accounts.find((a) => a.code === "5000") ?? accounts[0];

  return (
    <>
      <PageHeader title={`Count · ${count.location.name} · ${day}`} description={draft ? "Draft: type what's on hand in each item's count unit, then save." : `Finished. Worth ${fmt(count.value ?? total)}.`} />
      <div className="mt-6 flex flex-col gap-4">
        <Link href={`/inventory/counts?entity=${count.entityId}`} className="text-sm underline">‹ Counts</Link>
        <Notices error={one(query.error)} done={one(query.done)} />

        {usage ? (
          <section className={`grid gap-3 p-4 text-sm sm:grid-cols-4 ${card}`}>
            <div><span className="block text-xs text-zinc-500">On hand {toDateInput(usage.previous.date)}</span><span className="text-lg font-semibold tabular-nums">{fmt(usage.previous.value ?? 0n)}</span></div>
            <div>
              <span className="block text-xs text-zinc-500">+ Bought since</span>
              <span className="text-lg font-semibold tabular-nums">{fmt(usage.purchases)}</span>
            </div>
            <div><span className="block text-xs text-zinc-500">− On hand now</span><span className="text-lg font-semibold tabular-nums">{fmt(count.value ?? 0n)}</span></div>
            <div>
              <span className="block text-xs text-zinc-500">= Used{usage.costBp !== null ? ", share of sales" : ""}</span>
              <span className="text-lg font-semibold tabular-nums">{fmt(usage.usage)}{usage.costBp !== null ? ` · ${formatBps(usage.costBp)}` : ""}</span>
            </div>
            <p className="text-xs text-zinc-500 sm:col-span-4">
              Bought = what was charged to the items&apos; cost accounts at this shop after the last count, through this one; sales = the shop&apos;s net sales over the same days ({fmt(usage.sales)}).
              {usage.accounts.length === 0 ? " No item has a cost account yet, so nothing counts as bought." : null}
              {usage.waste > 0n ? <> Of what was used, {fmt(usage.waste)} was logged as waste (<Link href={`/inventory/movements?entity=${count.entityId}`} className="underline">Waste &amp; transfers</Link>).</> : null}
            </p>
          </section>
        ) : !draft ? (
          <p className="text-sm text-zinc-500">The next finished count at this shop will show what was used in between.</p>
        ) : null}
        {usage && !draft ? <UsageReport organizationId={organization.id} countId={count.id} entityId={count.entityId} currency={count.entity.currency} /> : null}

        <form action={saveCountAction} className="flex flex-col gap-4">
          <input type="hidden" name="id" value={count.id} />
          <section className={`overflow-x-auto ${card}`}>
            <table className="w-full text-sm">
              <thead className="text-xs text-zinc-500">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Item</th>
                  <th className="py-2 pr-4 text-left font-medium">On hand</th>
                  <th className="py-2 pr-4 text-right font-medium">Cost each</th>
                  <th className="py-2 pr-4 text-right font-medium">Value</th>
                  <th className="py-2 pr-4 text-right font-medium">Below par by</th>
                </tr>
              </thead>
              {categories.map((cat) => (
                <tbody key={cat}>
                  <tr><th colSpan={5} className="bg-zinc-50 px-4 py-1.5 text-left text-xs font-semibold text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">{cat}</th></tr>
                  {items.filter((i) => (i.category ?? "Other") === cat).map((i) => {
                    const l = lineByItem.get(i.id);
                    const cost = l?.unitCost ?? i.unitCost;
                    return (
                      <tr key={i.id} className="border-t border-zinc-100 dark:border-zinc-900">
                        <td className="px-4 py-2">{i.name}</td>
                        <td className="py-2 pr-4">
                          {draft && canEdit ? (
                            <span className="flex items-center gap-2">
                              <input name={`qty_${i.id}`} inputMode="decimal" defaultValue={l ? showQuantity(l.quantityMilli) : ""} aria-label={`${i.name} on hand`} className={`${inputClass} mt-0 w-24`} />
                              <span className="text-zinc-500">{i.countUnit}</span>
                            </span>
                          ) : l ? `${showQuantity(l.quantityMilli)} ${i.countUnit}` : "–"}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">{fmt(cost)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{l ? fmt(lineValue(l.quantityMilli, l.unitCost)) : "–"}</td>
                        <td className="py-2 pr-4 text-right tabular-nums text-warn">{l && short.has(i.id) ? `${showQuantity(short.get(i.id)!)} ${i.countUnit}` : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
              <tfoot>
                <tr className="border-t border-zinc-200 font-medium dark:border-zinc-800">
                  <td className="px-4 py-2" colSpan={3}>Total (as last saved)</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{fmt(total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </section>
          {draft && canEdit ? (
            <div className={`flex flex-wrap items-end gap-4 p-4 text-sm ${card}`}>
              <button name="intent" value="save" className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">Save</button>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="record" defaultChecked />
                Record the change in stock value in the books, against
              </label>
              <select name="costAccountId" defaultValue={food?.id} aria-label="Cost account" className={`${inputClass} mt-0 w-auto`}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select>
              <button name="intent" value="finish" className={primary}>Save and finish</button>
              <p className="w-full text-xs text-zinc-500">
                Finishing sets the books&apos; inventory (account 1300) for {count.location.name} to the counted value on {day}: more stock than before lowers that
                month&apos;s costs, less raises them. Counts are finished in date order.
              </p>
            </div>
          ) : null}
        </form>

        {draft && canEdit ? (
          <form action={deleteCountAction}>
            <input type="hidden" name="id" value={count.id} />
            <button className="text-sm text-bad underline">Delete this draft count</button>
          </form>
        ) : null}
        {!draft ? (
          <div className="flex flex-wrap items-center gap-4 text-sm">
            {entry ? (
              <>
                <Link href={`/transactions/${entry.id}`} className="underline">Entry {formatEntryNumber(entry.number)}</Link>
                <Link href={ledgerHref({ scope: count.entityId, entity: count.entityId, code: "1300", from: day, to: day, location: count.locationId })} className="underline">Inventory ledger</Link>
              </>
            ) : <span className="text-zinc-500">Not recorded in the books.</span>}
            {hasRole(role, "ADMIN") ? (
              <form action={reopenCountAction}>
                <input type="hidden" name="id" value={count.id} />
                <button className="underline">Reopen{entry ? " (reverses its entry)" : ""}</button>
              </form>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
