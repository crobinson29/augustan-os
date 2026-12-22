// Daily flash: one day's sales per shop at a glance (Module 2). Compared with the same
// weekday last week and last year, and with the budget; plus week and month to date.
// Every figure links to the profit & loss or ledger behind it.
import Link from "next/link";
import { Suspense } from "react";
import { GroupedBarChart } from "@/components/charts";
import { PageHeader } from "@/components/page-header";
import { GroupTabs } from "@/components/group-tabs";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { requireMember } from "@/lib/session";
import { formatBps } from "@/modules/finance/calculators";
import { addDays, flashNotes, isDay, type FlashRow } from "@/modules/finance/flash";
import { latestSalesDay, loadFlash } from "@/modules/finance/flash-data";
import { hasRole } from "@/lib/roles";
import { hoursText, laborPercent, weekStart } from "@/modules/scheduling/schedule";
import { scheduledLaborOn } from "@/modules/scheduling/schedule-data";
import { ledgerHref } from "../reports/report-parts";

export default function FlashPage({ searchParams }: PageProps<"/flash">) {
  return (
    <>
      <PageHeader title="Daily flash" description="One day's sales by shop, against last week, last year and the budget." />
      <GroupTabs group="overview" active="flash" />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <Flash searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const card = "rounded-[10px] border border-line bg-panel p-5";
const longDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const shortDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

function Change({ bps }: { bps: number | null }) {
  if (bps === null) return <span className="text-muted">–</span>;
  const up = bps >= 0;
  return (
    <span className={up ? "text-good" : "text-bad"}>
      <span aria-hidden="true">{up ? "▲" : "▼"}</span>
      <span className="sr-only">{up ? "up" : "down"}</span> {formatBps(Math.abs(bps))}
    </span>
  );
}

function Diff({ cents, fmt }: { cents: bigint | null; fmt: (c: bigint) => string }) {
  if (cents === null) return <span className="text-muted">–</span>;
  return <span className={cents >= 0n ? "text-good" : "text-bad"}>{cents >= 0n ? "+" : "−"}{fmt(cents < 0n ? -cents : cents)}</span>;
}

async function Flash({ searchParams }: { searchParams: PageProps<"/flash">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, currency: true },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  const yesterday = addDays(new Date().toISOString().slice(0, 10), -1);
  const asked = one(params.day);
  let day = asked && isDay(asked) && asked <= yesterday ? asked : null;
  let note: string | null = null;
  if (!day) {
    const latest = await latestSalesDay(entity.id, yesterday);
    day = latest ?? yesterday;
    if (latest && latest !== yesterday) note = `Nothing is recorded for yesterday yet, so this shows ${longDay(latest)}, the latest day with sales.`;
  }
  const data = await loadFlash(organization.id, entity.id, day);
  if (!data) return <p className="mt-6 text-sm text-muted">Company not found.</p>;
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const whole = (n: number) => formatMoney(money(BigInt(Math.round(n * 100)), entity.currency)).replace(/\.\d\d$/, "");
  const q = (extra: Record<string, string>) => `/flash?${new URLSearchParams({ entity: entity.id, day, ...extra })}`;
  const pl = (from: string, to: string) => `/reports?${new URLSearchParams({ entity: entity.id, from, to })}`;
  const ledger = (code: string, r: FlashRow) =>
    ledgerHref({ scope: entity.id, entity: entity.id, code, from: day!, to: day!, location: r.id ?? undefined });
  const notes = flashNotes(data.rows, fmt);
  // Hours worked (timecards) where a shop has them for the day, otherwise the schedule.
  const [scheduled, worked] = await Promise.all([scheduledLaborOn(entity.id, day), scheduledLaborOn(entity.id, day, "WORKED")]);
  const labor = new Map([...scheduled, ...worked]);
  const fromSchedule = (shopId: string) => !worked.has(shopId);
  // Wages are payroll details: only admins and owners see the money.
  const seesWages = hasRole(role, "ADMIN");
  const laborRows = data.rows.filter((r) => r.id && labor.has(r.id));
  const laborTotal = { minutes: laborRows.reduce((t, r) => t + labor.get(r.id!)!.minutes, 0), wages: laborRows.reduce((t, r) => t + labor.get(r.id!)!.wages, 0n) };
  const scheduleHref = (shop: string, timecards = false) => `/schedule${timecards ? "/timecards" : ""}?${new URLSearchParams({ entity: entity.id, shop, week: weekStart(day!) })}`;
  const p = data.periods;
  const all = [...data.rows, data.total];
  const anyBudget = all.some((r) => r.budget !== null);
  const anyOrders = all.some((r) => r.orders !== null);
  const anyDiscounts = all.some((r) => r.discounts !== 0n);
  const anyTips = all.some((r) => r.tips !== 0n);
  const anyOverShort = all.some((r) => r.overShort !== 0n);

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link href={q({ day: addDays(day, -1) })} className="rounded-md border border-line px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Day before">‹</Link>
        <form action="/flash" className="flex items-center gap-2">
          <input type="hidden" name="entity" value={entity.id} />
          <label htmlFor="flash-day" className="sr-only">Day</label>
          <input id="flash-day" type="date" name="day" defaultValue={day} max={yesterday} className="rounded-md border border-line bg-transparent px-2 py-1" />
          <button className="rounded-md border border-line px-3 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800">Show</button>
        </form>
        {day < yesterday ? (
          <Link href={q({ day: addDays(day, 1) })} className="rounded-md border border-line px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Day after">›</Link>
        ) : null}
        <span className="font-medium text-ink">{longDay(day)}</span>
        {entities.length > 1
          ? entities.filter((e) => e.id !== entity.id).map((e) => (
              <Link key={e.id} href={`/flash?${new URLSearchParams({ entity: e.id, day })}`} className="underline">Switch to {e.name}</Link>
            ))
          : null}
      </div>
      {note ? <p className="text-sm text-muted">{note}</p> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Net sales", value: data.total.netSales, href: pl(day, day), sub: <>vs {shortDay(p.lastYear)} last year <Change bps={data.total.vsLastYearBps} /></> },
          { label: "Week to date", value: data.total.weekToDate, href: pl(p.week.from, p.week.to), sub: <>vs the same days last year <Change bps={data.total.weekChangeBps} /></> },
          { label: "Month to date", value: data.total.monthToDate, href: pl(p.month.from, p.month.to), sub: <>vs last year <Change bps={data.total.monthChangeBps} />{data.total.monthVsBudget !== null ? <> · budget <Diff cents={data.total.monthVsBudget} fmt={fmt} /></> : null}</> },
        ].map((t) => (
          <Link key={t.label} href={t.href} className={`${card} block hover:border-accent`}>
            <p className="text-xs text-muted">{t.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{fmt(t.value)}</p>
            <p className="mt-1 text-xs text-muted">{t.sub}</p>
          </Link>
        ))}
      </div>

      {notes.length > 0 ? (
        <section className={card} aria-labelledby="flash-notes">
          <h2 id="flash-notes" className="text-sm font-semibold">Worth knowing</h2>
          <ul className="mt-2 list-disc pl-5 text-sm">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </section>
      ) : null}

      <section className={`${card} overflow-x-auto`}>
        <h2 className="text-sm font-semibold">By shop</h2>
        <table className="mt-3 w-full min-w-[760px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1 pr-3 font-medium">Shop</th>
              <th className="py-1 pr-3 text-right font-medium">Net sales</th>
              <th className="py-1 pr-3 text-right font-medium">vs last week</th>
              <th className="py-1 pr-3 text-right font-medium">vs last year</th>
              {anyBudget ? <th className="py-1 pr-3 text-right font-medium">vs budget</th> : null}
              {anyOrders ? <th className="py-1 pr-3 text-right font-medium">Orders</th> : null}
              {anyOrders ? <th className="py-1 pr-3 text-right font-medium">Avg check</th> : null}
              {anyDiscounts ? <th className="py-1 pr-3 text-right font-medium">Discounts</th> : null}
              {anyTips ? <th className="py-1 pr-3 text-right font-medium">Tips</th> : null}
              {anyOverShort ? <th className="py-1 pr-3 text-right font-medium">Cash over/short</th> : null}
              <th className="py-1 text-right font-medium">Month to date</th>
            </tr>
          </thead>
          <tbody>
            {all.map((r) => {
              const isTotal = r.id === null;
              return (
                <tr key={r.id ?? "total"} className={`border-t border-line ${isTotal ? "font-semibold" : ""}`}>
                  <td className="py-1.5 pr-3">{r.name}{!r.recorded && !isTotal ? <span className="ml-2 text-xs font-normal text-warn">not in yet</span> : null}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">
                    {r.recorded ? <Link href={pl(day, day)} className="hover:underline">{fmt(r.netSales)}</Link> : <span className="text-muted">–</span>}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums" title={`${shortDay(p.lastWeek)}: ${fmt(r.lastWeek)}`}><Change bps={r.vsLastWeekBps} /></td>
                  <td className="py-1.5 pr-3 text-right tabular-nums" title={`${shortDay(p.lastYear)}: ${fmt(r.lastYear)}`}><Change bps={r.vsLastYearBps} /></td>
                  {anyBudget ? <td className="py-1.5 pr-3 text-right tabular-nums"><Diff cents={r.vsBudget} fmt={fmt} /></td> : null}
                  {anyOrders ? <td className="py-1.5 pr-3 text-right tabular-nums">{r.orders ?? <span className="text-muted">–</span>}</td> : null}
                  {anyOrders ? <td className="py-1.5 pr-3 text-right tabular-nums">{r.avgCheck !== null ? fmt(r.avgCheck) : <span className="text-muted">–</span>}</td> : null}
                  {anyDiscounts ? <td className="py-1.5 pr-3 text-right tabular-nums">{r.discounts ? <Link href={ledger("4900", r)} className="hover:underline">{fmt(r.discounts)}</Link> : "–"}</td> : null}
                  {anyTips ? <td className="py-1.5 pr-3 text-right tabular-nums">{r.tips ? <Link href={ledger("2310", r)} className="hover:underline">{fmt(r.tips)}</Link> : "–"}</td> : null}
                  {anyOverShort ? <td className="py-1.5 pr-3 text-right tabular-nums">
                    {r.overShort ? (
                      <Link href={ledger("6950", r)} className={`hover:underline ${r.overShort > 0n ? "text-bad" : ""}`}>
                        {r.overShort > 0n ? `${fmt(r.overShort)} short` : `${fmt(-r.overShort)} over`}
                      </Link>
                    ) : "–"}
                  </td> : null}
                  <td className="py-1.5 text-right tabular-nums">
                    <Link href={pl(p.month.from, p.month.to)} className="hover:underline">{fmt(r.monthToDate)}</Link>{" "}
                    <span className="text-xs font-normal"><Change bps={r.monthChangeBps} /></span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-muted">
          Last week = {shortDay(p.lastWeek)}; last year = {shortDay(p.lastYear)} (the same weekday). Month to date is compared with{" "}
          {p.monthLastYear.from} to {p.monthLastYear.to}.{anyBudget ? " Budget: the month's net sales budget shared out by days." : " No budget for this month (Reports → Budget)."}
          {anyOrders ? "" : " Orders and average check show when sales come in through the POS connection."}
        </p>
      </section>

      {laborRows.length ? (
        <section className={card}>
          <h2 className="text-sm font-semibold">Labor</h2>
          <p className="mb-3 text-xs text-muted">Hours worked from timecards; shops without timecards for the day show what was scheduled.{seesWages ? " Wages at each person's rate, before employer taxes and tips." : ""}</p>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-1.5 font-medium">Shop</th>
                <th className="py-1.5 text-right font-medium">Hours</th>
                {seesWages ? <th className="py-1.5 text-right font-medium">Wages</th> : null}
                {seesWages ? <th className="py-1.5 text-right font-medium">% of net sales</th> : null}
              </tr>
            </thead>
            <tbody>
              {laborRows.map((r) => {
                const l = labor.get(r.id!)!;
                const bp = r.recorded ? laborPercent(l.wages, r.netSales) : null;
                return (
                  <tr key={r.id} className="border-b border-line/60">
                    <td className="py-1.5">
                      <Link href={scheduleHref(r.id!, !fromSchedule(r.id!))} className="hover:text-accent hover:underline">{r.name}</Link>
                      <span className="ml-1 text-xs text-muted">{fromSchedule(r.id!) ? "scheduled" : "worked"}</span>
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{hoursText(l.minutes)}</td>
                    {seesWages ? <td className="py-1.5 text-right tabular-nums">{fmt(l.wages)}</td> : null}
                    {seesWages ? <td className="py-1.5 text-right tabular-nums">{bp === null ? "–" : formatBps(bp)}</td> : null}
                  </tr>
                );
              })}
              {laborRows.length > 1 ? (
                <tr className="font-medium">
                  <td className="py-1.5">Total</td>
                  <td className="py-1.5 text-right tabular-nums">{hoursText(laborTotal.minutes)}</td>
                  {seesWages ? <td className="py-1.5 text-right tabular-nums">{fmt(laborTotal.wages)}</td> : null}
                  {seesWages ? (
                    <td className="py-1.5 text-right tabular-nums">
                      {(() => {
                        const sales = laborRows.reduce((t, r) => t + r.netSales, 0n);
                        const bp = laborPercent(laborTotal.wages, sales);
                        return bp === null ? "–" : formatBps(bp);
                      })()}
                    </td>
                  ) : null}
                </tr>
              ) : null}
            </tbody>
          </table>
        </section>
      ) : null}

      <section className={card}>
        <h2 className="text-sm font-semibold">The last 14 days</h2>
        <p className="mb-3 text-xs text-muted">All shops, each day against the same weekday last year. Click a day to open it.</p>
        <GroupedBarChart
          title="Net sales for the last 14 days, this year and last year"
          seriesNames={["This year", "Last year"]}
          format={whole}
          data={data.trend.map((t) => ({
            label: shortDay(t.date).replace(/^\w+, /, ""),
            href: q({ day: t.date }),
            values: [Number(t.thisYear) / 100, Number(t.lastYear) / 100],
          }))}
        />
      </section>
    </div>
  );
}
