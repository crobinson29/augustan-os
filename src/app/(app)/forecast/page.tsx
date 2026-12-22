// Forecast (Module 7): the next 12 months' profit & loss from the books' seasons and trends,
// with assumptions on top; a 13-week cash forecast; and saving a forecast as next year's budget.
import Link from "next/link";
import { Suspense } from "react";
import { GroupedBarChart } from "@/components/charts";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { ReportTabs } from "../reports/report-parts";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { daysInMonth } from "@/modules/finance/budgets";
import { formatBps, percentChange, ratioBps } from "@/modules/finance/calculators";
import { budgetYears, cashLow, changeText, describeScenario, forecastMonths, forecastSummary, readChange, type Assumptions } from "@/modules/finance/forecast";
import { listScenarios } from "@/modules/finance/forecast-scenarios-data";
import { lastFinishedDay, loadCashForecast, loadForecast } from "@/modules/finance/forecast-data";
import { loadScope } from "@/modules/finance/report-data";
import { loadDailyForecast } from "@/modules/finance/daily-forecast-data";
import { canSeePayroll } from "../payroll/shared";
import { deleteScenarioAction, saveAsBudgetAction, saveScenarioAction } from "./actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const card = "rounded-[10px] border border-line bg-panel p-5";
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
const monthLong = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const shortDay = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const lastDayOf = (m: string) => `${m}-${String(daysInMonth(m)).padStart(2, "0")}`;
const shiftYear = (m: string) => `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`;

export default function ForecastPage({ searchParams }: PageProps<"/forecast">) {
  return (
    <>
      <PageHeader title="Forecast" description="The next 12 months from the books' own seasons and trend, the next 13 weeks of cash, and next year's budget." />
      <div className="mt-4">
        <ReportTabs active="forecast" query="" />
      </div>
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <Forecast searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function Change({ bps }: { bps: number | null }) {
  if (bps === null) return <span className="text-muted">–</span>;
  return <span className={bps >= 0 ? "text-good" : "text-bad"}>{bps >= 0 ? "▲" : "▼"} {formatBps(Math.abs(bps))}</span>;
}

async function Forecast({ searchParams }: { searchParams: PageProps<"/forecast">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const scope = await loadScope(organization.id, one(params.entity));
  if (!scope) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  const shops = scope.locations ?? [];
  const shop = shops.find((l) => l.id === one(params.shop)) ?? null;

  const typed = { sales: one(params.sales), food: one(params.food), labor: one(params.labor), other: one(params.other) };
  const problems: string[] = [];
  const changes: Assumptions = { salesBps: 0, foodBps: 0, laborBps: 0, otherBps: 0 };
  for (const [k, label] of [["sales", "Sales"], ["food", "Food cost"], ["labor", "Labor"], ["other", "Other costs"]] as const) {
    const read = readChange(typed[k], label);
    if ("error" in read) problems.push(read.error);
    else changes[`${k}Bps`] = read.bps;
  }

  const today = new Date().toISOString().slice(0, 10);
  const targets = forecastMonths(today);
  const showWages = canSeePayroll(role);
  const [{ rows, budget, monthsOfHistory }, cash, scenarios, days] = await Promise.all([
    loadForecast(scope, shop?.id ?? null, today, targets, changes),
    shop ? Promise.resolve(null) : loadCashForecast(scope, today, changes),
    listScenarios(organization.id),
    scope.entityIds.length === 1 ? loadDailyForecast(organization.id, scope.entityIds[0], shop?.id ?? null, today, showWages) : Promise.resolve(null),
  ]);
  const fmt = (c: bigint) => formatMoney(money(c, scope.currency));
  const whole = (c: bigint) => fmt(c).replace(/\.\d\d$/, "");
  const query = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ entity: scope.key });
    if (shop) q.set("shop", shop.id);
    for (const [k, v] of Object.entries(typed)) if (v) q.set(k, v);
    for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v); else q.delete(k);
    return `/forecast?${q}`;
  };
  const pl = (month: string) => `/reports?${new URLSearchParams({ entity: scope.key, from: `${month}-01`, to: lastDayOf(month) })}`;

  if (rows.length === 0) {
    return (
      <p className={`${card} mt-6 text-sm text-muted`}>
        There are no finished months in the books yet, so there is nothing to forecast from. Import sales and costs first.
      </p>
    );
  }
  const summary = forecastSummary(rows, targets);
  const total = (k: "netSales" | "costOfSales" | "labor" | "otherCosts" | "netProfit" | "lastYearNetSales" | "lastYearNetProfit") => summary.reduce((s, m) => s + m[k], 0n);
  const salesChange = percentChange(total("netSales"), total("lastYearNetSales"));
  const margin = ratioBps(total("netProfit"), total("netSales"));
  const low = cash ? cashLow(cash.weeks) : null;
  const anyChange = Object.values(changes).some((v) => v !== 0);
  const canSave = hasRole(role, "MEMBER");
  const keep = (
    <>
      <input type="hidden" name="entity" value={scope.key} />
      {shop ? <input type="hidden" name="shop" value={shop.id} /> : null}
      {Object.entries(typed).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
    </>
  );
  const isAdmin = hasRole(role, "ADMIN");
  const years = budgetYears(today);
  const lineClass = "border-b border-line/60";

  return (
    <div className="mt-6 flex flex-col gap-4">
      {one(params.error) ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{one(params.error)}</p> : null}
      {one(params.done) ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{one(params.done)}</p> : null}
      {problems.length ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{problems.join(" ")}</p> : null}
      {scope.problem ? <p className="text-sm text-warn">{scope.problem}</p> : null}

      <div className="flex flex-wrap items-center gap-3 text-sm">
        {scope.entities.length > 1
          ? scope.entities.filter((e) => e.id !== scope.key).map((e) => (
              <Link key={e.id} href={`/forecast?entity=${e.id}`} className="underline">Switch to {e.name}</Link>
            ))
          : null}
        <nav aria-label="Shop" className="flex flex-wrap gap-2">
          {[{ id: "", name: "Whole company" }, ...shops].map((s) => {
            const active = (shop?.id ?? "") === s.id;
            return (
              <Link
                key={s.id || "all"}
                href={query({ shop: s.id })}
                aria-current={active ? "page" : undefined}
                className={`rounded-md border px-3 py-1 ${active ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-line"}`}
              >
                {s.name}
              </Link>
            );
          })}
        </nav>
      </div>

      <form action="/forecast" className={`${card} flex flex-wrap items-end gap-3`}>
        <input type="hidden" name="entity" value={scope.key} />
        {shop ? <input type="hidden" name="shop" value={shop.id} /> : null}
        <p className="w-full text-sm font-semibold">What if</p>
        {([["sales", "Sales", "e.g. 3"], ["food", "Food cost", "e.g. 5"], ["labor", "Labor", "e.g. 4"], ["other", "Other costs", "e.g. -2"]] as const).map(([k, label, hint]) => (
          <label key={k} className="text-sm">
            <span className="mb-1 block text-xs text-muted">{label}, % change</span>
            <input name={k} defaultValue={typed[k]} placeholder={hint} className={`${inputClass} w-28`} />
          </label>
        ))}
        <button className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">Show</button>
        {anyChange ? <Link href={query({ sales: "", food: "", labor: "", other: "" })} className="text-sm text-accent hover:underline">Clear</Link> : null}
        <p className="w-full text-xs text-muted">
          Changes on top of the forecast: sales +3 means 3% more than the trend says; food cost +5 means ingredients 5% dearer for the same sales.
        </p>
      </form>

      {scenarios.length || (anyChange && canSave) ? (
        <div className={`${card} flex flex-col gap-3`}>
          <p className="text-sm font-semibold">Saved scenarios</p>
          {scenarios.length ? (
            <ul className="flex flex-col gap-1.5 text-sm">
              {scenarios.map((s) => {
                const a = { salesBps: s.salesBps, foodBps: s.foodBps, laborBps: s.laborBps, otherBps: s.otherBps };
                const active = a.salesBps === changes.salesBps && a.foodBps === changes.foodBps && a.laborBps === changes.laborBps && a.otherBps === changes.otherBps;
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-3">
                    <Link
                      href={query({ sales: changeText(s.salesBps), food: changeText(s.foodBps), labor: changeText(s.laborBps), other: changeText(s.otherBps) })}
                      className={active ? "font-semibold" : "text-accent hover:underline"}
                    >
                      {s.name}
                    </Link>
                    <span className="text-muted">{describeScenario(a)}{active ? " (showing)" : ""}</span>
                    {canSave ? (
                      <form action={deleteScenarioAction}>
                        <input type="hidden" name="id" value={s.id} />
                        {keep}
                        <button className="text-xs text-muted hover:text-bad hover:underline">Delete</button>
                      </form>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {anyChange && canSave ? (
            <form action={saveScenarioAction} className="flex flex-wrap items-end gap-2">
              {keep}
              <label className="text-sm">
                <span className="mb-1 block text-xs text-muted">Save these changes as</span>
                <input name="name" placeholder="e.g. Busy summer" maxLength={60} className={`${inputClass} w-56`} required />
              </label>
              <button className="rounded-md border border-line px-3 py-2 text-sm font-medium hover:bg-page">Save scenario</button>
            </form>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className={card}>
          <p className="text-xs text-muted">Net sales, next 12 months</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{whole(total("netSales"))}</p>
          <p className="mt-1 text-xs text-muted">vs the same months last year <Change bps={salesChange} /></p>
        </div>
        <div className={card}>
          <p className="text-xs text-muted">Net profit, next 12 months</p>
          <p className={`mt-1 text-2xl font-semibold tabular-nums ${total("netProfit") < 0n ? "text-bad" : ""}`}>{whole(total("netProfit"))}</p>
          <p className="mt-1 text-xs text-muted">margin {margin === null ? "–" : formatBps(margin)} · last year {whole(total("lastYearNetProfit"))}</p>
        </div>
        {low?.lowest ? (
          <a href="#cash" className={`${card} block hover:border-accent`}>
            <p className="text-xs text-muted">Lowest cash, next 13 weeks</p>
            <p className={`mt-1 text-2xl font-semibold tabular-nums ${low.lowest.closing < 0n ? "text-bad" : ""}`}>{whole(low.lowest.closing)}</p>
            <p className="mt-1 text-xs text-muted">
              {low.firstBelowZero ? <span className="text-bad">Below zero from the week of {shortDay(low.firstBelowZero.from)}</span> : `Week of ${shortDay(low.lowest.from)}`}
            </p>
          </a>
        ) : (
          <div className={card}>
            <p className="text-xs text-muted">Cash forecast</p>
            <p className="mt-1 text-sm text-muted">Shown for the whole company: cash isn&apos;t kept by shop.</p>
          </div>
        )}
      </div>

      <section className={card}>
        <h2 className="text-sm font-semibold">Net sales by month</h2>
        <p className="mb-3 text-xs text-muted">The forecast against the same month last year. Click a month for last year&apos;s profit &amp; loss.</p>
        <GroupedBarChart
          title="Forecast net sales by month against last year"
          seriesNames={["Forecast", "Last year"]}
          format={(n) => whole(BigInt(Math.round(n * 100)))}
          data={summary.map((m) => ({ label: monthName(m.month), href: pl(shiftYear(m.month)), values: [Number(m.netSales) / 100, Number(m.lastYearNetSales) / 100] }))}
        />
      </section>

      <section className={`${card} overflow-x-auto`}>
        <h2 className="text-sm font-semibold">Profit &amp; loss forecast{shop ? `: ${shop.name}` : ""}</h2>
        <p className="mb-3 text-xs text-muted">
          {monthLong(targets[0])} to {monthLong(targets.at(-1)!)}, from {monthsOfHistory} finished months in the books (to {lastFinishedDay(today)}).
        </p>
        <table className="w-full min-w-[64rem] text-xs">
          <thead>
            <tr className="border-b border-line text-left text-muted">
              <th className="py-1.5 pr-2 font-medium" />
              {summary.map((m) => <th key={m.month} className="px-1 py-1.5 text-right font-medium">{monthName(m.month)} {m.month.slice(2, 4)}</th>)}
              <th className="py-1.5 pl-2 text-right font-medium">12 months</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {([
              ["Net sales", "netSales"],
              ["Food & packaging", "costOfSales"],
              ["Labor", "labor"],
              ["Other costs", "otherCosts"],
            ] as const).map(([label, k]) => (
              <tr key={k} className={lineClass}>
                <th className="py-1.5 pr-2 text-left font-medium">{label}</th>
                {summary.map((m) => <td key={m.month} className="px-1 py-1.5 text-right">{whole(m[k])}</td>)}
                <td className="py-1.5 pl-2 text-right font-medium">{whole(total(k))}</td>
              </tr>
            ))}
            <tr className={`${lineClass} font-semibold`}>
              <th className="py-1.5 pr-2 text-left">Net profit</th>
              {summary.map((m) => <td key={m.month} className={`px-1 py-1.5 text-right ${m.netProfit < 0n ? "text-bad" : ""}`}>{whole(m.netProfit)}</td>)}
              <td className="py-1.5 pl-2 text-right">{whole(total("netProfit"))}</td>
            </tr>
            <tr className={`${lineClass} text-muted`}>
              <th className="py-1.5 pr-2 text-left font-medium">Last year&apos;s profit</th>
              {summary.map((m) => (
                <td key={m.month} className="px-1 py-1.5 text-right">
                  <Link href={pl(shiftYear(m.month))} className="hover:text-accent hover:underline">{whole(m.lastYearNetProfit)}</Link>
                </td>
              ))}
              <td className="py-1.5 pl-2 text-right">{whole(total("lastYearNetProfit"))}</td>
            </tr>
            {budget.size ? (
              <tr className="text-muted">
                <th className="py-1.5 pr-2 text-left font-medium">Budget profit</th>
                {summary.map((m) => {
                  const b = budget.get(m.month);
                  return <td key={m.month} className="px-1 py-1.5 text-right">{b ? whole(b.netProfit) : "–"}</td>;
                })}
                <td className="py-1.5 pl-2 text-right">{whole([...budget.values()].reduce((s, b) => s + b.netProfit, 0n))}</td>
              </tr>
            ) : null}
          </tbody>
        </table>

        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-accent">Every account and how it was forecast</summary>
          <table className="mt-2 w-full min-w-[64rem] text-xs">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="py-1.5 pr-2 font-medium">Account</th>
                <th className="py-1.5 pr-2 font-medium">How</th>
                {targets.map((m) => <th key={m} className="px-1 py-1.5 text-right font-medium">{monthName(m)}</th>)}
                <th className="py-1.5 pl-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((r) => (
                <tr key={r.code} className={lineClass}>
                  <td className="py-1 pr-2">{r.code} {r.name}</td>
                  <td className="py-1 pr-2 text-muted">{r.method}</td>
                  {r.months.map((v, i) => <td key={i} className="px-1 py-1 text-right">{whole(v)}</td>)}
                  <td className="py-1 pl-2 text-right">{whole(r.months.reduce((s, v) => s + v, 0n))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        <p className="mt-3 text-xs text-muted">
          How: sales follow the seasons, each month being the same month last year × how the last three months ran against a year earlier.
          Discounts, food, labor, card and franchise fees stay at their share of sales over the last 12 months. Other costs are their monthly
          average over the last 12 months (a yearly bill is spread out). A forecast is a guide, not a promise: check it against what you know is coming.
        </p>
      </section>

      {days && days.shops.length > 0 ? (
        <section id="days" className={`${card} overflow-x-auto`}>
          <h2 className="text-sm font-semibold">Next 14 days{shop ? `: ${shop.name}` : ""}</h2>
          <p className="mb-3 text-xs text-muted">
            Expected net sales: the same weekday last year × each shop&apos;s last 4 weeks against a year earlier
            {days.shops.some((s) => s.trendBp !== 0)
              ? ` (${days.shops.map((s) => `${s.name} ${s.trendBp >= 0 ? "+" : "−"}${formatBps(Math.abs(s.trendBp))}`).join(", ")})`
              : " (not enough sales in the last 4 weeks for a trend, so last year as it was)"}
            ; the budget when last year has nothing, else the same weekday in recent weeks.
            Hours{showWages ? ", wages and labor %" : ""} come from the{" "}
            <Link href="/schedule" className="text-accent hover:underline">schedule</Link>
            {showWages ? " (pay rate of the day, overtime over 40 hours a week; no employer taxes or tips)" : ""}.
          </p>
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-1.5 pr-3 font-medium">Day</th>
                <th className="py-1.5 pr-3 text-right font-medium">Expected sales</th>
                <th className="py-1.5 pr-3 text-right font-medium">Scheduled hours</th>
                {showWages ? <th className="py-1.5 pr-3 text-right font-medium">Wages</th> : null}
                {showWages ? <th className="py-1.5 pr-3 text-right font-medium">Labor %</th> : null}
                <th className="py-1.5 font-medium">Note</th>
              </tr>
            </thead>
            <tbody>
              {days.rows.map((r) => {
                const note = days.notes.find((n) => n.date === r.date);
                const bases = [...new Set([...r.shops.values()].flatMap((c) => (c.sales ? [c.sales.basis] : [])))];
                const over = days.targetBp !== null && r.laborBp !== null && r.laborBp > days.targetBp;
                return (
                  <tr key={r.date} className="border-b border-line/60">
                    <td className="py-1.5 pr-3">{new Date(`${r.date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })}</td>
                    <td className="py-1.5 pr-3 text-right" title={bases.length ? `From ${bases.join(", ")}` : undefined}>
                      {r.sales > 0n ? whole(r.sales) : "–"}
                      {r.unknownShops > 0 && r.sales > 0n ? <span className="text-xs text-muted"> ({r.unknownShops} shop{r.unknownShops === 1 ? "" : "s"} unknown)</span> : null}
                    </td>
                    <td className="py-1.5 pr-3 text-right">{r.minutes ? (r.minutes / 60).toFixed(1) : "–"}</td>
                    {showWages ? <td className="py-1.5 pr-3 text-right">{r.wages ? whole(r.wages) : "–"}</td> : null}
                    {showWages ? <td className={`py-1.5 pr-3 text-right ${over ? "text-bad" : ""}`}>{r.laborBp === null || !r.wages ? "–" : formatBps(r.laborBp)}</td> : null}
                    <td className={`py-1.5 text-xs ${note?.tone === "bad" ? "text-bad" : "text-warn"}`}>{note?.text ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {showWages && days.targetBp !== null ? <p className="mt-2 text-xs text-muted">Labor target {formatBps(days.targetBp)} (set on the Schedule page).</p> : null}
        </section>
      ) : null}

      {cash ? (
        <section id="cash" className={`${card} overflow-x-auto`}>
          <h2 className="text-sm font-semibold">Cash, next 13 weeks</h2>
          <p className="mb-3 text-xs text-muted">
            Starts from <Link href={`/bank?entity=${scope.key}`} className="text-accent hover:underline">today&apos;s cash in the bank accounts</Link>: {fmt(cash.position.cash)}.
            Each week adds its days&apos; share of forecast sales less the costs paid as they happen (not depreciation), takes the{" "}
            <Link href={`/bills/pay?entity=${scope.key}`} className="text-accent hover:underline">open bills</Link> on their due dates and adds open invoices
            when customers should pay, and takes the principal of scheduled{" "}
            <Link href={`/loans?entity=${scope.key}`} className="text-accent hover:underline">loan payments</Link> (their interest is already in the
            costs). Overdue bills and invoices count in the first week. Owner draws and tax payments aren&apos;t included.
          </p>
          <table className="w-full min-w-[48rem] text-xs">
            <thead>
              <tr className="border-b border-line text-left text-muted">
                <th className="py-1.5 font-medium">Week</th>
                <th className="py-1.5 text-right font-medium">Sales</th>
                <th className="py-1.5 text-right font-medium">Costs</th>
                <th className="py-1.5 text-right font-medium">Bills due</th>
                <th className="py-1.5 text-right font-medium">Invoices due</th>
                <th className="py-1.5 text-right font-medium">Loan principal</th>
                <th className="py-1.5 text-right font-medium">Change</th>
                <th className="py-1.5 text-right font-medium">Cash at the end</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {cash.weeks.map((w) => (
                <tr key={w.from} className={lineClass}>
                  <td className="py-1.5">{shortDay(w.from)} – {shortDay(w.to)}</td>
                  <td className="py-1.5 text-right">{whole(w.sales)}</td>
                  <td className="py-1.5 text-right">−{whole(w.costs)}</td>
                  <td className="py-1.5 text-right">{w.bills ? `−${whole(w.bills)}` : "–"}</td>
                  <td className="py-1.5 text-right">{w.invoices ? whole(w.invoices) : "–"}</td>
                  <td className="py-1.5 text-right">{w.loans ? `−${whole(w.loans)}` : "–"}</td>
                  <td className={`py-1.5 text-right ${w.net < 0n ? "text-bad" : "text-good"}`}>{w.net >= 0n ? "+" : "−"}{whole(w.net < 0n ? -w.net : w.net)}</td>
                  <td className={`py-1.5 text-right font-medium ${w.closing < 0n ? "text-bad" : ""}`}>{whole(w.closing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {isAdmin ? (
        <form id="budget" action={saveAsBudgetAction} className={`${card} flex flex-wrap items-end gap-3`}>
          <input type="hidden" name="entity" value={scope.key} />
          {shop ? <input type="hidden" name="shop" value={shop.id} /> : null}
          {Object.entries(typed).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
          <div className="w-full">
            <h2 className="text-sm font-semibold">Use as the budget</h2>
            <p className="text-xs text-muted">
              Saves this forecast{anyChange ? ", with the what-if changes," : ""} as the budget for {shop ? shop.name : "the whole company"}: every income and cost
              account, all 12 months, in whole dollars. It replaces what is there; the change is recorded in the audit log, and you can still edit it on{" "}
              <Link href="/reports/budget/edit" className="text-accent hover:underline">the budget screen</Link>.
            </p>
          </div>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Year</span>
            <select name="year" className={inputClass} defaultValue={String(years.at(-1))}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="confirm" value="yes" /> Replace that budget
          </label>
          <button className="rounded-md border border-line px-4 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">Save as budget</button>
        </form>
      ) : null}
    </div>
  );
}
