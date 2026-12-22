import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { checkFees } from "@/modules/finance/fee-check";
import { formatRate, monthRange, previousMonth } from "@/modules/finance/franchise-fees";
import { recordMissingFees } from "./actions";
import { RatesForm } from "./rates-form";

export default function FranchiseFeesPage({ searchParams }: PageProps<"/franchise-fees">) {
  return (
    <>
      <PageHeader
        title="Franchise fees"
        description="What each shop should owe the brand for a month, compared with what's in the books."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <FeesView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function FeesView({ searchParams }: { searchParams: PageProps<"/franchise-fees">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const switchedOn = (await db.organization.findUnique({ where: { id: organization.id }, select: { franchiseFeesEnabled: true } }))?.franchiseFeesEnabled;
  if (!switchedOn) {
    return (
      <p className="mt-6 text-sm text-zinc-600">
        Franchise fees are turned off for this organization.{" "}
        {hasRole(role, "ADMIN") ? (
          <>
            Turn them on in{" "}
            <Link href="/settings/connections" className="underline">
              Settings → Connections
            </Link>
            .
          </>
        ) : (
          "An admin or owner can turn them on in Settings → Connections."
        )}
      </p>
    );
  }
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  const month = monthRange(one(params.month)) ? one(params.month) : previousMonth(new Date());
  const range = monthRange(month)!;
  const fmt = (n: bigint) => formatMoney(money(n, entity.currency));
  const hasRates = Boolean(entity.royaltyRateBps || entity.brandFundRateBps);
  const pct = (bps: number | null) => (bps ? String(bps / 100) : "");

  const rows = hasRates
    ? await checkFees(db, {
        entityId: entity.id,
        start: range.start,
        end: range.end,
        royaltyBps: entity.royaltyRateBps ?? 0,
        brandFundBps: entity.brandFundRateBps ?? 0,
      })
    : [];
  const short = rows.some((r) => r.royaltyExpected > r.royaltyRecorded || r.brandFundExpected > r.brandFundRecorded);
  const over = rows.filter((r) => r.royaltyRecorded > r.royaltyExpected || r.brandFundRecorded > r.brandFundExpected);
  const monthLabel = range.start.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div className="mt-6 flex max-w-5xl flex-col gap-4">
      <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <h2 className="text-sm font-semibold">Fee rates for {entity.legalName ?? entity.name}</h2>
        <p className="mb-3 text-xs text-zinc-500">
          A share of each shop&apos;s net sales (sales minus discounts and refunds), from the franchise agreement.
        </p>
        {hasRole(role, "ADMIN") ? (
          <RatesForm entityId={entity.id} royalty={pct(entity.royaltyRateBps)} brandFund={pct(entity.brandFundRateBps)} />
        ) : (
          <p className="text-sm">
            Royalty {entity.royaltyRateBps ? formatRate(entity.royaltyRateBps) : "not set"} · Brand fund{" "}
            {entity.brandFundRateBps ? formatRate(entity.brandFundRateBps) : "not set"}
          </p>
        )}
      </section>

      {hasRates ? (
        <section className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <form className="flex flex-wrap items-end gap-3 border-b border-zinc-200 p-4 dark:border-zinc-800">
            <input type="hidden" name="entity" value={entity.id} />
            <label className="text-sm">
              <span className="font-medium">Month</span>
              <input type="month" name="month" defaultValue={month} className={`${inputClass} w-44`} />
            </label>
            <button
              type="submit"
              className="rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Show
            </button>
          </form>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-2 font-medium">Shop</th>
                <th className="py-2 pr-4 text-right font-medium">Net sales</th>
                <th className="py-2 pr-4 text-right font-medium">Royalty due ({formatRate(entity.royaltyRateBps ?? 0)})</th>
                <th className="py-2 pr-4 text-right font-medium">Recorded</th>
                <th className="py-2 pr-4 text-right font-medium">Brand fund due ({formatRate(entity.brandFundRateBps ?? 0)})</th>
                <th className="py-2 pr-4 text-right font-medium">Recorded</th>
                <th className="py-2 pr-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const diff = r.royaltyExpected - r.royaltyRecorded + (r.brandFundExpected - r.brandFundRecorded);
                const status =
                  r.netSales === 0n && diff === 0n
                    ? { text: "No sales", cls: "text-zinc-500" }
                    : r.royaltyRecorded > r.royaltyExpected || r.brandFundRecorded > r.brandFundExpected
                      ? { text: "More recorded than due: check the brand's invoice", cls: "text-red-700 dark:text-red-400" }
                      : diff > 0n
                        ? { text: `${fmt(diff)} not yet recorded`, cls: "text-amber-700 dark:text-amber-400" }
                        : { text: "Matches", cls: "text-green-700 dark:text-green-400" };
                return (
                  <tr key={r.locationId} className="border-t border-zinc-100 dark:border-zinc-900">
                    <td className="px-4 py-2 font-sans">{r.locationName}</td>
                    <td className="py-2 pr-4 text-right">{fmt(r.netSales)}</td>
                    <td className="py-2 pr-4 text-right">{fmt(r.royaltyExpected)}</td>
                    <td className="py-2 pr-4 text-right">{fmt(r.royaltyRecorded)}</td>
                    <td className="py-2 pr-4 text-right">{fmt(r.brandFundExpected)}</td>
                    <td className="py-2 pr-4 text-right">{fmt(r.brandFundRecorded)}</td>
                    <td className={`py-2 pr-4 font-sans text-xs ${status.cls}`}>{status.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center gap-3 border-t border-zinc-200 p-4 text-sm dark:border-zinc-800">
            {short && hasRole(role, "MEMBER") ? (
              <form action={recordMissingFees}>
                <input type="hidden" name="entityId" value={entity.id} />
                <input type="hidden" name="month" value={month} />
                <button
                  type="submit"
                  className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
                >
                  Record fees owed for {monthLabel}
                </button>
              </form>
            ) : null}
            <p className="text-xs text-zinc-500">
              {short
                ? "Records what's missing as owed to the brand (account 2500), dated the last day of the month. Paying the brand clears it."
                : over.length > 0
                  ? "Some shops have more fees recorded than the rates say. Compare with the brand's statement before changing anything."
                  : `Every shop's fees for ${monthLabel} match the rates.`}
            </p>
          </div>
        </section>
      ) : (
        <p className="text-sm text-zinc-600">
          Set the fee rates above to see what each shop owes.{" "}
          <Link href="/transactions" className="underline">
            Back to transactions
          </Link>
        </p>
      )}
    </div>
  );
}
