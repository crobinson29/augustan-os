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
import { dailyFigures } from "@/modules/finance/flash-data";
import { cellText, hoursText, laborPercent } from "@/modules/scheduling/schedule";
import { loadWeek } from "@/modules/scheduling/schedule-data";
import { compareWeek, differenceText } from "@/modules/scheduling/timecards";
import { canSeePayroll } from "../../payroll/shared";
import { card, Notices, one, primary } from "../../inventory/shared";
import { ScheduleTabs } from "../schedule-tabs";
import { approveTimecardsAction, copyScheduleAction, saveTimecardsAction } from "./actions";

const secondary = "rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const when = (d: Date) => d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }) + " UTC";

export default function Page({ searchParams }: PageProps<"/schedule/timecards">) {
  return (
    <>
      <PageHeader
        title="Schedule"
        description="Timecards: the hours each person actually worked, next to what was scheduled. Approved weeks fill pay runs."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Timecards searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Timecards({ searchParams }: { searchParams: PageProps<"/schedule/timecards">["searchParams"] }) {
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
  const today = new Date().toISOString().slice(0, 10);
  // Timecards are about time already worked: default to last week.
  const first = weekStart(isDay(asked) ? asked : addDays(today, -7));
  const last = addDays(first, 6);
  const link = (w: string, s = shop.id) => `/schedule/timecards?${new URLSearchParams({ entity: entity.id, shop: s, week: w })}`;

  const plan = await loadWeek(entity.id, shop.id, first);
  const worked = await loadWeek(entity.id, shop.id, first, plan.people.map((p) => p.id), "WORKED");
  const people = worked.people;
  const compared = compareWeek(plan.shifts, worked.shifts, people, worked.days);
  const byPerson = new Map(compared.people.map((p) => [p.employeeId, p]));
  const sales = (await dailyFigures(entity.id, first, last)).get(shop.id) ?? new Map();

  const canEdit = hasRole(role, "MEMBER");
  const canApprove = hasRole(role, "ADMIN");
  const seesWages = canSeePayroll(role);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const shopCode = new Map(entity.locations.map((l) => [l.id, l.code ?? l.name]));
  const status = worked.week;
  const over = last < today;

  const cell = (employeeId: string, date: string) => cellText(worked.shifts.filter((s) => s.employeeId === employeeId && s.date === date));
  const planned = (employeeId: string, date: string) => cellText(plan.shifts.filter((s) => s.employeeId === employeeId && s.date === date));
  const otherShop = (employeeId: string, date: string) => worked.elsewhere.filter((s) => s.employeeId === employeeId && s.date === date);

  const workedMinutes = worked.labor.reduce((t, d) => t + d.minutes, 0);
  const plannedMinutes = plan.labor.reduce((t, d) => t + d.minutes, 0);
  const workedWages = worked.labor.reduce((t, d) => t + d.wages, 0n);
  const plannedWages = plan.labor.reduce((t, d) => t + d.wages, 0n);
  const salesOn = (d: string): bigint | null => (sales.get(d)?.netSales as bigint | undefined) ?? null;
  const totalSales = worked.days.reduce((t, d) => t + (salesOn(d) ?? 0n), 0n);
  const target = entity.targetLaborBp;
  const pctClass = (bp: number | null) => (bp === null || target === null ? "" : bp > target ? "text-bad" : "text-good");
  const blockers = worked.problems.filter((p) => p.blocks);
  const warnings = worked.problems.filter((p) => !p.blocks);
  const hidden = (
    <>
      <input type="hidden" name="entity" value={entity.id} />
      <input type="hidden" name="shop" value={shop.id} />
      <input type="hidden" name="week" value={first} />
    </>
  );

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ScheduleTabs active="timecards" query={{ entity: entity.id, shop: shop.id, week: first }} />
      <Notices error={one(params.error)} done={one(params.done)} />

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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm">
          <Link href={link(addDays(first, -7))} className={secondary} aria-label="Week before">‹</Link>
          <span className="font-medium">
            Week of {short(first)} – {short(last)}, {first.slice(0, 4)}
          </span>
          <Link href={link(addDays(first, 7))} className={secondary} aria-label="Week after">›</Link>
          <Link href={link(weekStart(addDays(today, -7)))} className="text-accent hover:underline">Last week</Link>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {status?.timecardsApprovedAt
            ? `Approved ${when(status.timecardsApprovedAt)}.`
            : status?.timecardsSavedAt
              ? `Saved ${when(status.timecardsSavedAt)}, not approved yet.`
              : "No timecards yet."}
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

      <form action={saveTimecardsAction} className={`${card} overflow-x-auto`}>
        {hidden}
        <table className="w-full min-w-[60rem] text-sm">
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
              <th className="px-3 py-2 font-medium">Staff</th>
              {worked.days.map((d, i) => (
                <th key={d} className="px-1 py-2 font-medium">{weekdayNames[i]} {short(d)}</th>
              ))}
              <th className="px-3 py-2 text-right font-medium">Worked</th>
              <th className="px-3 py-2 text-right font-medium">Scheduled</th>
              <th className="px-3 py-2 text-right font-medium">Difference</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const row = byPerson.get(p.id);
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
                  {worked.days.map((d) => (
                    <td key={d} className="px-1 py-1.5 align-top">
                      <input
                        name={`c_${p.id}_${d}`}
                        defaultValue={cell(p.id, d)}
                        aria-label={`${p.name} ${d} worked`}
                        placeholder="off"
                        disabled={!canEdit}
                        className={`${inputClass} w-full min-w-[6.5rem] px-2 py-1 text-xs`}
                      />
                      <span className="mt-0.5 block text-[11px] text-zinc-500">{planned(p.id, d) ? `Sched. ${planned(p.id, d)}` : "Not scheduled"}</span>
                      {otherShop(p.id, d).map((s, i) => (
                        <span key={i} className="block text-[11px] text-zinc-500">
                          {s.shop}: {cellText([s])}
                        </span>
                      ))}
                    </td>
                  ))}
                  <td className="px-3 py-1.5 text-right tabular-nums">{row?.workedMinutes ? hoursText(row.workedMinutes) : ""}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-zinc-500">{row?.scheduledMinutes ? hoursText(row.scheduledMinutes) : ""}</td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${row && Math.abs(row.difference) >= 60 ? "font-medium text-warn" : ""}`}>
                    {row ? differenceText(row.difference) : ""}
                  </td>
                </tr>
              );
            })}
            {people.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-zinc-500">Nobody works at this shop this week.</td>
              </tr>
            ) : null}
          </tbody>
          <tfoot className="text-xs">
            <tr className="border-t border-zinc-200 dark:border-zinc-800">
              <th className="px-3 py-1.5 text-left font-medium">Hours worked</th>
              {worked.labor.map((d) => <td key={d.date} className="px-2 py-1.5 tabular-nums">{d.minutes ? hoursText(d.minutes) : "–"}</td>)}
              <td className="px-3 py-1.5 text-right font-medium tabular-nums">{hoursText(workedMinutes)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums text-zinc-500">{hoursText(plannedMinutes)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{differenceText(workedMinutes - plannedMinutes)}</td>
            </tr>
            {seesWages ? (
              <>
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Wages</th>
                  {worked.labor.map((d) => <td key={d.date} className="px-2 py-1.5 tabular-nums">{d.wages ? fmt(d.wages) : "–"}</td>)}
                  <td className="px-3 py-1.5 text-right font-medium tabular-nums">{fmt(workedWages)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-zinc-500">{fmt(plannedWages)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{fmt(workedWages - plannedWages)}</td>
                </tr>
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Net sales</th>
                  {worked.days.map((d) => <td key={d} className="px-2 py-1.5 tabular-nums">{salesOn(d) !== null ? fmt(salesOn(d)!) : "–"}</td>)}
                  <td className="px-3 py-1.5 text-right font-medium tabular-nums">{totalSales ? fmt(totalSales) : "–"}</td>
                  <td colSpan={2} />
                </tr>
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Labor %</th>
                  {worked.labor.map((d) => {
                    const bp = laborPercent(d.wages, salesOn(d.date));
                    return <td key={d.date} className={`px-2 py-1.5 tabular-nums ${pctClass(bp)}`}>{bp === null ? "–" : formatBps(bp)}</td>;
                  })}
                  {(() => {
                    const bp = laborPercent(workedWages, totalSales);
                    return <td className={`px-3 py-1.5 text-right font-medium tabular-nums ${pctClass(bp)}`}>{bp === null ? "–" : formatBps(bp)}</td>;
                  })()}
                  <td colSpan={2} />
                </tr>
              </>
            ) : null}
          </tfoot>
        </table>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-zinc-200 px-3 py-3 dark:border-zinc-800">
            <button className={primary}>Save timecards</button>
            <p className="text-xs text-zinc-500">
              Type the times worked like the schedule: <code>9:05-17:20</code>, <code>4p-10:15p/30</code> (/30 = a 30-minute unpaid break). Empty = didn&apos;t work.
              {status?.timecardsApprovedAt ? " Saving again takes away the approval." : ""}
            </p>
          </div>
        ) : null}
      </form>

      {compared.notes.length ? (
        <section className={card}>
          <h2 className="px-4 pt-3 text-sm font-semibold">Different from the schedule</h2>
          <ul className="px-4 py-2 text-sm">
            {compared.notes.map((n, i) => (
              <li key={i} className="py-0.5">
                <span className="text-zinc-500">{weekdayNames[worked.days.indexOf(n.date)]} {short(n.date)}:</span> {n.message}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {seesWages ? (
        <p className="text-xs text-zinc-500">
          Wages are hours worked × each person&apos;s rate that day, with hours past 40 a week (all shops together) at time and a half; no
          employer taxes or tips. Net sales are what the books show for each day.
          {target !== null ? ` Labor target: ${formatBps(target)}.` : ""}
        </p>
      ) : null}

      {canEdit ? (
        <div className="flex flex-wrap items-end gap-4">
          {worked.shifts.length === 0 ? (
            <form action={copyScheduleAction}>
              {hidden}
              <button className={secondary}>Start from the schedule</button>
            </form>
          ) : null}
          {canApprove && status?.timecardsSavedAt && !status.timecardsApprovedAt ? (
            over ? (
              <form action={approveTimecardsAction}>
                {hidden}
                <button className={primary}>Approve the week</button>
              </form>
            ) : (
              <p className="text-sm text-zinc-500">The week can be approved once it&apos;s over.</p>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
