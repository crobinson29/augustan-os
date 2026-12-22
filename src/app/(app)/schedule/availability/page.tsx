import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { GRID_WEEKDAYS, WEEKDAYS } from "@/modules/scheduling/availability";
import { loadAvailability } from "@/modules/scheduling/availability-data";
import { card, Notices, one, primary } from "../../inventory/shared";
import { ScheduleTabs } from "../schedule-tabs";
import { addTimeOffAction, removeTimeOffAction, saveAvailabilityAction } from "./actions";

const secondary = "rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export default function Page({ searchParams }: PageProps<"/schedule/availability">) {
  return (
    <>
      <PageHeader title="Schedule" description="Availability: when each person can work, and their time off. The schedule points out shifts outside them." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Availability searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Availability({ searchParams }: { searchParams: PageProps<"/schedule/availability">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } } },
  });
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const shop = entity.locations.find((l) => l.id === one(params.shop)) ?? entity.locations[0];
  if (!shop) return <p className="mt-6 text-sm text-zinc-600">This company has no shops yet. Add one under Settings.</p>;
  const today = new Date().toISOString().slice(0, 10);
  const data = await loadAvailability(organization.id, shop.id, today);
  if (!data) return null;
  const canEdit = hasRole(role, "MEMBER");
  const link = (s: string) => `/schedule/availability?${new URLSearchParams({ entity: entity.id, shop: s })}`;

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ScheduleTabs active="availability" query={{ entity: entity.id, shop: shop.id }} />
      <Notices error={one(params.error)} done={one(params.done)} />
      <nav aria-label="Shop" className="flex flex-wrap gap-2 text-sm">
        {entity.locations.map((l) => (
          <Link
            key={l.id}
            href={link(l.id)}
            aria-current={l.id === shop.id ? "page" : undefined}
            className={`rounded-md border px-3 py-1 ${l.id === shop.id ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
          >
            {l.name}
          </Link>
        ))}
      </nav>

      <section className={`${card} overflow-x-auto p-4`}>
        <h2 className="font-semibold">When they can work</h2>
        <p className="mt-1 text-xs text-zinc-500">
          Leave a day empty for any time, type <b>off</b> for not that day, or times like the schedule: <b>9-17</b>, <b>4p-10p</b>, <b>9-12, 17-22</b>.
        </p>
        {data.staff.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-500">Nobody works at {shop.name} right now.</p>
        ) : (
          <form action={saveAvailabilityAction} className="mt-3">
            <input type="hidden" name="entity" value={entity.id} />
            <input type="hidden" name="shop" value={shop.id} />
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-zinc-500">
                  <th className="py-1 pr-2 font-medium">Person</th>
                  {GRID_WEEKDAYS.map((w) => (
                    <th key={w} className="py-1 pr-2 font-medium">{WEEKDAYS[w].slice(0, 3)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.staff.map((p) => (
                  <tr key={p.id} className="border-t border-zinc-100 dark:border-zinc-900">
                    <td className="py-1 pr-2 whitespace-nowrap">{p.name}</td>
                    {GRID_WEEKDAYS.map((w) => (
                      <td key={w} className="py-1 pr-2">
                        <input
                          name={`a_${p.id}_${w}`}
                          defaultValue={p.cells[w]}
                          disabled={!canEdit}
                          aria-label={`${p.name}, ${WEEKDAYS[w]}`}
                          placeholder="any"
                          className={`${inputClass} w-24`}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {canEdit ? <button className={`${primary} mt-3`}>Save availability</button> : null}
          </form>
        )}
      </section>

      <section className={`${card} p-4`}>
        <h2 className="font-semibold">Time off</h2>
        {data.timeOff.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">No time off coming up.</p>
        ) : (
          <ul className="mt-2 text-sm">
            {data.timeOff.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 py-1.5 first:border-0 dark:border-zinc-900">
                <span>
                  {t.name}: {shortDay(t.from)}
                  {t.to !== t.from ? ` to ${shortDay(t.to)}` : ""}
                  {t.note ? <span className="text-zinc-500"> · {t.note}</span> : null}
                </span>
                {canEdit ? (
                  <form action={removeTimeOffAction}>
                    <input type="hidden" name="entity" value={entity.id} />
                    <input type="hidden" name="shop" value={shop.id} />
                    <input type="hidden" name="id" value={t.id} />
                    <button className="text-xs underline">Remove</button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canEdit && data.staff.length > 0 ? (
          <form action={addTimeOffAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
            <input type="hidden" name="entity" value={entity.id} />
            <input type="hidden" name="shop" value={shop.id} />
            <label className="flex flex-col gap-1">
              Who
              <select name="employee" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  Choose…
                </option>
                {data.staff.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              First day off
              <input type="date" name="from" required min={today} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1">
              Last day off
              <input type="date" name="to" min={today} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1">
              Note (optional)
              <input name="note" maxLength={120} placeholder="Holiday" className={inputClass} />
            </label>
            <button className={secondary}>Add time off</button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
