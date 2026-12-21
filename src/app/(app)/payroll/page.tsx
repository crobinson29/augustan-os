import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { employmentStatus } from "@/modules/payroll/employees";
import { minimumWageFor } from "@/modules/payroll/paycheck";
import { dayText, loadPayrollSettings, todayText, wageRulesFor } from "@/modules/payroll/payroll-data";
import { canSeePayroll, longDate, one, payrollCompany, PayrollNotAllowed, perHour, usd } from "./shared";

export default function PayrollPage({ searchParams }: PageProps<"/payroll">) {
  return (
    <>
      <PageHeader title="Payroll" description="Staff, pay rates and payroll settings for each shop." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <PayrollView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const frequencyLabel = { WEEKLY: "Weekly", BIWEEKLY: "Every two weeks", SEMIMONTHLY: "Twice a month", MONTHLY: "Monthly" } as const;
const shows = [
  { key: "working", label: "Working" },
  { key: "terminated", label: "Terminated" },
  { key: "all", label: "All" },
] as const;

const pill = (active: boolean) =>
  active
    ? "rounded-md bg-accent px-3 py-1 text-sm font-medium text-white"
    : "rounded-md border border-line px-3 py-1 text-sm text-ink hover:bg-page";

async function PayrollView({ searchParams }: { searchParams: PageProps<"/payroll">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!canSeePayroll(role)) return <PayrollNotAllowed />;
  const params = await searchParams;
  const { entities, entity } = await payrollCompany(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;

  const today = todayText();
  const [settings, rules] = await Promise.all([loadPayrollSettings(entity.id), wageRulesFor(entity.id)]);
  const minimum = minimumWageFor(rules.state, rules.rates);
  const stateName = rules.rates.states[rules.state].name;

  const shopId = entity.locations.some((l) => l.id === one(params.shop)) ? one(params.shop) : "";
  const show = shows.find((s) => s.key === one(params.show))?.key ?? "working";

  const all = await db.employee.findMany({
    where: { entityId: entity.id },
    include: { location: { select: { name: true, code: true } } },
    orderBy: [{ location: { code: "asc" } }, { lastName: "asc" }, { firstName: "asc" }],
  });
  const rows = all
    .map((e) => {
      const terminatedOn = e.terminatedOn ? dayText(e.terminatedOn) : null;
      return { ...e, terminatedOn, status: employmentStatus(terminatedOn, today) };
    })
    .filter((e) => !shopId || e.locationId === shopId);
  const working = rows.filter((e) => e.status !== "terminated");
  const listed = show === "all" ? rows : show === "working" ? working : rows.filter((e) => e.status === "terminated");
  const below = working.filter((e) => e.hourlyRate < minimum);
  const average = working.length ? working.reduce((s, e) => s + e.hourlyRate, 0n) / BigInt(working.length) : 0n;
  // A 40-hour week for everyone working, before tips and taxes: a rough size of payroll.
  const weekly = working.reduce((s, e) => s + e.hourlyRate * 40n, 0n);

  const link = (changes: Record<string, string>) => {
    const q = new URLSearchParams({
      ...(entities.length > 1 ? { entity: entity.id } : {}),
      ...(shopId ? { shop: shopId } : {}),
      ...(show !== "working" ? { show } : {}),
      ...changes,
    });
    for (const [k, v] of [...q]) if (!v) q.delete(k);
    const s = q.toString();
    return s ? `/payroll?${s}` : "/payroll";
  };

  return (
    <div className="mt-6 flex flex-col gap-6">
      {entities.length > 1 ? (
        <nav className="flex flex-wrap gap-2" aria-label="Company">
          {entities.map((e) => (
            <Link key={e.id} href={`/payroll?entity=${e.id}`} className={pill(e.id === entity.id)}>
              {e.name}
            </Link>
          ))}
        </nav>
      ) : null}

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-line bg-panel px-5 py-4 text-sm">
        {!settings.saved ? (
          <p className="text-ink">
            <span className="font-medium">Payroll isn&apos;t set up yet.</span>
            <span className="text-muted"> Choose the state the shops are in and the pay schedule before adding staff.</span>
          </p>
        ) : (
        <p className="text-ink">
          <span className="font-medium">{stateName}</span>
          <span className="text-muted"> · minimum wage {perHour(minimum)} · </span>
          {frequencyLabel[settings.payFrequency]}
          <span className="text-muted"> · card tips </span>
          {settings.cardTipPayout === "PAYCHECK" ? "with the paycheck" : "from the day's cash"}
          {!settings.federalEin ? <span className="text-muted"> · EIN not set</span> : null}
        </p>
        )}
        <span className="flex items-center gap-4">
          <Link href={`/payroll/settings${entities.length > 1 ? `?entity=${entity.id}` : ""}`} className="text-accent hover:underline">
            {settings.saved ? "Change settings" : "Set up payroll"}
          </Link>
          <Link href={`/payroll/taxes${entities.length > 1 ? `?entity=${entity.id}` : ""}`} className="text-accent hover:underline">
            Payroll taxes
          </Link>
          <Link
            href={`/payroll/runs${entities.length > 1 ? `?entity=${entity.id}` : ""}`}
            className="rounded-lg bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent/90"
          >
            Pay runs
          </Link>
        </span>
        {rules.stale ? (
          <p className="w-full rounded-lg bg-warn-soft px-3 py-2 text-warn">
            The tax rates for {today.slice(0, 4)} haven&apos;t been added yet, so these checks use {rules.year}&apos;s. Update
            src/modules/payroll/tax-rates.ts before the first pay run of the year.
          </p>
        ) : null}
      </section>

      <div className="grid gap-4 sm:grid-cols-3">
        <Tile label="Working now" value={String(working.length)} note={shopId ? "at this shop" : `across ${entity.locations.length} shops`} />
        <Tile label="Average hourly pay" value={working.length ? perHour(average) : "–"} note={`minimum ${perHour(minimum)}`} />
        <Tile label="A 40-hour week" value={usd(weekly)} note="everyone working, before tips and taxes" />
      </div>

      {below.length > 0 ? (
        <p role="alert" className="rounded-lg bg-bad-soft px-4 py-3 text-sm text-bad">
          {below.length} {below.length === 1 ? "person earns" : "people earn"} less than {stateName}&apos;s minimum wage of{" "}
          {perHour(minimum)}: {below.map((e) => `${e.firstName} ${e.lastName}`).join(", ")}. Open each one and promote them.
        </p>
      ) : null}

      <section className="rounded-[10px] border border-line bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="flex flex-wrap gap-2">
            <Link href={link({ shop: "" })} className={pill(!shopId)}>
              All shops
            </Link>
            {entity.locations.map((l) => (
              <Link key={l.id} href={link({ shop: l.id })} className={pill(shopId === l.id)}>
                {l.name}
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {shows.map((s) => (
              <Link key={s.key} href={link({ show: s.key === "working" ? "" : s.key })} className={pill(show === s.key)}>
                {s.label}
              </Link>
            ))}
            <Link
              href={`/payroll/employees/new${entities.length > 1 ? `?entity=${entity.id}` : ""}`}
              className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent/90"
            >
              Add employee
            </Link>
          </div>
        </div>
        {listed.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">{all.length === 0 ? "No employees yet. Add your first one." : "No one to show."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr className="border-b border-line">
                  <th className="px-5 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Job</th>
                  <th className="px-3 py-2 font-medium">Shop</th>
                  <th className="px-3 py-2 text-right font-medium">Pay</th>
                  <th className="px-3 py-2 font-medium">Hired</th>
                  <th className="px-5 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {listed.map((e) => (
                  <tr key={e.id} className="border-b border-line last:border-0 hover:bg-page">
                    <td className="px-5 py-2">
                      <Link href={`/payroll/employees/${e.id}`} className="font-medium text-accent hover:underline">
                        {e.lastName}, {e.firstName}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-ink">{e.jobTitle || "–"}</td>
                    <td className="px-3 py-2 text-muted">{e.location.name}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${e.status !== "terminated" && e.hourlyRate < minimum ? "text-bad" : "text-ink"}`}>
                      {perHour(e.hourlyRate)}
                    </td>
                    <td className="px-3 py-2 text-muted tabular-nums">{longDate(dayText(e.hiredOn))}</td>
                    <td className="px-5 py-2">
                      {e.status === "active" ? (
                        <span className="text-muted">Working</span>
                      ) : e.status === "leaving" ? (
                        <span className="rounded bg-warn-soft px-2 py-0.5 text-xs text-warn">Last day {longDate(e.terminatedOn!)}</span>
                      ) : (
                        <span className="rounded bg-page px-2 py-0.5 text-xs text-muted">Left {longDate(e.terminatedOn!)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-sm text-muted">
        Pay runs turn each period&apos;s hours and tips into paychecks, pay stubs and an entry in the books; Payroll taxes works out
        the deposits, Form 941, Form 940, state figures and W-2s. Payroll calculates; paying people and filing stay with your payroll
        service for now.
      </p>
    </div>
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
