// Settings → Closed days: the weekdays each shop is always closed, and other days it was
// (or will be) closed. No POS sales are expected on those days, so the "Incomplete" badge
// on the dashboard and reports doesn't count them as missing.
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { groupClosedDays, MAX_CLOSED_DAYS, rangeLabel, weekdayNames } from "@/modules/finance/completeness";
import { SettingsTabs } from "../settings-tabs";
import { closedWeekdaysAction, markClosedAction, removeClosedDayAction } from "./actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const card = "rounded-[10px] border border-line bg-panel p-5";
const button = "rounded-md border border-line px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800";

export default function ClosedDaysPage({ searchParams }: PageProps<"/settings/closed-days">) {
  return (
    <>
      <PageHeader title="Settings" description="Your organization, its companies, members and permissions." />
      <SettingsTabs active="closed" />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <ClosedDays searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ClosedDays({ searchParams }: { searchParams: PageProps<"/settings/closed-days">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const canEdit = hasRole(role, "ADMIN");
  const yearAgo = new Date();
  yearAgo.setUTCDate(yearAgo.getUTCDate() - 365);
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      locations: {
        where: { archivedAt: null },
        orderBy: [{ code: "asc" }, { name: "asc" }],
        select: {
          id: true,
          name: true,
          closedWeekdays: true,
          closedDays: { where: { date: { gte: yearAgo } }, orderBy: { date: "asc" }, select: { id: true, date: true, note: true } },
        },
      },
    },
  });
  const shops = entities.flatMap((e) =>
    e.locations.map((l) => ({
      ...l,
      company: entities.length > 1 ? e.name : null,
      closedGroups: groupClosedDays(l.closedDays.map((d) => ({ id: d.id, date: d.date.toISOString().slice(0, 10), note: d.note }))),
    })),
  );

  return (
    <div className="mt-4 flex flex-col gap-4">
      {one(params.error) ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{one(params.error)}</p> : null}
      {one(params.done) ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{one(params.done)}</p> : null}
      <p className="max-w-3xl text-sm text-muted">
        Days a shop is closed have no POS sales, so the &quot;Incomplete&quot; badge on the dashboard and reports doesn&apos;t count
        them as missing. Set the days of the week a shop is always closed, and add holidays or other closures (up to a year
        ahead). You can also mark gaps as closed straight from the badge.
        {canEdit ? "" : " Only admins and owners can change these."}
      </p>
      {shops.length === 0 ? <p className="text-sm text-muted">No shops yet.</p> : null}
      {shops.map((shop) => (
        <section key={shop.id} className={card}>
          <h2 className="text-base font-semibold">
            {shop.name}
            {shop.company ? <span className="ml-2 text-sm font-normal text-muted">{shop.company}</span> : null}
          </h2>

          <form action={closedWeekdaysAction} className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <input type="hidden" name="locationId" value={shop.id} />
            <input type="hidden" name="returnTo" value="/settings/closed-days" />
            <span className="font-medium">Closed every</span>
            {weekdayNames.map((name, i) => (
              <label key={name} className="flex items-center gap-1">
                <input type="checkbox" name="weekday" value={i} defaultChecked={shop.closedWeekdays.includes(i)} disabled={!canEdit} />
                {name.slice(0, 3)}
              </label>
            ))}
            {canEdit ? <button className={button}>Save</button> : null}
          </form>

          <div className="mt-4">
            <h3 className="text-sm font-medium">Other closed days (the last 12 months and ahead)</h3>
            {shop.closedGroups.length === 0 ? (
              <p className="mt-1 text-sm text-muted">None.</p>
            ) : (
              <ul className="mt-1 flex flex-col divide-y divide-line text-sm">
                {shop.closedGroups.map((g) => (
                  <li key={g.ids[0]} className="flex items-center gap-3 py-1">
                    <span className="tabular-nums">{rangeLabel(g.from, g.to, true)}</span>
                    {g.ids.length > 1 ? <span className="text-xs text-muted">{g.ids.length} days</span> : null}
                    <span className="text-muted">{g.note ?? ""}</span>
                    {canEdit ? (
                      <form action={removeClosedDayAction} className="ml-auto">
                        {g.ids.map((id) => (
                          <input key={id} type="hidden" name="id" value={id} />
                        ))}
                        <input type="hidden" name="returnTo" value="/settings/closed-days" />
                        <button className="text-xs text-bad hover:underline">Remove</button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canEdit ? (
            <form action={markClosedAction} className="mt-4 flex flex-wrap items-end gap-2 text-sm">
              <input type="hidden" name="locationId" value={shop.id} />
              <input type="hidden" name="returnTo" value="/settings/closed-days" />
              <label>
                <span className="mb-1 block text-xs text-muted">From</span>
                <input type="date" name="from" required className={inputClass} />
              </label>
              <label>
                <span className="mb-1 block text-xs text-muted">To (optional)</span>
                <input type="date" name="to" className={inputClass} />
              </label>
              <label>
                <span className="mb-1 block text-xs text-muted">Note</span>
                <input name="note" maxLength={120} placeholder="e.g. Christmas" className={`${inputClass} w-48`} />
              </label>
              <button className={button}>Add closed days</button>
              <span className="text-xs text-muted">Up to {MAX_CLOSED_DAYS} days at a time.</span>
            </form>
          ) : null}
        </section>
      ))}
    </div>
  );
}
