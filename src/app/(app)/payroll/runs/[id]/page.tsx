import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { hoursText, isEmptyLine, runTotals, splitWarnings, weeksIn, whyNotApprovable } from "@/modules/payroll/pay-runs";
import { formatEntryNumber } from "@/modules/finance/journal";
import { dayText, posTipsByShop } from "@/modules/payroll/payroll-data";
import { amountText, canSeePayroll, longDate, PayrollNotAllowed, perHour, statusBadge, statusLabel, usd } from "../../shared";
import { DraftActions, PayRunGrid, VoidRun, type GridShop } from "../run-forms";

export default function PayRunPage({ params }: PageProps<"/payroll/runs/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
      <PayRunView params={params} />
    </Suspense>
  );
}

const hoursLabel = (h: number) => (h === 0 ? "0" : hoursText(h));

async function PayRunView({ params }: { params: PageProps<"/payroll/runs/[id]">["params"] }) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return <PayrollNotAllowed />;
  const { id } = await params;
  const run = await db.payRun.findFirst({
    where: { id, entity: { organizationId: organization.id } },
    include: {
      journalEntry: { select: { id: true, number: true } },
      voidEntry: { select: { id: true, number: true } },
      lines: {
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, jobTitle: true } },
          location: { select: { id: true, name: true, code: true } },
        },
        orderBy: [{ location: { code: "asc" } }, { employee: { lastName: "asc" } }, { employee: { firstName: "asc" } }],
      },
    },
  });
  if (!run) notFound();
  const start = dayText(run.periodStart);
  const end = dayText(run.periodEnd);
  const weeks = weeksIn(run.payFrequency);
  const editable = run.status === "DRAFT";
  const totals = runTotals(run.lines);
  const { runWide, perLine } = splitWarnings(run.lines);
  const posTips = editable ? await posTipsByShop(run.entityId, start, end) : new Map<string, bigint>();
  const cash = run.cardTipPayout === "CASH_DEPOSIT";

  // One section per shop, in the order the lines come (by shop code).
  const shops: GridShop[] = [];
  run.lines.forEach((l, i) => {
    let shop = shops.find((s) => s.id === l.locationId);
    if (!shop) {
      const tips = posTips.get(l.locationId) ?? 0n;
      shop = { id: l.locationId, name: l.location.name, posTips: tips > 0n ? usd(tips) : null, gross: "", net: "", hours: "", rows: [] };
      shops.push(shop);
    }
    const values: Record<string, string> = {
      reg: hoursText(l.regularHours),
      ot: hoursText(l.overtimeHours),
      card: amountText(l.cardTips),
      cash: amountText(l.cashTips),
    };
    for (let w = 0; w < weeks; w++) values[`w${w}`] = hoursText(l.weekHours[w] ?? 0);
    const empty = isEmptyLine(l);
    shop.rows.push({
      id: l.id,
      name: `${l.employee.firstName} ${l.employee.lastName}`,
      href: `/payroll/employees/${l.employee.id}`,
      stubHref: empty ? null : `/payroll/runs/${run.id}/stubs?line=${l.id}`,
      rate: `${perHour(l.hourlyRate)}${l.employee.jobTitle ? ` · ${l.employee.jobTitle}` : ""}${l.overtimeHours > 0 ? ` · ${hoursText(l.overtimeHours)} hrs overtime` : ""}`,
      values,
      gross: empty ? "–" : usd(l.grossPay),
      withheld: empty ? "–" : usd(l.federalIncomeTax + l.socialSecurity + l.medicare + l.stateIncomeTax),
      net: empty ? "–" : usd(l.netPay),
      fromCash: l.cardTipsFromCash > 0n ? usd(l.cardTipsFromCash) : null,
      warnings: perLine[i],
      empty,
    });
  });
  for (const shop of shops) {
    const t = runTotals(run.lines.filter((l) => l.locationId === shop.id));
    shop.gross = usd(t.grossPay);
    shop.net = usd(t.netPay);
    shop.hours = hoursLabel(t.hours);
  }

  const withheld = run.lines.reduce(
    (s, l) => ({
      federal: s.federal + l.federalIncomeTax,
      ss: s.ss + l.socialSecurity,
      medicare: s.medicare + l.medicare,
      state: s.state + l.stateIncomeTax,
    }),
    { federal: 0n, ss: 0n, medicare: 0n, state: 0n },
  );
  const employer = run.lines.reduce(
    (s, l) => ({
      ss: s.ss + l.employerSocialSecurity,
      medicare: s.medicare + l.employerMedicare,
      futa: s.futa + l.employerFuta,
      sui: s.sui + l.employerStateUnemployment,
    }),
    { ss: 0n, medicare: 0n, futa: 0n, sui: 0n },
  );

  return (
    <>
      <PageHeader
        title={`Pay run: ${longDate(start)} – ${longDate(end)}`}
        description={`Paid ${longDate(dayText(run.payDate))} · ${run.workState} · ${run.ratesYear} tax rates · card tips ${cash ? "from the day's cash" : "with the paycheck"}`}
      />
      <div className="mt-6 flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/payroll/runs" className="text-sm text-accent hover:underline">
            ‹ Pay runs
          </Link>
          <span className={statusBadge[run.status]}>{statusLabel[run.status]}</span>
          {run.status === "APPROVED" && run.approvedAt ? (
            <span className="text-sm text-muted">
              approved {run.approvedAt.toISOString().slice(0, 10)}
              {run.journalEntry ? (
                <>
                  {" "}· in the books as{" "}
                  <Link href={`/transactions/${run.journalEntry.id}`} className="text-accent hover:underline">
                    {formatEntryNumber(run.journalEntry.number)}
                  </Link>
                </>
              ) : null}
            </span>
          ) : null}
          {run.status === "VOID" ? <span className="text-sm text-muted">Voided: {run.voidReason}</span> : null}
          {run.status === "APPROVED" && totals.people > 0 ? (
            <Link href={`/payroll/runs/${run.id}/direct-deposit`} className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-medium text-ink hover:bg-page">
              Direct deposit{run.directDepositLockedAt ? " (file made)" : ""}
            </Link>
          ) : null}
          {totals.people > 0 ? (
            <a
              href={`/payroll/runs/${run.id}/stubs`}
              target="_blank"
              rel="noopener"
              className="ml-auto rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-medium text-ink hover:bg-page"
            >
              {run.status === "DRAFT" ? "Preview pay stubs (PDF)" : `Pay stubs for ${totals.people} people (PDF)`}
            </a>
          ) : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Tile label="People paid" value={String(totals.people)} note={`${hoursLabel(totals.hours)} hours, ${hoursLabel(totals.overtimeHours)} overtime`} />
          <Tile label="Gross pay" value={usd(totals.grossPay)} note={`includes ${usd(totals.tips)} of tips`} />
          <Tile label="Take-home pay" value={usd(totals.netPay)} note={cash && totals.cardTipsFromCash > 0n ? `plus ${usd(totals.cardTipsFromCash)} card tips from cash` : `after ${usd(totals.withheld)} withheld`} />
          <Tile label="Cost to the business" value={usd(totals.totalCost)} note={`gross pay + ${usd(totals.employerTaxes)} employer taxes`} />
        </div>

        <section className="grid gap-4 rounded-[10px] border border-line bg-panel p-5 text-sm sm:grid-cols-2">
          <div>
            <h2 className="font-semibold text-ink">Withheld from staff</h2>
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-1 tabular-nums">
              <dt className="text-muted">Federal income tax</dt>
              <dd className="text-right">{usd(withheld.federal)}</dd>
              <dt className="text-muted">Social Security</dt>
              <dd className="text-right">{usd(withheld.ss)}</dd>
              <dt className="text-muted">Medicare</dt>
              <dd className="text-right">{usd(withheld.medicare)}</dd>
              <dt className="text-muted">State income tax</dt>
              <dd className="text-right">{usd(withheld.state)}</dd>
            </dl>
          </div>
          <div>
            <h2 className="font-semibold text-ink">Paid by the business</h2>
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-1 tabular-nums">
              <dt className="text-muted">Social Security (match)</dt>
              <dd className="text-right">{usd(employer.ss)}</dd>
              <dt className="text-muted">Medicare (match)</dt>
              <dd className="text-right">{usd(employer.medicare)}</dd>
              <dt className="text-muted">Federal unemployment (FUTA)</dt>
              <dd className="text-right">{usd(employer.futa)}</dd>
              <dt className="text-muted">State unemployment</dt>
              <dd className="text-right">{usd(employer.sui)}</dd>
            </dl>
          </div>
        </section>

        {runWide.length > 0 || run.note ? (
          <section className="flex flex-col gap-1 rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn">
            {runWide.map((w) => (
              <p key={w}>{w}</p>
            ))}
            {run.note
              .split("\n")
              .filter(Boolean)
              .map((n) => (
                <p key={n}>{n}</p>
              ))}
          </section>
        ) : null}

        {run.lines.length === 0 ? (
          <p className="rounded-[10px] border border-line bg-panel px-5 py-6 text-sm text-muted">Nobody worked here during this period.</p>
        ) : (
          <PayRunGrid runId={run.id} weeks={weeks} editable={editable} shops={shops} cardTipsFromCash={cash} />
        )}

        <section className="rounded-[10px] border border-line bg-panel p-5">
          {run.status === "DRAFT" ? (
            <DraftActions runId={run.id} blocked={whyNotApprovable(run, run.lines)} />
          ) : run.status === "APPROVED" ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-muted">
                Approved: these amounts are fixed.{" "}
                {run.journalEntry ? (
                  <>
                    Recorded in the books as{" "}
                    <Link href={`/transactions/${run.journalEntry.id}`} className="text-accent hover:underline">
                      {formatEntryNumber(run.journalEntry.number)}
                    </Link>{" "}
                    (wages, card tips paid out and payroll taxes; what&apos;s owed stays in 2300 Payroll liabilities until your
                    payroll service pays it).
                  </>
                ) : (
                  "Not recorded in the books (approved before payroll entries were added)."
                )}{" "}
                Pay staff through your payroll service.
              </p>
              <VoidRun runId={run.id} />
            </div>
          ) : (
            <p className="text-sm text-muted">
              This pay run was voided. It stays here for the record.
              {run.voidEntry ? (
                <>
                  {" "}Its entry was reversed by{" "}
                  <Link href={`/transactions/${run.voidEntry.id}`} className="text-accent hover:underline">
                    {formatEntryNumber(run.voidEntry.number)}
                  </Link>
                  .
                </>
              ) : null}
            </p>
          )}
        </section>
      </div>
    </>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-[10px] border border-line bg-panel px-5 py-4">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </div>
  );
}
