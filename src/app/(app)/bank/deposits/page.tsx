import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { GroupTabs } from "@/components/group-tabs";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatEntryNumber } from "@/modules/finance/journal";
import { loadDeposits, type DepositRow } from "@/modules/finance/square-payout-data";
import { EARLY_DAYS, LATE_DAYS } from "@/modules/finance/square-payouts";
import { card, EntitySwitch, Notices, one, pickEntity, primary } from "../../inventory/shared";
import { fetchDepositsAction } from "./actions";

export default function Page({ searchParams }: PageProps<"/bank/deposits">) {
  return (
    <>
      <PageHeader
        title="Card deposits"
        description="The deposits Square made to your bank for each shop, what each one is made of, and whether it has reached the books."
      />
      <GroupTabs group="banking" active="deposits" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <DepositsView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const shortDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function Where({ row }: { row: DepositRow }) {
  const w = row.where;
  if (w.kind === "in_books")
    return (
      <Link href={`/transactions/${w.entryId}`} className="text-good underline">
        In the books ({formatEntryNumber(w.number)}, {shortDate(w.date)})
      </Link>
    );
  if (w.kind === "in_queue")
    return (
      <Link href="/bookkeeping/review" className="text-accent underline">
        Waiting in the Review queue ({shortDate(w.date)})
      </Link>
    );
  if (w.kind === "failed") return <span className="text-bad">Failed at Square: nothing was sent</span>;
  if (w.kind === "not_found") return <span className="text-warn">Not found in the bank: check the statement</span>;
  return <span className="text-zinc-500">On the way (expected {shortDate(row.expected)})</span>;
}

async function DepositsView({ searchParams }: { searchParams: PageProps<"/bank/deposits">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">Add a company first.</p>;
  await connection();
  const today = new Date().toISOString().slice(0, 10);
  const data = await loadDeposits(organization.id, entity.id, today);
  if (!data) return null;
  const fmt = (c: bigint) => formatMoney(money(c, data.currency));
  const canFetch = hasRole(role, "MEMBER") && data.square;
  const notYet = data.rows.filter((r) => r.where.kind === "on_the_way" || r.where.kind === "not_found");
  const inTransit = notYet.reduce((s, r) => s + r.amount, 0n);
  const missing = data.rows.filter((r) => r.where.kind === "not_found").length;
  const fetchedAt = data.status?.payoutsFetchedAt;
  const problem = data.status?.payoutsError && (!fetchedAt || (data.status.payoutsErrorAt && data.status.payoutsErrorAt > fetchedAt)) ? data.status.payoutsError : null;

  return (
    <div className="mt-6 flex max-w-6xl flex-col gap-5">
      <EntitySwitch entities={entities} current={entity.id} path="/bank/deposits" />
      <Notices error={one(params.error)} done={one(params.done)} />

      {!data.square && data.rows.length === 0 ? (
        <section className={`${card} p-5 text-sm text-zinc-600`}>
          <p>
            Card deposits come from Square. Connect Square under{" "}
            <Link href="/settings/connections" className="text-accent underline">
              Settings → Connections
            </Link>{" "}
            and link each shop to its Square location; the deposits are then fetched every night.
          </p>
          <p className="mt-2">Another POS: its deposits show up in the bank import or the Review queue as money from Card deposits in transit (1100).</p>
        </section>
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-3">
            <div className={`${card} p-4`}>
              <p className="text-xs uppercase tracking-wide text-zinc-500">Deposits, last {data.days} days</p>
              <p className="mt-1 text-xl font-semibold">{fmt(data.rows.filter((r) => r.where.kind !== "failed").reduce((s, r) => s + r.amount, 0n))}</p>
              <p className="text-xs text-zinc-500">{data.rows.length} deposit{data.rows.length === 1 ? "" : "s"}</p>
            </div>
            <div className={`${card} p-4`}>
              <p className="text-xs uppercase tracking-wide text-zinc-500">Not in the books yet</p>
              <p className="mt-1 text-xl font-semibold">{fmt(inTransit)}</p>
              <p className="text-xs text-zinc-500">{notYet.length} deposit{notYet.length === 1 ? "" : "s"}{missing ? `, ${missing} past the expected day` : ""}</p>
            </div>
            <div className={`${card} p-4`}>
              <p className="text-xs uppercase tracking-wide text-zinc-500">Last fetched</p>
              <p className="mt-1 text-xl font-semibold">{fetchedAt ? fetchedAt.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "Never"}</p>
              {canFetch ? (
                <form action={fetchDepositsAction} className="mt-2">
                  <input type="hidden" name="entity" value={entity.id} />
                  <button className={primary}>Fetch deposits now</button>
                </form>
              ) : null}
            </div>
          </section>
          {problem ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">Last fetch: {problem}</p> : null}

          {data.rows.length === 0 ? (
            <p className="text-sm text-zinc-600">No deposits in the last {data.days} days{fetchedAt ? "" : ": press Fetch deposits now"}.</p>
          ) : (
            <section className={`${card} overflow-hidden`}>
              <table className="w-full text-sm">
                <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500 dark:bg-zinc-900">
                  <tr>
                    <th className="px-3 py-2">Expected</th>
                    <th className="px-3 py-2">Shop</th>
                    <th className="px-3 py-2 text-right">Card sales</th>
                    <th className="px-3 py-2 text-right">Refunds</th>
                    <th className="px-3 py-2 text-right">Fees</th>
                    <th className="px-3 py-2 text-right">Other</th>
                    <th className="px-3 py-2 text-right">Deposit</th>
                    <th className="px-3 py-2">Where it is</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => {
                    const b = r.breakdown;
                    const off = b && b.net !== r.amount;
                    return (
                      <tr key={r.id} className="border-t border-zinc-100 dark:border-zinc-800">
                        <td className="px-3 py-2">
                          {shortDate(r.expected)}
                          <span className="block text-xs text-zinc-500">made {shortDate(r.madeOn)}</span>
                        </td>
                        <td className="px-3 py-2">{r.shop ?? "Not linked to a shop"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{b ? fmt(b.sales) : "–"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{b ? fmt(b.refunds) : "–"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{b ? fmt(b.fees) : "–"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{b ? fmt(b.disputes + b.other) : "–"}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          {fmt(r.amount)}
                          {off ? <span className="block text-xs text-warn">details add up to {fmt(b.net)}</span> : null}
                        </td>
                        <td className="px-3 py-2">
                          <Where row={r} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
          <p className="text-xs text-zinc-500">
            A deposit counts as in the books when a bank account (1000–1099) has the same amount from {EARLY_DAYS} day before to {LATE_DAYS} days after the
            expected day. Bank lines matching a deposit are suggested in the Review queue as money from Card deposits in transit (1100) at the deposit&apos;s
            shop. Card sales and fees are already in the books from the daily POS sales; this page never records anything.
          </p>
        </>
      )}
    </div>
  );
}
