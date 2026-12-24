import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { effectiveRate, formatTaxRate, frequencies, type FilingStatus } from "@/modules/finance/sales-tax";
import { loadSalesTax, taxChoices, type PeriodRow, type SalesTaxPage } from "@/modules/finance/sales-tax-data";
import { ReturnTabs } from "./return-tabs";
import { card, Notices, one, primary } from "../inventory/shared";
import { matchFilingAction, recordFilingAction, undoFilingAction } from "./actions";

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const je = (n: number) => `JE-${String(n).padStart(4, "0")}`;
const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const label = "flex flex-col gap-1 text-sm";

export default function Page({ searchParams }: PageProps<"/sales-tax">) {
  return (
    <>
      <PageHeader title="Sales tax" description="Tax collected at each shop against its rate, when each return is due, and recording what was paid." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <SalesTax searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function StatusText({ status }: { status: FilingStatus }) {
  switch (status.kind) {
    case "filed":
      return null;
    case "open":
      return <span className="text-zinc-500">Not over yet · due {shortDate(status.due)}</span>;
    case "due":
      return <span className="text-warn">Due {shortDate(status.due)}{status.daysLeft <= 7 ? ` (${status.daysLeft === 0 ? "today" : `in ${status.daysLeft} day${status.daysLeft === 1 ? "" : "s"}`})` : ""}</span>;
    case "late":
      return <span className="font-medium text-bad">Late: was due {shortDate(status.due)} ({status.daysLate} day{status.daysLate === 1 ? "" : "s"})</span>;
  }
}

const checkText = { ok: "Matches the rate", low: "Less than the rate gives", high: "More than the rate gives", "no-rate": "No rate entered", "no-sales": "No sales" } as const;

async function SalesTax({ searchParams }: { searchParams: PageProps<"/sales-tax">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const chosen = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!chosen) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const today = new Date().toISOString().slice(0, 10);
  const data = await loadSalesTax(organization.id, chosen.id, today, one(params.return));
  if (!data) return <p className="mt-6 text-sm text-zinc-600">That company wasn&apos;t found.</p>;
  const isAdmin = hasRole(role, "ADMIN");
  const canFile = hasRole(role, "MEMBER");
  const fmt = (c: bigint) => formatMoney(money(c, data.entity.currency));
  const settingsHref = `/sales-tax/settings?entity=${chosen.id}${data.settings ? `&return=${data.settings.id}` : ""}`;

  const companies = entities.length > 1 && (
    <nav aria-label="Company" className="flex flex-wrap gap-2 text-sm">
      {entities.map((e) => (
        <Link
          key={e.id}
          href={`/sales-tax?entity=${e.id}`}
          aria-current={e.id === chosen.id ? "page" : undefined}
          className={`rounded-md border px-3 py-1 ${e.id === chosen.id ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
        >
          {e.name}
        </Link>
      ))}
    </nav>
  );

  if (!data.settings) {
    return (
      <div className="mt-6 flex flex-col gap-4">
        {companies}
        <Notices error={one(params.error)} done={one(params.done)} />
        <section className={`${card} p-4 text-sm`}>
          <p>Sales tax isn&apos;t set up for {data.entity.name} yet: how often it files, when returns are due, and each shop&apos;s rate.</p>
          {isAdmin ? (
            <Link href={settingsHref} className={`${primary} mt-3 inline-block`}>
              Set up sales tax
            </Link>
          ) : (
            <p className="mt-2 text-zinc-600">An admin or owner sets it up.</p>
          )}
        </section>
      </div>
    );
  }

  const { settings, periods, next, matches, owed, unfiled } = data;
  const lastFiled = periods.find((r) => r.filing);
  const late = periods.filter((r) => r.status.kind === "late");
  const noRates = data.entity.locations.filter((l) => !l.archivedAt && (data.rates.get(l.id) ?? []).length === 0);
  const choices = next && canFile ? await taxChoices(chosen.id) : null;
  const frequencyText = frequencies.find((f) => f.value === settings.frequency)?.label.toLowerCase();

  return (
    <div className="mt-6 flex flex-col gap-4">
      {companies}
      <Notices error={one(params.error)} done={one(params.done)} />
      {data.returns.length > 1 && <ReturnTabs path="/sales-tax" entityId={chosen.id} returns={data.returns} current={settings.id} canAdd={false} />}
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Filed {frequencyText}, due on day {settings.dueDay} of the next month, from {shortDate(settings.start)}, in {settings.taxAccount.code} {settings.taxAccount.name}.{" "}
        <Link href={settingsHref} className="text-accent hover:underline">
          {isAdmin ? "Settings and rates" : "Rates"}
        </Link>
        {" · "}
        <a href={`/reports/ledger?entity=${chosen.id}&code=${settings.taxAccount.code}`} className="text-accent hover:underline">
          Ledger
        </a>
      </p>
      {noRates.length > 0 && (
        <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          No rate entered for {noRates.map((l) => l.name).join(", ")}: the tax collected can&apos;t be checked there. {isAdmin ? <Link href={settingsHref} className="underline">Add rates</Link> : null}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className={`${card} p-4`}>
          <p className="text-sm text-zinc-500">Owed per the books</p>
          <p className="mt-1 text-2xl font-semibold">{fmt(owed)}</p>
          <p className="mt-1 text-xs text-zinc-500">{settings.taxAccount.code} today</p>
        </div>
        <div className={`${card} p-4`}>
          <p className="text-sm text-zinc-500">Collected, not filed yet</p>
          <p className="mt-1 text-2xl font-semibold">{fmt(unfiled)}</p>
          <p className="mt-1 text-xs text-zinc-500">{data.sharedWith.length > 0 ? `The account also holds ${data.sharedWith.join(", ")}'s tax, so it isn't compared here.` : unfiled === owed ? "Matches the books." : `The books differ by ${fmt(owed - unfiled)}: tax from before ${shortDate(settings.start)}, or paid without a filing here.`}</p>
        </div>
        <div className={`${card} p-4`}>
          <p className="text-sm text-zinc-500">Next return</p>
          <p className={`mt-1 text-2xl font-semibold ${late.length ? "text-bad" : ""}`}>{next ? next.period.label : "None due"}</p>
          <p className="mt-1 text-xs">{next ? <StatusText status={next.status} /> : lastFiled ? `Last filed: ${lastFiled.period.label}` : ""}</p>
        </div>
      </div>

      {next && <NextReturn data={data} next={next} matches={matches} choices={choices} canFile={canFile} fmt={fmt} entityId={chosen.id} today={today} />}

      <section className={`${card} overflow-x-auto`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
          <h2 className="font-semibold">Returns</h2>
          {isAdmin && lastFiled && (
            <form action={undoFilingAction}>
              <input type="hidden" name="entity" value={chosen.id} />
              <input type="hidden" name="return" value={settings.id} />
              <button className={secondary}>Undo {lastFiled.period.label} filing</button>
            </form>
          )}
        </div>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-zinc-500">
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="px-4 py-2 font-medium">Period</th>
              <th className="px-4 py-2 text-right font-medium">Net sales</th>
              <th className="px-4 py-2 text-right font-medium">Tax collected</th>
              <th className="px-4 py-2 text-right font-medium">By the rates</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium"><span className="sr-only">Download</span></th>
            </tr>
          </thead>
          <tbody>
            {periods.map((r) => (
              <tr key={r.period.start} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                <td className="px-4 py-2">
                  <a href={`/reports?entity=${chosen.id}&from=${r.period.start}&to=${r.period.end}`} className="text-accent hover:underline">
                    {r.period.label}
                  </a>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(r.netSales)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{fmt(r.collected)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.expected === null ? "–" : fmt(r.expected + r.unassigned)}</td>
                <td className="px-4 py-2">
                  {r.filing ? (
                    <span className="text-good">
                      Filed: {fmt(r.filing.paid)} paid {shortDate(r.filing.paidOn)}
                      {r.filing.entryId && r.filing.entryNumber !== null && (
                        <>
                          {" · "}
                          <Link href={`/transactions/${r.filing.entryId}`} className="text-accent hover:underline">{je(r.filing.entryNumber)}</Link>
                        </>
                      )}
                      {r.filing.matchedEntryId && r.filing.matchedNumber !== null && (
                        <>
                          {" · "}
                          <Link href={`/transactions/${r.filing.matchedEntryId}`} className="text-accent hover:underline">{je(r.filing.matchedNumber)}</Link>
                        </>
                      )}
                      {r.filing.collected !== r.collected && <span className="text-warn"> · {fmt(r.collected - r.filing.collected)} more recorded since</span>}
                    </span>
                  ) : (
                    <StatusText status={r.status} />
                  )}
                </td>
                <td className="px-4 py-2">
                  <a href={`/sales-tax/export?entity=${chosen.id}&return=${settings.id}&period=${r.period.start}`} className="text-accent hover:underline">
                    CSV
                  </a>
                </td>
              </tr>
            ))}
            {periods.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-3 text-zinc-500">Nothing yet: tracking starts {shortDate(settings.start)}.</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function ShopTable({ row, fmt }: { row: PeriodRow; fmt: (c: bigint) => string }) {
  return (
    <table className="mt-3 w-full text-sm">
      <thead className="text-left text-zinc-500">
        <tr className="border-b border-zinc-200 dark:border-zinc-800">
          <th className="py-2 pr-4 font-medium">Shop</th>
          <th className="py-2 pr-4 text-right font-medium">Net sales</th>
          <th className="py-2 pr-4 font-medium">Rate</th>
          <th className="py-2 pr-4 text-right font-medium">By the rate</th>
          <th className="py-2 pr-4 text-right font-medium">Collected</th>
          <th className="py-2 pr-4 text-right font-medium">Share of sales</th>
          <th className="py-2 font-medium">Check</th>
        </tr>
      </thead>
      <tbody>
        {row.shops.map((s) => {
          const f = s.figures;
          const share = effectiveRate(f.collected, f.netSales);
          const bad = f.check === "low" || f.check === "high";
          return (
            <tr key={s.id} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
              <td className="py-2 pr-4">{s.name}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{fmt(f.netSales)}</td>
              <td className="py-2 pr-4">{f.rateText}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{f.expected === null ? "–" : fmt(f.expected)}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{fmt(f.collected)}</td>
              <td className="py-2 pr-4 text-right tabular-nums">{share === null ? "–" : formatTaxRate(share)}</td>
              <td className={`py-2 ${bad ? "text-bad" : f.check === "no-rate" ? "text-warn" : "text-zinc-500"}`}>{bad ? `⚠ ${checkText[f.check]}` : checkText[f.check]}</td>
            </tr>
          );
        })}
        {row.unassigned !== 0n && (
          <tr>
            <td className="py-2 pr-4">Not at a shop</td>
            <td colSpan={3} />
            <td className="py-2 pr-4 text-right tabular-nums">{fmt(row.unassigned)}</td>
            <td colSpan={2} />
          </tr>
        )}
      </tbody>
    </table>
  );
}

function NextReturn({
  data,
  next,
  matches,
  choices,
  canFile,
  fmt,
  entityId,
  today,
}: {
  data: SalesTaxPage;
  next: PeriodRow;
  matches: SalesTaxPage["matches"];
  choices: Awaited<ReturnType<typeof taxChoices>> | null;
  canFile: boolean;
  fmt: (c: bigint) => string;
  entityId: string;
  today: string;
}) {
  const bad = next.shops.filter((s) => s.figures.check === "low" || s.figures.check === "high");
  const defaultBank = choices?.bank.find((a) => a.code === "1010") ?? choices?.bank[0];
  return (
    <section className={`${card} p-4`}>
      <h2 className="font-semibold">
        {next.period.label}: {fmt(next.collected)} collected
      </h2>
      <p className="mt-1 text-sm">
        <StatusText status={next.status} />
        {" · "}
        <a href={`/sales-tax/export?entity=${entityId}&return=${data.settings!.id}&period=${next.period.start}`} className="text-accent hover:underline">
          Download for the return (CSV)
        </a>
      </p>
      {bad.length > 0 && (
        <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          {bad.map((s) => s.name).join(", ")}: the tax collected isn&apos;t what the rate gives. Check the POS tax settings, tax-free sales, or the rate entered here before filing.
        </p>
      )}
      <ShopTable row={next} fmt={fmt} />
      {canFile && choices && (
        <div className="mt-4 flex flex-col gap-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          {matches.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">Already in the books? These pay off {data.settings!.taxAccount.code} after {shortDate(next.period.end)}:</p>
              <ul className="mt-2 flex flex-col gap-2">
                {matches.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center gap-3">
                    <Link href={`/transactions/${m.id}`} className="text-accent hover:underline">
                      {je(m.number)}
                    </Link>
                    <span>
                      {shortDate(m.date)} · {m.memo} · {fmt(m.taxDebit)}
                      {m.exact ? <span className="text-good"> · the same amount</span> : null}
                    </span>
                    <form action={matchFilingAction}>
                      <input type="hidden" name="entity" value={entityId} />
            <input type="hidden" name="return" value={data.settings!.id} />
                      <input type="hidden" name="period" value={next.period.start} />
                      <input type="hidden" name="entry" value={m.id} />
                      <button className={secondary}>This is the payment</button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <form action={recordFilingAction} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="entity" value={entityId} />
            <input type="hidden" name="return" value={data.settings!.id} />
            <input type="hidden" name="period" value={next.period.start} />
            <label className={label}>
              {data.returns.length > 1 ? "Paid" : "Paid to the state"}
              <input name="paid" defaultValue={toDecimalString(money(next.collected > 0n ? next.collected : 0n, data.entity.currency))} inputMode="decimal" className={`${inputClass} w-36`} />
            </label>
            <label className={label}>
              Paid on
              <input type="date" name="paidOn" defaultValue={today} max={today} className={inputClass} />
            </label>
            <label className={label}>
              From
              <select name="bank" defaultValue={defaultBank?.id} className={inputClass}>
                {choices.bank.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              Difference to (only if paid a different amount)
              <select name="difference" defaultValue="" className={inputClass}>
                <option value="">None</option>
                {choices.difference.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} {a.name}
                  </option>
                ))}
              </select>
            </label>
            <button className={primary}>File {next.period.label}</button>
          </form>
          <p className="text-xs text-zinc-500">
            Records {fmt(next.collected)} off {data.settings!.taxAccount.code} (each shop&apos;s share) and the payment out of the bank. A discount for filing on time, or a
            penalty, goes to the difference account. Pay 0 for a return with nothing to pay. If the bank import already brought this payment in, match it above instead, or it
            counts twice.
          </p>
        </div>
      )}
    </section>
  );
}
