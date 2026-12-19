import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { requireMember } from "@/lib/session";
import { todayText } from "@/modules/payroll/payroll-data";
import { quarterOf } from "@/modules/payroll/tax-dates";
import { w3, type FormLine } from "@/modules/payroll/tax-export";
import { loadTaxYear, taxFigures } from "@/modules/payroll/tax-export-data";
import type { TaxFile } from "@/modules/payroll/tax-files";
import { canSeePayroll, longDate, one, payrollCompany, PayrollNotAllowed, usd } from "../shared";

export default function PayrollTaxesPage({ searchParams }: PageProps<"/payroll/taxes">) {
  return (
    <>
      <PageHeader
        title="Payroll taxes"
        description="What to deposit and file, worked out from approved pay runs. Your payroll service or accountant files them: nothing is sent from here."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <TaxesView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const card = "rounded-[10px] border border-line bg-panel";
const pill = (on: boolean) =>
  `rounded-lg px-3 py-1.5 text-sm ${on ? "bg-accent text-white" : "border border-line bg-panel text-ink hover:bg-page"}`;
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
const amountOf = (a: bigint | number) => (typeof a === "number" ? String(a) : usd(a));

function daysLabel(due: string, today: string) {
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return <span className="text-muted">date passed</span>;
  if (days === 0) return <span className="font-medium text-bad">due today</span>;
  return <span className={days <= 7 ? "font-medium text-warn" : "text-muted"}>in {days} day{days === 1 ? "" : "s"}</span>;
}

function Download({ href, label = "Download CSV" }: { href: string; label?: string }) {
  return (
    <a href={href} className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-medium text-ink hover:bg-page">
      {label}
    </a>
  );
}

function SectionHead({ title, sub, href }: { title: string; sub?: React.ReactNode; href: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
      <div>
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {sub ? <p className="text-xs text-muted">{sub}</p> : null}
      </div>
      <div className="ml-auto">
        <Download href={href} />
      </div>
    </div>
  );
}

function LinesTable({ lines }: { lines: readonly FormLine[] }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {lines.map((l) => (
          <tr key={l.line} className="border-b border-line last:border-0">
            <td className="w-32 whitespace-nowrap px-5 py-2 text-xs text-muted">Line {l.line}</td>
            <td className="px-3 py-2 text-ink">{l.label}</td>
            <td className="px-5 py-2 text-right tabular-nums text-ink">{amountOf(l.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Notes({ notes }: { notes: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-1 px-5 py-3 text-xs text-muted">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

async function TaxesView({ searchParams }: { searchParams: PageProps<"/payroll/taxes">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return <PayrollNotAllowed />;
  const params = await searchParams;
  const { entities, entity } = await payrollCompany(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  const today = todayText();
  const thisYear = Number(today.slice(0, 4));
  const askedYear = Number(one(params.year));
  const year = askedYear >= 2000 && askedYear <= thisYear + 1 ? askedYear : thisYear;
  const askedQuarter = Number(one(params.quarter));
  const quarter = askedQuarter >= 1 && askedQuarter <= 4 ? askedQuarter : year === thisYear ? quarterOf(today) : 4;

  const data = await loadTaxYear(entity.id, year);
  const f = taxFigures(data, quarter);
  const forms = [...f.w2].sort((a, b) => {
    const pa = data.people.get(a.employeeId);
    const pb = data.people.get(b.employeeId);
    return `${pa?.lastName} ${pa?.firstName}`.localeCompare(`${pb?.lastName} ${pb?.firstName}`);
  });
  const totals = w3(forms);
  const multi = entities.length > 1;
  const link = (y: number, q: number) => `/payroll/taxes?${multi ? `entity=${entity.id}&` : ""}year=${y}&quarter=${q}`;
  const file = (name: TaxFile) => `/payroll/taxes/export?entity=${entity.id}&year=${year}&quarter=${quarter}&file=${name}`;
  const years = [...new Set([...data.yearsWithRuns, thisYear])].sort();
  const draftsInQuarter = data.drafts.filter((d) => quarterOf(d.payDate) === quarter);
  const runsInQuarter = data.runs.filter((r) => quarterOf(r.payDate) === quarter);
  const quarterDeposits = f.deposits.reduce((s, d) => s + d.total, 0n);
  const stateWithheld = f.states.reduce((s, st) => s + st.withheld, 0n);
  const schedule = data.settings.depositSchedule;
  const q = `Q${quarter} ${year}`;
  const runLink = (id: string, text: string) => (
    <Link key={id} href={`/payroll/runs/${id}`} className="text-accent hover:underline">
      {text}
    </Link>
  );

  const warnings: React.ReactNode[] = [];
  if (!data.settings.federalEin) warnings.push(<>No federal EIN yet: add it in <Link href="/payroll/settings" className="underline">payroll settings</Link> before filing.</>);
  if (data.ratesMissing) warnings.push(<>The tax rates file has no {year} rates yet, so the newest year&apos;s limits are used.</>);
  if (draftsInQuarter.length > 0) {
    warnings.push(
      <>
        Not counted until approved:{" "}
        {draftsInQuarter.map((d, i) => (
          <span key={d.id}>
            {i > 0 ? ", " : ""}
            {runLink(d.id, `draft paid ${longDate(d.payDate)}`)}
          </span>
        ))}
        .
      </>,
    );
  }
  warnings.push(<>Social Security numbers aren&apos;t stored in Augustan yet: the W-2 file needs them added before filing.</>);

  return (
    <div className="mt-6 flex flex-col gap-6">
      <Link href={`/payroll${multi ? `?entity=${entity.id}` : ""}`} className="text-sm text-accent hover:underline">
        ‹ Payroll
      </Link>

      <div className="flex flex-wrap items-center gap-2">
        {multi
          ? entities.map((e) => (
              <Link key={e.id} href={`/payroll/taxes?entity=${e.id}&year=${year}&quarter=${quarter}`} className={pill(e.id === entity.id)}>
                {e.name}
              </Link>
            ))
          : null}
        {years.map((y) => (
          <Link key={y} href={link(y, y === year ? quarter : y === thisYear ? quarterOf(today) : 4)} className={pill(y === year)}>
            {y}
          </Link>
        ))}
        <span className="mx-1 h-5 w-px bg-line" />
        {[1, 2, 3, 4].map((n) => (
          <Link key={n} href={link(year, n)} className={pill(n === quarter)}>
            Q{n}
          </Link>
        ))}
      </div>

      <ul className="flex flex-col gap-1 rounded-[10px] border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
        {warnings.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className={`${card} p-5`}>
          <p className="text-sm text-muted">Federal deposits, {q}</p>
          <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">{usd(quarterDeposits)}</p>
          <p className="mt-1 text-xs text-muted">{schedule === "MONTHLY" ? "Monthly depositor" : "Semiweekly depositor"} (change in settings)</p>
        </div>
        <div className={`${card} p-5`}>
          <p className="text-sm text-muted">Form 941, {q}</p>
          <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">{usd(f.f941.totalTax)}</p>
          <p className="mt-1 text-xs text-muted">
            due {longDate(f.f941.due)} · {daysLabel(f.f941.due, today)}
          </p>
        </div>
        <div className={`${card} p-5`}>
          <p className="text-sm text-muted">State income tax withheld, {q}</p>
          <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">{usd(stateWithheld)}</p>
          <p className="mt-1 text-xs text-muted">{f.states.map((s) => s.state).join(", ") || data.settings.workState} · due dates set by the state</p>
        </div>
        <div className={`${card} p-5`}>
          <p className="text-sm text-muted">Federal unemployment (FUTA), {year}</p>
          <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">{usd(f.f940.totalTax)}</p>
          <p className="mt-1 text-xs text-muted">
            Form 940 due {longDate(f.f940.due)}
          </p>
        </div>
      </div>

      <p className="text-sm text-muted">
        {runsInQuarter.length === 0 ? (
          <>No approved pay runs paid in {q}.</>
        ) : (
          <>
            From {runsInQuarter.length} approved pay run{runsInQuarter.length === 1 ? "" : "s"} paid in {q}:{" "}
            {runsInQuarter.map((r, i) => (
              <span key={r.id}>
                {i > 0 ? ", " : ""}
                {runLink(r.id, `${longDate(r.periodStart)} – ${longDate(r.periodEnd)} (paid ${longDate(r.payDate)}, ${r.people} people)`)}
              </span>
            ))}
            .
          </>
        )}
      </p>

      <section className={card}>
        <SectionHead
          title={`Federal tax deposits, ${q}`}
          sub="Income tax withheld plus both halves of Social Security and Medicare, paid through EFTPS by the due date."
          href={file("deposits")}
        />
        {f.deposits.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">Nothing to deposit for {q}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr className="border-b border-line">
                  <th className="px-5 py-2 font-medium">Due</th>
                  <th className="px-3 py-2 font-medium">Paydays</th>
                  <th className="px-3 py-2 text-right font-medium">Federal income tax</th>
                  <th className="px-3 py-2 text-right font-medium">Social Security</th>
                  <th className="px-3 py-2 text-right font-medium">Medicare</th>
                  <th className="px-5 py-2 text-right font-medium">To deposit</th>
                </tr>
              </thead>
              <tbody>
                {f.deposits.map((d) => (
                  <tr key={d.due} className="border-b border-line last:border-0">
                    <td className="px-5 py-2 text-ink">
                      {longDate(d.due)} <span className="text-xs">· {daysLabel(d.due, today)}</span>
                      {d.nextDay ? <span className="block text-xs text-bad">$100,000 or more: next business day</span> : null}
                    </td>
                    <td className="px-3 py-2">
                      {d.payDates.map((p, i) => (
                        <span key={p}>
                          {i > 0 ? ", " : ""}
                          {runLink(data.runs.find((r) => r.payDate === p)?.id ?? d.payRunIds[0], longDate(p))}
                        </span>
                      ))}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{usd(d.federalIncomeTax)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{usd(d.socialSecurity)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{usd(d.medicare)}</td>
                    <td className="px-5 py-2 text-right font-medium tabular-nums text-ink">{usd(d.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={card}>
        <SectionHead title={`Form 941, ${q}`} sub={`Employer's quarterly federal tax return · due ${longDate(f.f941.due)}`} href={file("941")} />
        <LinesTable lines={f.f941.lines} />
        <div className="border-t border-line px-5 py-3 text-sm">
          <p className="mb-1 font-medium text-ink">Line 16: tax owed each month</p>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-muted">
            {f.f941.months.map((m) => (
              <span key={m.month}>
                {monthName(m.month)} <span className="tabular-nums text-ink">{usd(m.amount)}</span>
              </span>
            ))}
          </div>
          {schedule === "SEMIWEEKLY" ? <p className="mt-1 text-xs text-muted">Semiweekly depositors file Schedule B instead: the CSV lists the tax by payday.</p> : null}
        </div>
        <Notes notes={f.f941.notes} />
      </section>

      {f.states.length > 0 ? (
        <section className={card}>
          <SectionHead
            title={`State withholding and unemployment, ${q}`}
            sub="Return due dates and how often to file depend on the state and how much is withheld."
            href={file("state")}
          />
          {f.states.map((s) => (
            <table key={s.state} className="w-full text-sm">
              <tbody>
                <tr className="border-b border-line">
                  <td className="px-5 py-2 text-ink">{s.state} income tax withheld</td>
                  <td className="px-3 py-2 text-xs text-muted">{s.months.map((m) => `${monthName(m.month)} ${usd(m.amount)}`).join(" · ")}</td>
                  <td className="px-5 py-2 text-right tabular-nums text-ink">{usd(s.withheld)}</td>
                </tr>
                <tr className="border-b border-line">
                  <td className="px-5 py-2 text-ink">Unemployment: wages paid</td>
                  <td className="px-3 py-2 text-xs text-muted">{s.people.length} people (per-person list in the CSV)</td>
                  <td className="px-5 py-2 text-right tabular-nums text-ink">{usd(s.wages)}</td>
                </tr>
                <tr className="border-b border-line">
                  <td className="px-5 py-2 text-ink">Unemployment: taxable wages</td>
                  <td className="px-3 py-2 text-xs text-muted">
                    {s.taxableUnemploymentWages === null ? (
                      <>
                        Enter the state&apos;s wage base and your rate in <Link href="/payroll/settings" className="text-accent hover:underline">payroll settings</Link>
                      </>
                    ) : (
                      "Up to the state's wage base per person this year"
                    )}
                  </td>
                  <td className="px-5 py-2 text-right tabular-nums text-ink">{s.taxableUnemploymentWages === null ? "–" : usd(s.taxableUnemploymentWages)}</td>
                </tr>
                <tr className="border-b border-line last:border-0">
                  <td className="px-5 py-2 text-ink">Unemployment tax</td>
                  <td className="px-3 py-2" />
                  <td className="px-5 py-2 text-right tabular-nums text-ink">{usd(s.unemploymentTax)}</td>
                </tr>
              </tbody>
            </table>
          ))}
        </section>
      ) : null}

      <section className={card}>
        <SectionHead title={`Form 940, ${year}`} sub={`Federal unemployment (FUTA) for the year so far · due ${longDate(f.f940.due)}`} href={file("940")} />
        <LinesTable lines={f.f940.lines} />
        <div className="border-t border-line px-5 py-3 text-sm">
          <p className="mb-1 font-medium text-ink">Line 16: FUTA owed each quarter</p>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-muted">
            {f.f940.quarters.map((x) => (
              <span key={x.quarter}>
                Q{x.quarter} <span className="tabular-nums text-ink">{usd(x.amount)}</span>
                {x.depositDue ? <span className="text-xs"> · deposit by {longDate(x.depositDue)}</span> : null}
              </span>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">A FUTA deposit is due only once more than $500 is owed; smaller amounts carry over, or are paid with the 940.</p>
        </div>
        <Notes notes={f.f940.notes} />
      </section>

      <section className={card}>
        <SectionHead
          title={`W-2s, ${year}`}
          sub={`One per person paid this year (so far) · to employees and the Social Security Administration by ${longDate(f.f940.due)}`}
          href={file("w2")}
        />
        {forms.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">No one was paid in {year}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr className="border-b border-line">
                  <th className="px-5 py-2 font-medium">Employee</th>
                  <th className="px-3 py-2 text-right font-medium" title="Wages, tips, other compensation">Box 1</th>
                  <th className="px-3 py-2 text-right font-medium" title="Federal income tax withheld">Box 2</th>
                  <th className="px-3 py-2 text-right font-medium" title="Social Security wages">Box 3</th>
                  <th className="px-3 py-2 text-right font-medium" title="Social Security tax withheld">Box 4</th>
                  <th className="px-3 py-2 text-right font-medium" title="Medicare wages and tips">Box 5</th>
                  <th className="px-3 py-2 text-right font-medium" title="Medicare tax withheld">Box 6</th>
                  <th className="px-3 py-2 text-right font-medium" title="Social Security tips">Box 7</th>
                  <th className="px-3 py-2 text-right font-medium" title="Uncollected Social Security (A) and Medicare (B) on tips">Box 12 A / B</th>
                  <th className="px-5 py-2 text-right font-medium" title="State income tax">Box 17</th>
                </tr>
              </thead>
              <tbody>
                {forms.map((w) => {
                  const p = data.people.get(w.employeeId);
                  return (
                    <tr key={w.employeeId} className="border-b border-line">
                      <td className="px-5 py-2">
                        <Link href={`/payroll/employees/${w.employeeId}`} className="text-accent hover:underline">
                          {p ? `${p.lastName}, ${p.firstName}` : "Unknown"}
                        </Link>
                        <span className="block text-xs text-muted">{p?.shop}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(w.box1)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(w.box2)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(w.box3)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(w.box4)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(w.box5)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(w.box6)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(w.box7)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {w.box12A === 0n && w.box12B === 0n ? <span className="text-muted">–</span> : `${usd(w.box12A)} / ${usd(w.box12B)}`}
                      </td>
                      <td className="px-5 py-2 text-right tabular-nums">{usd(w.states.reduce((s, x) => s + x.tax, 0n))}</td>
                    </tr>
                  );
                })}
                <tr className="font-medium text-ink">
                  <td className="px-5 py-2">W-3 totals ({totals.count})</td>
                  <td className="px-3 py-2 text-right tabular-nums">{usd(totals.box1)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{usd(totals.box2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{usd(totals.box3)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{usd(totals.box4)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{usd(totals.box5)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{usd(totals.box6)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{usd(totals.box7)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {usd(totals.box12A)} / {usd(totals.box12B)}
                  </td>
                  <td className="px-5 py-2 text-right tabular-nums">{usd(totals.stateTax)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
