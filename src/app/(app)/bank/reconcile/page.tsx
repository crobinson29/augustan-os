// Bank → Reconcile: each bank, cash and card account with where reconciling stands, and a
// form to start the next statement.
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { reconcilableAccounts } from "@/modules/finance/reconcile-data";
import { StartForm } from "./start-form";

export default function ReconcilePage({ searchParams }: PageProps<"/bank/reconcile">) {
  return (
    <>
      <PageHeader
        title="Reconcile"
        description="Tick off each line on your bank or card statement until the books agree with it to the cent."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <ReconcileList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ReconcileList({ searchParams }: { searchParams: PageProps<"/bank/reconcile">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const asked = Array.isArray(params.entity) ? params.entity[0] : params.entity;
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, currency: true },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  const entity = entities.find((e) => e.id === asked) ?? entities[0];
  const accounts = await reconcilableAccounts(organization.id, entity.id);
  const canWork = hasRole(role, "MEMBER");
  const fmt = (v: bigint) => formatMoney(money(v, entity.currency));

  return (
    <div className="mt-6 flex flex-col gap-4">
      <Link href={`/bank?entity=${entity.id}`} className="text-sm text-accent hover:underline">
        ‹ Bank
      </Link>
      {entities.length > 1 ? (
        <p className="text-sm text-muted">
          {entity.name}.{" "}
          {entities
            .filter((e) => e.id !== entity.id)
            .map((e) => (
              <Link key={e.id} href={`/bank/reconcile?entity=${e.id}`} className="mr-2 underline">
                Switch to {e.name}
              </Link>
            ))}
        </p>
      ) : null}
      {accounts.length === 0 ? (
        <p className="text-sm text-muted">This company has no bank, cash (1000–1099) or card (2100–2199) accounts.</p>
      ) : null}
      {accounts.map((a) => (
        <section key={a.id} className="rounded-[10px] border border-line bg-panel p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-ink">
              <span className="mr-2 font-mono text-xs text-muted">{a.code}</span>
              {a.name}
            </h2>
            <p className="text-sm text-muted">
              {a.lastFinished
                ? `Reconciled through ${a.lastFinished.date}: ${fmt(a.lastFinished.balance)}${a.kind === "card" ? " owed" : ""}`
                : "Never reconciled"}
            </p>
          </div>
          {a.inProgress ? (
            <p className="mt-3 text-sm">
              In progress: statement ending {a.inProgress.statementDate.toISOString().slice(0, 10)} ({fmt(a.inProgress.statementBalance)}).{" "}
              <Link href={`/bank/reconcile/${a.inProgress.id}`} className="font-medium text-accent hover:underline">
                Carry on
              </Link>
            </p>
          ) : canWork ? (
            <StartForm accountId={a.id} kind={a.kind} after={a.lastFinished?.date ?? null} />
          ) : null}
          {a.history.length ? (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer text-muted">Earlier statements ({a.history.length})</summary>
              <ul className="mt-2 flex flex-col gap-1">
                {a.history.map((h) => (
                  <li key={h.id}>
                    <Link href={`/bank/reconcile/${h.id}`} className="text-accent hover:underline">
                      {h.date}
                    </Link>{" "}
                    <span className="text-muted">· {fmt(h.balance)}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      ))}
    </div>
  );
}
