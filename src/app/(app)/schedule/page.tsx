import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatBps } from "@/modules/finance/calculators";
import { addDays, isDay, weekStart } from "@/modules/finance/flash";
import { cellText, hoursText, laborPercent } from "@/modules/scheduling/schedule";
import { loadWeek } from "@/modules/scheduling/schedule-data";
import { canSeePayroll } from "../payroll/shared";
import { card, Notices, one, primary } from "../inventory/shared";
import { swapsForShop } from "@/modules/scheduling/swap-data";
import { emailConfigured } from "@/lib/email";
import { smsConfigured } from "@/lib/sms";
import { autoFillAction, copyWeekAction, emailScheduleAction, textScheduleAction, publishWeekAction, saveWeekAction, targetLaborAction, decideSwapAction } from "./actions";
import { ScheduleTabs } from "./schedule-tabs";

/** Emailing staff their shifts waits about half a second between emails (Resend free plan). */
export const maxDuration = 60;

const secondary = "rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }) + " UTC";

export default function Page({ searchParams }: PageProps<"/schedule">) {
  return (
    <>
      <PageHeader
        title="Schedule"
        description="Each shop's week: who works when, the hours, and what the wages come to against the sales expected."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Schedule searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Schedule({ searchParams }: { searchParams: PageProps<"/schedule">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      currency: true,
      targetLaborBp: true,
      locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true, code: true } },
    },
  });
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const shop = entity.locations.find((l) => l.id === one(params.shop)) ?? entity.locations[0];
  if (!shop) return <p className="mt-6 text-sm text-zinc-600">This company has no shops yet. Add one under Settings.</p>;
  const asked = one(params.week);
  const first = weekStart(isDay(asked) ? asked : new Date().toISOString().slice(0, 10));
  const link = (w: string, s = shop.id, e = entity.id) => `/schedule?${new URLSearchParams({ entity: e, shop: s, week: w })}`;

  // Someone from another shop of this company, added to this week's rows with ?add=.
  const addId = one(params.add);
  const added = addId
    ? await db.employee.findFirst({ where: { id: addId, entityId: entity.id, terminatedOn: null }, select: { id: true } })
    : null;
  const [week, swaps] = await Promise.all([
    loadWeek(entity.id, shop.id, first, added ? [added.id] : []),
    swapsForShop(organization.id, shop.id, new Date().toISOString().slice(0, 10)),
  ]);
  const people = week.people;
  const others = await db.employee.findMany({
    where: { entityId: entity.id, locationId: { not: shop.id }, terminatedOn: null, id: { notIn: people.map((p) => p.id) } },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    select: { id: true, firstName: true, lastName: true, location: { select: { code: true, name: true } } },
  });

  const canEdit = hasRole(role, "MEMBER");
  const seesWages = canSeePayroll(role);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const shopCode = new Map(entity.locations.map((l) => [l.id, l.code ?? l.name]));

  const cell = (employeeId: string, date: string) => cellText(week.shifts.filter((s) => s.employeeId === employeeId && s.date === date));
  const minutesOf = (employeeId: string) => week.costs.filter((c) => c.employeeId === employeeId).reduce((t, c) => t + c.minutes, 0);
  const otherShop = (employeeId: string, date: string) => week.elsewhere.filter((s) => s.employeeId === employeeId && s.date === date);

  const totalMinutes = week.labor.reduce((t, d) => t + d.minutes, 0);
  const totalWages = week.labor.reduce((t, d) => t + d.wages, 0n);
  const forecastKnown = week.forecast.every((f) => f.forecast);
  const totalForecast = week.forecast.reduce((t, f) => t + (f.forecast?.sales ?? 0n), 0n);
  const target = entity.targetLaborBp;
  const pctClass = (bp: number | null) => (bp === null || target === null ? "" : bp > target ? "text-bad" : "text-good");
  const blockers = week.problems.filter((p) => p.blocks);
  const warnings = week.problems.filter((p) => !p.blocks);
  const changedSincePublished = week.week?.publishedAt && week.week.savedAt && week.week.savedAt > week.week.publishedAt;
  const hidden = (
    <>
      <input type="hidden" name="entity" value={entity.id} />
      <input type="hidden" name="shop" value={shop.id} />
      <input type="hidden" name="week" value={first} />
    </>
  );

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ScheduleTabs active="schedule" query={{ entity: entity.id, shop: shop.id, week: first }} />
      <Notices error={one(params.error)} done={one(params.done)} />
      {swaps.length > 0 && (
        <section className={`${card} p-4 text-sm`}>
          <h2 className="font-semibold">Shift swaps</h2>
          <p className="mt-1 text-xs text-zinc-500">Arranged by staff on the time clock tablet. Nothing changes until you approve.</p>
          <ul className="mt-2">
            {swaps.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 py-1.5 first:border-0 dark:border-zinc-900">
                <span>
                  {s.label}: {s.from}
                  {s.to ? <> → <b>{s.to}</b></> : <span className="text-zinc-500"> offered it, nobody has taken it yet</span>}
                </span>
                {canEdit ? (
                  <form action={decideSwapAction} className="flex gap-2">
                    <input type="hidden" name="entity" value={entity.id} />
                    <input type="hidden" name="shop" value={shop.id} />
                    <input type="hidden" name="week" value={first} />
                    <input type="hidden" name="swap" value={s.id} />
                    {s.status === "TAKEN" ? <button name="decision" value="approve" className={primary}>Approve</button> : null}
                    <button name="decision" value="decline" className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">Decline</button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {entities.length > 1 ? (
          <span className="flex flex-wrap gap-2 text-sm">
            {entities.filter((e) => e.id !== entity.id).map((e) => (
              <Link key={e.id} href={`/schedule?entity=${e.id}`} className="underline">Switch to {e.name}</Link>
            ))}
          </span>
        ) : null}
        <nav aria-label="Shop" className="flex flex-wrap gap-2 text-sm">
          {entity.locations.map((l) => (
            <Link
              key={l.id}
              href={link(first, l.id)}
              aria-current={l.id === shop.id ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${l.id === shop.id ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
            >
              {l.name}
            </Link>
          ))}
        </nav>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm">
          <Link href={link(addDays(first, -7))} className={secondary} aria-label="Week before">‹</Link>
          <span className="font-medium">
            Week of {short(first)} – {short(addDays(first, 6))}, {first.slice(0, 4)}
          </span>
          <Link href={link(addDays(first, 7))} className={secondary} aria-label="Week after">›</Link>
          <Link href={link(weekStart(new Date().toISOString().slice(0, 10)))} className="text-accent hover:underline">This week</Link>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {week.week?.publishedAt
            ? `Published ${when(week.week.publishedAt)}${changedSincePublished ? ": changed since, publish again" : ""}.`
            : week.week?.savedAt
              ? `Saved ${when(week.week.savedAt)}, not published yet.`
              : "Not started."}
        </p>
      </div>

      {blockers.length ? (
        <div role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
          {blockers.map((p, i) => <p key={i}>{p.message}</p>)}
        </div>
      ) : null}
      {warnings.length ? (
        <div className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          {warnings.map((p, i) => <p key={i}>{p.message}</p>)}
        </div>
      ) : null}

      <form action={saveWeekAction} className={`${card} overflow-x-auto`}>
        {hidden}
        <table className="w-full min-w-[56rem] text-sm">
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
              <th className="px-3 py-2 font-medium">Staff</th>
              {week.days.map((d, i) => (
                <th key={d} className="px-1 py-2 font-medium">{weekdayNames[i]} {short(d)}</th>
              ))}
              <th className="px-3 py-2 text-right font-medium">Hours</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const minutes = minutesOf(p.id);
              return (
                <tr key={p.id} className="border-b border-zinc-100 dark:border-zinc-900">
                  <td className="px-3 py-1.5">
                    <input type="hidden" name="row" value={p.id} />
                    <span className="font-medium">{p.name}</span>
                    <span className="block text-xs text-zinc-500">
                      {p.jobTitle || "Staff"}
                      {p.locationId !== shop.id ? ` · from ${shopCode.get(p.locationId) ?? "another shop"}` : ""}
                    </span>
                  </td>
                  {week.days.map((d) => (
                    <td key={d} className="px-1 py-1.5 align-top">
                      <input
                        name={`c_${p.id}_${d}`}
                        defaultValue={cell(p.id, d)}
                        aria-label={`${p.name} ${d}`}
                        placeholder="off"
                        disabled={!canEdit}
                        className={`${inputClass} w-full min-w-[6.5rem] px-2 py-1 text-xs`}
                      />
                      {otherShop(p.id, d).map((s, i) => (
                        <span key={i} className="mt-0.5 block text-[11px] text-zinc-500">
                          {s.shop}: {cellText([s])}
                        </span>
                      ))}
                    </td>
                  ))}
                  <td className={`px-3 py-1.5 text-right tabular-nums ${minutes > 2400 ? "text-warn font-medium" : ""}`}>{minutes ? hoursText(minutes) : ""}</td>
                </tr>
              );
            })}
            {people.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-zinc-500">
                  Nobody works at this shop this week. Add staff on Payroll, or add someone from another shop below.
                </td>
              </tr>
            ) : null}
          </tbody>
          <tfoot className="text-xs">
            <tr className="border-t border-zinc-200 dark:border-zinc-800">
              <th className="px-3 py-1.5 text-left font-medium">Hours</th>
              {week.labor.map((d) => <td key={d.date} className="px-2 py-1.5 tabular-nums">{d.minutes ? hoursText(d.minutes) : "–"}</td>)}
              <td className="px-3 py-1.5 text-right font-medium tabular-nums">{hoursText(totalMinutes)}</td>
            </tr>
            {seesWages ? (
              <>
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Wages</th>
                  {week.labor.map((d) => <td key={d.date} className="px-2 py-1.5 tabular-nums">{d.wages ? fmt(d.wages) : "–"}</td>)}
                  <td className="px-3 py-1.5 text-right font-medium tabular-nums">{fmt(totalWages)}</td>
                </tr>
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Sales expected</th>
                  {week.forecast.map((f) => (
                    <td key={f.date} className="px-2 py-1.5 tabular-nums" title={f.forecast ? `From ${f.forecast.basis}` : "No sales last year and no budget"}>
                      {f.forecast ? fmt(f.forecast.sales) : "–"}
                      {f.forecast?.basis === "budget" ? <span className="text-zinc-500"> (budget)</span> : null}
                    </td>
                  ))}
                  <td className="px-3 py-1.5 text-right font-medium tabular-nums">{totalForecast ? fmt(totalForecast) : "–"}{forecastKnown ? "" : "*"}</td>
                </tr>
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Labor %</th>
                  {week.labor.map((d, i) => {
                    const bp = laborPercent(d.wages, week.forecast[i].forecast?.sales);
                    return <td key={d.date} className={`px-2 py-1.5 tabular-nums ${pctClass(bp)}`}>{bp === null ? "–" : formatBps(bp)}</td>;
                  })}
                  {(() => {
                    const bp = laborPercent(totalWages, totalForecast);
                    return <td className={`px-3 py-1.5 text-right font-medium tabular-nums ${pctClass(bp)}`}>{bp === null ? "–" : formatBps(bp)}</td>;
                  })()}
                </tr>
              </>
            ) : null}
          </tfoot>
        </table>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-zinc-200 px-3 py-3 dark:border-zinc-800">
            <button className={primary}>Save week</button>
            <p className="text-xs text-zinc-500">
              Type shifts like <code>9-17</code>, <code>9:30a-2p</code> or <code>16-22/30</code> (/30 = a 30-minute unpaid break). Several in a day: <code>9-13, 17-21</code>. Empty = off.
            </p>
          </div>
        ) : null}
      </form>

      {seesWages ? (
        <p className="text-xs text-zinc-500">
          Wages are hours × each person&apos;s rate on that day (pay history), with hours past 40 a week (all shops together) at time and a half.
          Employer taxes and tips are not included. Sales expected: the same weekday last year, else the day&apos;s share of the budget
          {forecastKnown ? "" : "; * some days have neither"}.
          {target !== null ? ` Labor target: ${formatBps(target)} (red above it, green at or below).` : ""}
        </p>
      ) : null}

      {canEdit ? (
        <div className="flex flex-wrap items-end gap-4">
          <form action={copyWeekAction}>
            {hidden}
            <button className={secondary}>Copy last week</button>
          </form>
          {week.shifts.length === 0 ? (
            <form action={autoFillAction} className="flex flex-wrap items-end gap-2">
              {hidden}
              <button className={secondary} title="Drafts the week from the shop's usual shifts, expected sales, the labor target, availability and time off">
                Fill the week automatically
              </button>
              <details className="text-xs text-zinc-500">
                <summary className="cursor-pointer">No schedule in the last 4 weeks?</summary>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1">
                    Opening hours
                    <input name="hours" placeholder="11-22" className="w-28 rounded-md border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
                  </label>
                  <label className="flex flex-col gap-1">
                    People per shift
                    <input name="perShift" type="number" min={1} max={20} defaultValue={2} className="w-20 rounded-md border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
                  </label>
                </div>
              </details>
            </form>
          ) : null}
          <form action={publishWeekAction}>
            {hidden}
            <button className={secondary}>{week.week?.publishedAt ? "Publish again" : "Publish week"}</button>
          </form>
          <a href={`/schedule/export?${new URLSearchParams({ entity: entity.id, shop: shop.id, week: first })}`} className={secondary}>
            Download for staff
          </a>
          {week.week?.publishedAt && emailConfigured() ? (
            <form action={emailScheduleAction}>
              {hidden}
              <button className={secondary}>Email staff their shifts</button>
            </form>
          ) : null}
          {week.week?.publishedAt && smsConfigured() ? (
            <form action={textScheduleAction}>
              {hidden}
              <button className={secondary}>Text staff their shifts</button>
            </form>
          ) : null}
          {others.length ? (
            <form method="get" action="/schedule" className="flex items-end gap-2">
              <input type="hidden" name="entity" value={entity.id} />
              <input type="hidden" name="shop" value={shop.id} />
              <input type="hidden" name="week" value={first} />
              <label className="text-sm">
                <span className="mb-1 block text-xs text-zinc-500">Someone from another shop</span>
                <select name="add" className={inputClass} defaultValue="">
                  <option value="" disabled>Choose…</option>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>{o.firstName} {o.lastName} ({o.location.code ?? o.location.name})</option>
                  ))}
                </select>
              </label>
              <button className={secondary}>Add row</button>
            </form>
          ) : null}
        </div>
      ) : null}

      {hasRole(role, "ADMIN") ? (
        <form action={targetLaborAction} className="flex flex-wrap items-end gap-2">
          {hidden}
          <label className="text-sm">
            <span className="mb-1 block text-xs text-zinc-500">Labor target, % of sales ({entity.name})</span>
            <input name="target" defaultValue={target !== null ? String(target / 100) : ""} placeholder="e.g. 28" className={`${inputClass} w-28`} />
          </label>
          <button className={secondary}>Save target</button>
        </form>
      ) : null}
    </div>
  );
}
