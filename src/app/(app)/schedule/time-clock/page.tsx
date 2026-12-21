import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { US_TIME_ZONES } from "@/modules/finance/toast-api";
import { pinsSet, timeClockOverview } from "@/modules/scheduling/time-clock-data";
import { card, Notices, one } from "../../inventory/shared";
import { ScheduleTabs } from "../schedule-tabs";
import { AddClockForm } from "./add-clock-form";
import { revokeClockAction, setPinAction } from "./actions";

const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const dateText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const stamp = (d: Date | null) => (d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "Never");

export default function Page({ searchParams }: PageProps<"/schedule/time-clock">) {
  return (
    <>
      <PageHeader
        title="Schedule"
        description="Time clock: staff clock in and out on a tablet at the shop with their PIN. Each clock-out goes onto Timecards."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <TimeClock searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function TimeClock({ searchParams }: { searchParams: PageProps<"/schedule/time-clock">["searchParams"] }) {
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
  const isAdmin = hasRole(role, "ADMIN");
  const link = (s: string) => `/schedule/time-clock?${new URLSearchParams({ entity: entity.id, shop: s })}`;

  const overview = await timeClockOverview(entity.id, shop.id);
  const today = new Date().toISOString().slice(0, 10);
  const staff = await db.employee.findMany({
    where: { entityId: entity.id, locationId: shop.id, OR: [{ terminatedOn: null }, { terminatedOn: { gte: new Date(`${today}T00:00:00Z`) } }] },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    select: { id: true, firstName: true, lastName: true, jobTitle: true },
  });
  const pins = isAdmin ? await pinsSet(staff.map((s) => s.id)) : new Map<string, Date>();
  const zoneName = (z: string) => US_TIME_ZONES.find((u) => u.value === z)?.label ?? z;

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ScheduleTabs active="clock" query={{ entity: entity.id, shop: shop.id }} />
      <Notices error={one(params.error)} done={one(params.done)} />

      {entities.length > 1 && (
        <nav aria-label="Company" className="flex flex-wrap gap-2 text-sm">
          {entities.map((e) => (
            <Link key={e.id} href={`/schedule/time-clock?entity=${e.id}`} aria-current={e.id === entity.id ? "page" : undefined} className={secondary}>
              {e.name}
            </Link>
          ))}
        </nav>
      )}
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

      <section className={`${card} p-4`}>
        <h2 className="font-semibold">Clocked in now at {shop.name}</h2>
        {overview.clockedIn.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">No one.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {overview.clockedIn.map((p) => (
              <li key={p.id}>
                <span className="font-medium">{p.name}</span>: since {p.time}
                {p.date !== today ? ` on ${dateText(p.date)}` : ""}
                {p.onBreak ? " (on a break)" : ""}
              </li>
            ))}
          </ul>
        )}
        {overview.forgotten.length > 0 && (
          <>
            <h3 className="mt-4 text-sm font-semibold text-bad">Forgot to clock out</h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              No timecard is made after 16 hours without a clock-out. Type these shifts on{" "}
              <Link href={`/schedule/timecards?${new URLSearchParams({ entity: entity.id, shop: shop.id })}`} className="text-accent underline">
                Timecards
              </Link>
              .
            </p>
            <ul className="mt-1 space-y-1 text-sm">
              {overview.forgotten.map((p) => (
                <li key={p.id}>
                  {p.name}: clocked in {dateText(p.date)} at {p.time}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className={`${card} p-4`}>
        <h2 className="font-semibold">Time clocks at {shop.name}</h2>
        {overview.clocks.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">None yet.</p>
        ) : (
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="py-1 font-medium">Name</th>
                <th className="py-1 font-medium">Time zone</th>
                <th className="py-1 font-medium">Made</th>
                <th className="py-1 font-medium">Last used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {overview.clocks.map((c) => (
                <tr key={c.id} className="border-t border-zinc-200 dark:border-zinc-800">
                  <td className="py-2">{c.name}</td>
                  <td className="py-2">{zoneName(c.timeZone)}</td>
                  <td className="py-2">{stamp(c.createdAt)}</td>
                  <td className="py-2">
                    {stamp(c.lastUsedAt)}
                    {c.lockedUntil && c.lockedUntil > new Date() ? <span className="ml-2 text-bad">Locked (wrong PINs)</span> : null}
                  </td>
                  <td className="py-2 text-right">
                    {isAdmin && (
                      <form action={revokeClockAction}>
                        <input type="hidden" name="clock" value={c.id} />
                        <button className={secondary}>Turn off</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {isAdmin ? (
          <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <h3 className="mb-2 text-sm font-semibold">Add a time clock</h3>
            <AddClockForm shopId={shop.id} zones={US_TIME_ZONES} />
          </div>
        ) : (
          <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">An admin or owner adds time clocks and sets PINs.</p>
        )}
      </section>

      {isAdmin && (
        <section className={`${card} p-4`}>
          <h2 className="font-semibold">PINs</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Each person clocks in with their own 4 to 6 digit PIN, at any shop of {entity.name}. PINs are never shown again
            once saved. People from other shops are on their own shop&apos;s list.
          </p>
          {staff.length === 0 ? (
            <p className="mt-2 text-sm text-zinc-600">No staff at this shop. Add them under Payroll.</p>
          ) : (
            <table className="mt-3 w-full text-sm">
              <tbody>
                {staff.map((s) => (
                  <tr key={s.id} className="border-t border-zinc-200 dark:border-zinc-800">
                    <td className="py-2">
                      <span className="font-medium">
                        {s.firstName} {s.lastName}
                      </span>
                      {s.jobTitle ? <span className="ml-2 text-zinc-500">{s.jobTitle}</span> : null}
                    </td>
                    <td className="py-2">{pins.has(s.id) ? `PIN set ${stamp(pins.get(s.id)!)}` : <span className="text-zinc-500">No PIN</span>}</td>
                    <td className="py-2">
                      <form action={setPinAction} className="flex justify-end gap-2">
                        <input type="hidden" name="shop" value={shop.id} />
                        <input type="hidden" name="employee" value={s.id} />
                        <input
                          name="pin"
                          inputMode="numeric"
                          autoComplete="off"
                          pattern="\d{4,6}"
                          placeholder={pins.has(s.id) ? "New PIN" : "PIN"}
                          aria-label={`PIN for ${s.firstName} ${s.lastName}`}
                          className={`${inputClass} w-28`}
                        />
                        <button className={secondary}>Save</button>
                        {pins.has(s.id) && (
                          <button name="remove" value="yes" formNoValidate className={secondary}>
                            Remove
                          </button>
                        )}
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
