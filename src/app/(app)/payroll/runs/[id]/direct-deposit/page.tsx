import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { depositPreview } from "@/modules/payroll/direct-deposit-data";
import { dayText } from "@/modules/payroll/payroll-data";
import { EmailStubs, MakeLiveFile, TrialBanner } from "../../../direct-deposit-forms";
import { canSeePayroll, longDate, PayrollNotAllowed, usd } from "../../../shared";

// Emailing stubs to a whole crew can take a while (Resend free: 2 a second).
export const maxDuration = 60;

export default function DirectDepositPage({ params, searchParams }: PageProps<"/payroll/runs/[id]/direct-deposit">) {
  return (
    <>
      <PageHeader title="Direct deposit" description="Who gets paid where, the totals, and the NACHA file to upload to your bank." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <DepositView params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function DepositView({ params, searchParams }: Pick<PageProps<"/payroll/runs/[id]/direct-deposit">, "params" | "searchParams">) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return <PayrollNotAllowed />;
  const { id } = await params;
  const made = (await searchParams).made;
  const preview = await depositPreview(organization.id, id);
  if (!preview) notFound();
  const { run, settings, plan, effectiveDate } = preview;
  const owner = hasRole(role, "OWNER");
  const liveFiles = run.depositFiles.filter((f) => f.live);
  const locked = run.directDepositLockedAt !== null;

  return (
    <div className="mt-6 flex max-w-4xl flex-col gap-5">
      <Link href={`/payroll/runs/${run.id}`} className="text-sm text-accent hover:underline">
        ‹ Pay run paid {longDate(dayText(run.payDate))}
      </Link>
      {settings.live ? null : <TrialBanner />}
      {run.status !== "APPROVED" ? (
        <p className="text-sm text-muted">Approve the pay run before making a direct deposit file.</p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Tile label="Deposits" value={String(plan.deposits.length)} note={`${new Set(plan.deposits.map((d) => d.employeeId)).size} people`} />
            <Tile label="Total to send" value={usd(plan.total)} note={`money arrives ${longDate(effectiveDate)}`} />
            <Tile label="Paper checks" value={String(plan.paperChecks.length)} note={plan.paperChecks.length ? usd(plan.paperChecks.reduce((s, p) => s + p.netPay, 0n)) : "everyone has a bank account"} />
          </div>

          <section className="rounded-[10px] border border-line bg-panel">
            <h2 className="border-b border-line px-5 py-3 text-sm font-semibold text-ink">Summary before download</h2>
            {plan.deposits.length === 0 ? (
              <p className="px-5 py-3 text-sm text-muted">Nobody in this run has a bank account on file. Add one on each employee&apos;s page (owners).</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th className="px-5 py-2 font-medium">Person</th>
                    <th className="px-5 py-2 font-medium">Account</th>
                    <th className="px-5 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {plan.deposits.map((d) => (
                    <tr key={`${d.lineId}:${d.slot}`}>
                      <td className="px-5 py-2 text-ink">
                        <Link href={`/payroll/employees/${d.employeeId}`} className="hover:text-accent hover:underline">
                          {d.name}
                        </Link>
                      </td>
                      <td className="px-5 py-2 text-muted">
                        {d.account.type === "SAVINGS" ? "Savings" : "Checking"} ••••{d.last4}
                        {d.slot === 2 ? " (split)" : ""}
                      </td>
                      <td className="px-5 py-2 text-right tabular-nums">{usd(d.cents)}</td>
                    </tr>
                  ))}
                  {plan.paperChecks.map((p) => (
                    <tr key={p.lineId}>
                      <td className="px-5 py-2 text-ink">{p.name}</td>
                      <td className="px-5 py-2 text-muted">Paper check</td>
                      <td className="px-5 py-2 text-right tabular-nums text-muted">{usd(p.netPay)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="flex flex-col gap-3 rounded-[10px] border border-line bg-panel p-5 text-sm">
            <h2 className="font-semibold text-ink">Files</h2>
            {plan.deposits.length > 0 ? (
              <p>
                <a href={`/payroll/runs/${run.id}/direct-deposit/file`} className="text-accent hover:underline">
                  Download a TEST file
                </a>{" "}
                <span className="text-muted">(account numbers are zeros; marked TEST-DO-NOT-UPLOAD, so no bank would pay it)</span>
              </p>
            ) : null}
            {liveFiles.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {liveFiles.map((f) => (
                  <li key={f.id} className={f.id === made ? "font-medium text-good" : "text-ink"}>
                    Real file {f.fileIdModifier}, made {f.createdAt.toISOString().slice(0, 10)}: {f.entryCount} deposits, {usd(f.totalCents)}, effective {longDate(dayText(f.effectiveDate))}
                    {f.reissueReason ? ` · re-issue: ${f.reissueReason}` : ""}{" "}
                    {owner ? (
                      <a href={`/payroll/runs/${run.id}/direct-deposit/file?file=${f.id}`} className="text-accent hover:underline">
                        Download
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {settings.live && owner && plan.deposits.length > 0 ? (
              <MakeLiveFile
                runId={run.id}
                reissue={locked}
                lines={run.lines.filter((l) => l.netPay > 0n).map((l) => ({ id: l.id, label: `${l.employee.firstName} ${l.employee.lastName} (${usd(l.netPay)})` }))}
              />
            ) : settings.live && !owner ? (
              <p className="text-muted">Only an owner can make the real file.</p>
            ) : null}
            {locked ? <p className="text-muted">A real file was made, so this pay run can no longer be voided.</p> : null}
            {liveFiles.length > 0 ? (
              <p className="text-muted">
                Did the bank send a deposit back?{" "}
                <Link href={`/bank/returns?entity=${run.entityId}`} className="text-accent hover:underline">
                  Record it on Bank → Returned payments
                </Link>
                , then send it again here as a re-issue once the bank details are fixed.
              </p>
            ) : null}
          </section>

          {settings.live ? (
            <section className="rounded-[10px] border border-line bg-panel p-5">
              <h2 className="mb-2 text-sm font-semibold text-ink">Pay stubs</h2>
              <EmailStubs runId={run.id} />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-[10px] border border-line bg-panel p-4">
      <p className="text-[13px] text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{value}</p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </div>
  );
}
