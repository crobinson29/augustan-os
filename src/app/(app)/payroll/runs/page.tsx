import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { addDays } from "@/modules/payroll/employees";
import { nextPeriodStart, periodEndFor, runTotals } from "@/modules/payroll/pay-runs";
import { dayText, loadPayrollSettings, todayText } from "@/modules/payroll/payroll-data";
import { canSeePayroll, longDate, one, payrollCompany, PayrollNotAllowed, statusBadge, statusLabel, usd } from "../shared";
import { StartRunForm } from "./run-forms";

export default function PayRunsPage({ searchParams }: PageProps<"/payroll/runs">) {
  return (
    <>
      <PageHeader title="Pay runs" description="Hours and tips for each pay period, turned into paychecks." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <RunsView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** A suggested first day for the next run: the day after the last run, or two weeks back. */
function suggestedStart(frequency: "WEEKLY" | "BIWEEKLY" | "SEMIMONTHLY" | "MONTHLY", lastEnd: string | null, today: string): string {
  if (lastEnd) return nextPeriodStart(lastEnd);
  if (frequency === "WEEKLY") return addDays(today, -7);
  if (frequency === "BIWEEKLY") return addDays(today, -14);
  const [y, m, d] = today.split("-").map(Number);
  const prevMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  if (frequency === "MONTHLY") return `${prevMonth}-01`;
  return d > 15 ? `${today.slice(0, 7)}-01` : `${prevMonth}-16`;
}

async function RunsView({ searchParams }: { searchParams: PageProps<"/payroll/runs">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return <PayrollNotAllowed />;
  const params = await searchParams;
  const { entities, entity } = await payrollCompany(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  const settings = await loadPayrollSettings(entity.id);
  const runs = await db.payRun.findMany({
    where: { entityId: entity.id },
    orderBy: { periodStart: "desc" },
    take: 60,
    include: { lines: true },
  });
  const lastEnd = runs.find((r) => r.status !== "VOID")?.periodEnd;
  const start = suggestedStart(settings.payFrequency, lastEnd ? dayText(lastEnd) : null, todayText());
  const ended = periodEndFor(settings.payFrequency, start);
  const payDate = "end" in ended ? addDays(ended.end, 6) : start;
  const q = entities.length > 1 ? `?entity=${entity.id}` : "";

  return (
    <div className="mt-6 flex flex-col gap-6">
      <Link href={`/payroll${q}`} className="text-sm text-accent hover:underline">
        ‹ Payroll
      </Link>
      <section className="max-w-3xl rounded-[10px] border border-line bg-panel p-5">
        <h2 className="mb-3 text-sm font-semibold text-ink">Start a pay run</h2>
        <StartRunForm entityId={entity.id} frequency={settings.payFrequency} start={start} payDate={payDate} />
      </section>

      <section className="rounded-[10px] border border-line bg-panel">
        <h2 className="border-b border-line px-5 py-3 text-sm font-semibold text-ink">Pay runs</h2>
        {runs.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">No pay runs yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr className="border-b border-line">
                  <th className="px-5 py-2 font-medium">Pay period</th>
                  <th className="px-3 py-2 font-medium">Pay date</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">People</th>
                  <th className="px-3 py-2 text-right font-medium">Gross pay</th>
                  <th className="px-3 py-2 text-right font-medium">Take-home</th>
                  <th className="px-5 py-2 text-right font-medium">Cost to the business</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const t = runTotals(r.lines);
                  return (
                    <tr key={r.id} className="border-b border-line last:border-0 hover:bg-page">
                      <td className="px-5 py-2">
                        <Link href={`/payroll/runs/${r.id}`} className="font-medium text-accent hover:underline">
                          {longDate(dayText(r.periodStart))} – {longDate(dayText(r.periodEnd))}
                        </Link>
                      </td>
                      <td className="px-3 py-2 tabular-nums text-muted">{longDate(dayText(r.payDate))}</td>
                      <td className="px-3 py-2">
                        <span className={statusBadge[r.status]}>{statusLabel[r.status]}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.people}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(t.grossPay)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(t.netPay)}</td>
                      <td className="px-5 py-2 text-right tabular-nums">{usd(t.totalCost)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
