import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { isCashAccount } from "@/modules/finance/reports";
import { PAYABLE_CODE } from "@/modules/operations/invoices";
import { createRecurringAction, deleteRecurringAction, pauseRecurringAction, runRecurringAction } from "./actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const button = "rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90";

export default function Page({ searchParams }: PageProps<"/bills/recurring">) {
  return (
    <>
      <PageHeader title="Recurring bills" description="Bills that come every month for the same amount, like rent or insurance." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Recurring searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Recurring({ searchParams }: { searchParams: PageProps<"/bills/recurring">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const canEdit = hasRole(role, "MEMBER");
  const [templates, entities, vendors] = await Promise.all([
    db.recurringBill.findMany({
      where: { entity: { organizationId: organization.id } },
      orderBy: [{ pausedAt: "asc" }, { nextDate: "asc" }],
      include: { contact: { select: { id: true, name: true } }, entity: { select: { name: true, currency: true, billApprovalRequired: true } } },
    }),
    db.entity.findMany({
      where: { organizationId: organization.id, archivedAt: null },
      orderBy: { name: "asc" },
      include: {
        locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } },
        accounts: { where: { archivedAt: null, type: { in: ["EXPENSE", "ASSET"] } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, type: true } },
      },
    }),
    db.contact.findMany({ where: { organizationId: organization.id, isVendor: true, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const accountNames = new Map(entities.flatMap((e) => e.accounts.map((a) => [a.id, `${a.code} ${a.name}`])));
  const shopNames = new Map(entities.flatMap((e) => e.locations.map((l) => [l.id, l.name])));
  const error = one(params.error);
  const done = one(params.done);
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];

  return (
    <div className="mt-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link href="/bills" className="underline">‹ Bills</Link>
        {canEdit && templates.length > 0 ? (
          <form action={runRecurringAction} className="ml-auto">
            <button className="underline">Make due bills now</button>
          </form>
        ) : null}
      </div>
      {error ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {done ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{done}</p> : null}

      <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Bill</th>
              <th className="py-2 pr-4 text-left font-medium">Vendor</th>
              <th className="py-2 pr-4 text-left font-medium">Account</th>
              <th className="py-2 pr-4 text-right font-medium">Each month</th>
              <th className="py-2 pr-4 text-left font-medium">Next</th>
              <th className="py-2 pr-4 text-left font-medium">Then</th>
              <th className="py-2 pr-4"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {templates.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-3 text-zinc-500">No recurring bills yet.</td></tr>
            ) : (
              templates.map((t) => (
                <tr key={t.id} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-2">
                    {t.description}
                    {t.locationId ? <span className="ml-2 text-xs text-zinc-500">{shopNames.get(t.locationId)}</span> : null}
                    {entities.length > 1 ? <span className="ml-2 text-xs text-zinc-500">{t.entity.name}</span> : null}
                  </td>
                  <td className="py-2 pr-4"><Link href={`/customers/${t.contact.id}`} className="underline">{t.contact.name}</Link></td>
                  <td className="py-2 pr-4">{accountNames.get(t.accountId) ?? "–"}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{formatMoney(money(t.amount, t.entity.currency))}</td>
                  <td className="py-2 pr-4 tabular-nums">{t.pausedAt ? <span className="text-zinc-500">Paused</span> : toDateInput(t.nextDate)}</td>
                  <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">
                    {t.autoRecord && !t.entity.billApprovalRequired ? "Recorded in the books" : t.autoRecord ? "Draft (bills need approval)" : "Draft to check"}
                  </td>
                  <td className="py-2 pr-4">
                    {canEdit ? (
                      <div className="flex gap-3">
                        <form action={pauseRecurringAction}>
                          <input type="hidden" name="id" value={t.id} />
                          <input type="hidden" name="pause" value={t.pausedAt ? "no" : "yes"} />
                          <button className="underline">{t.pausedAt ? "Resume" : "Pause"}</button>
                        </form>
                        <form action={deleteRecurringAction}>
                          <input type="hidden" name="id" value={t.id} />
                          <button className="text-bad underline">Delete</button>
                        </form>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-zinc-500">
        Due bills are made each night, or now with &ldquo;Make due bills now&rdquo;. A bill that was missed for a while is caught up, at most 12 months at once.
        Resuming a paused bill starts again from today.
      </p>

      {canEdit && entity ? (
        vendors.length === 0 ? (
          <p className="text-sm text-zinc-600">First add a vendor in <Link href="/customers" className="underline">Customers &amp; vendors</Link>.</p>
        ) : (
          <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
            <h2 className="mb-3 font-semibold">Add a recurring bill</h2>
            <form action={createRecurringAction} className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <input type="hidden" name="entityId" value={entity.id} />
              {entities.length > 1 ? (
                <p className="text-zinc-600 sm:col-span-2 lg:col-span-4">
                  For {entity.name}.{" "}
                  {entities.filter((e) => e.id !== entity.id).map((e) => (
                    <Link key={e.id} href={`/bills/recurring?entity=${e.id}`} className="mr-2 underline">Switch to {e.name}</Link>
                  ))}
                </p>
              ) : null}
              <label>
                <span className="font-medium">Vendor</span>
                <select name="contactId" required className={inputClass}>
                  <option value="">Choose…</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </label>
              <label className="lg:col-span-2">
                <span className="font-medium">What it&apos;s for</span>
                <input name="description" required className={inputClass} placeholder="e.g. Rent" />
              </label>
              <label>
                <span className="font-medium">Account</span>
                <select name="accountId" required className={inputClass}>
                  <option value="">Choose…</option>
                  {entity.accounts
                    .filter((a) => a.code !== PAYABLE_CODE && !isCashAccount(a.code, a.type))
                    .map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                </select>
              </label>
              <label>
                <span className="font-medium">Shop (optional)</span>
                <select name="locationId" className={inputClass}>
                  <option value="">Whole company</option>
                  {entity.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <label>
                <span className="font-medium">Amount each month</span>
                <input name="amount" required inputMode="decimal" className={inputClass} placeholder="0.00" />
              </label>
              <label>
                <span className="font-medium">Day of the month (1–28)</span>
                <input name="dayOfMonth" required inputMode="numeric" defaultValue="1" className={inputClass} />
              </label>
              <label>
                <span className="font-medium">Starting from</span>
                <input type="date" name="startDate" defaultValue={toDateInput(new Date())} className={inputClass} />
              </label>
              <label className="flex items-center gap-2 sm:col-span-2 lg:col-span-3">
                <input type="checkbox" name="autoRecord" />
                Record each bill in the books straight away (otherwise each one waits as a draft for you to check)
              </label>
              <div className="sm:col-span-2 lg:col-span-4">
                <button className={button}>Save recurring bill</button>
              </div>
            </form>
          </section>
        )
      ) : null}
    </div>
  );
}
