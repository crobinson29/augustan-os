// One reconciliation: tick the lines on the statement until the difference is $0.00.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { formatEntryNumber } from "@/modules/finance/journal";
import { recAmount } from "@/modules/finance/reconcile";
import { loadReconciliation } from "@/modules/finance/reconcile-data";
import { discardReconciliationAction, undoReconciliationAction } from "../actions";
import { TickList } from "./tick-list";

export default function ReconciliationPage({ params, searchParams }: PageProps<"/bank/reconcile/[id]">) {
  return (
    <>
      <PageHeader title="Reconcile" description="Tick each line that is on the statement. Finish when the difference is $0.00." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <Reconciliation params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Reconciliation({
  params,
  searchParams,
}: {
  params: PageProps<"/bank/reconcile/[id]">["params"];
  searchParams: PageProps<"/bank/reconcile/[id]">["searchParams"];
}) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const problem = typeof query.problem === "string" ? query.problem : null;
  const loaded = await loadReconciliation(organization.id, id);
  if (!loaded) notFound();
  const { rec, kind, totals, lines, ticked, booksBalance } = loaded;
  const cur = rec.entity.currency;
  const fmt = (v: bigint) => formatMoney(money(v, cur));
  const finished = rec.status === "FINISHED";
  const canWork = hasRole(role, "MEMBER");

  return (
    <div className="mt-6 flex flex-col gap-4">
      <Link href={`/bank/reconcile?entity=${rec.entity.id}`} className="text-sm text-accent hover:underline">
        ‹ All accounts
      </Link>
      <section className="rounded-[10px] border border-line bg-panel p-5">
        <h2 className="text-base font-semibold text-ink">
          <span className="mr-2 font-mono text-xs text-muted">{rec.account.code}</span>
          {rec.account.name} · statement ending {rec.statementDate}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {finished
            ? `Finished ${rec.finishedAt?.toISOString().slice(0, 10) ?? ""}: the books matched the statement. These lines are locked; to change one, undo this reconciliation.`
            : `Starts from ${loaded.previousDate ? `the statement ending ${loaded.previousDate}` : "zero (the first reconciliation of this account)"}. Lines imported from this account's statement file were ticked for you.`}
          {" "}The books show {fmt(booksBalance)} on {rec.statementDate}.
        </p>
        {problem ? <p className="mt-2 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{problem}</p> : null}
        <div className="mt-3 flex flex-wrap gap-3">
          {finished && hasRole(role, "ADMIN") && loaded.newestFinished === rec.statementDate ? (
            <form action={undoReconciliationAction}>
              <input type="hidden" name="id" value={rec.id} />
              <button type="submit" className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-page">
                Undo this reconciliation
              </button>
            </form>
          ) : null}
          {!finished && canWork ? (
            <form action={discardReconciliationAction}>
              <input type="hidden" name="id" value={rec.id} />
              <input type="hidden" name="entity" value={rec.entity.id} />
              <button type="submit" className="text-sm text-bad underline">
                Discard this reconciliation
              </button>
            </form>
          ) : null}
        </div>
      </section>
      <TickList
        id={rec.id}
        currency={cur}
        kind={kind}
        readOnly={finished || !canWork}
        beginning={totals.beginning.toString()}
        statement={rec.statementBalance.toString()}
        initialTicked={[...ticked]}
        lines={lines.map((l) => ({
          id: l.id,
          date: l.date,
          number: formatEntryNumber(l.number),
          entryId: l.entryId,
          memo: l.memo,
          amount: recAmount(kind, l).toString(),
          debit: l.debit.toString(),
          credit: l.credit.toString(),
        }))}
      />
    </div>
  );
}
