import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import {
  accountGroupLabels,
  accountTypeDescriptions,
  accountTypeLabels,
  accountTypes,
  normalBalance,
} from "@/modules/finance/accounts";
import { AccountForm } from "./account-form";
import { setAccountArchived } from "./actions";

export default function AccountsPage({ searchParams }: PageProps<"/accounts">) {
  return (
    <>
      <PageHeader
        title="Chart of accounts"
        description="Every account the business uses, grouped into assets, liabilities, equity, income and expenses."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <AccountsView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function AccountsView({
  searchParams,
}: {
  searchParams: PageProps<"/accounts">["searchParams"];
}) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const showArchived = params.archived === "1";
  const canEdit = hasRole(role, "ADMIN");

  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, legalName: true },
  });
  if (entities.length === 0) {
    return <p className="mt-6 text-sm text-zinc-600">This organization has no companies yet.</p>;
  }
  const entity = entities.find((e) => e.id === params.entity) ?? entities[0];

  const accounts = await db.ledgerAccount.findMany({
    where: { entityId: entity.id, ...(showArchived ? {} : { archivedAt: null }) },
    orderBy: { code: "asc" },
  });

  const query = (next: { entity?: string; archived?: boolean }) => {
    const p = new URLSearchParams();
    p.set("entity", next.entity ?? entity.id);
    if (next.archived ?? showArchived) p.set("archived", "1");
    return `/accounts?${p}`;
  };

  return (
    <div className="mt-6 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        {entities.length > 1 ? (
          <nav aria-label="Companies" className="flex flex-wrap gap-2">
            {entities.map((e) => (
              <Link
                key={e.id}
                href={query({ entity: e.id })}
                aria-current={e.id === entity.id ? "page" : undefined}
                className={
                  e.id === entity.id
                    ? "rounded-md bg-zinc-900 px-3 py-1 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "rounded-md border border-zinc-300 px-3 py-1 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                }
              >
                {e.legalName ?? e.name}
              </Link>
            ))}
          </nav>
        ) : (
          <p className="font-medium">{entity.legalName ?? entity.name}</p>
        )}
        <span className="flex gap-4">
          {canEdit ? (
            <Link href={`/accounts/opening-balances?entity=${entity.id}`} className="text-zinc-600 underline dark:text-zinc-400">
              Opening balances
            </Link>
          ) : null}
          {canEdit ? (
            <Link href={`/accounts/year-end?entity=${entity.id}`} className="text-zinc-600 underline dark:text-zinc-400">
              Year-end close
            </Link>
          ) : null}
          <Link href={query({ archived: !showArchived })} className="text-zinc-600 underline dark:text-zinc-400">
            {showArchived ? "Hide archived accounts" : "Show archived accounts"}
          </Link>
        </span>
      </div>

      {canEdit ? (
        <details className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <summary className="cursor-pointer text-sm font-semibold">Add an account</summary>
          <div className="mt-4">
            <AccountForm mode="create" entityId={entity.id} />
          </div>
        </details>
      ) : null}

      {accountTypes.map((type) => {
        const rows = accounts.filter((a) => a.type === type);
        // Expense accounts live on Reports → Expenses, with what was spent on each.
        if (type === "EXPENSE") {
          return (
            <section key={type} aria-labelledby={`type-${type}`} className="rounded-lg border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-950">
              <h2 id={`type-${type}`} className="text-sm font-semibold">
                {accountTypeLabels[type]} <span className="font-normal text-zinc-500">· {rows.length}</span>
              </h2>
              <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
                Expense accounts are on{" "}
                <Link href={`/reports/expenses?entity=${entity.id}${showArchived ? "&archived=1" : ""}`} className="text-accent hover:underline">
                  Reports → Expenses
                </Link>
                , with what was spent on each{canEdit ? " (edit or archive them there; add new ones with “Add an account” above)" : ""}.
              </p>
            </section>
          );
        }
        return (
          <section
            key={type}
            aria-labelledby={`type-${type}`}
            className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950"
          >
            <header className="border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <h2 id={`type-${type}`} className="text-sm font-semibold">
                {accountTypeLabels[type]}{" "}
                <span className="font-normal text-zinc-500">
                  · {rows.length} · increase with a {normalBalance(type).toLowerCase()}
                </span>
              </h2>
              <p className="text-xs text-zinc-500">{accountTypeDescriptions[type]}</p>
            </header>
            {rows.length === 0 ? (
              <p className="px-4 py-3 text-sm text-zinc-500">No accounts.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="sr-only">
                  <tr>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Group</th>
                    {canEdit ? <th>Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr
                      key={a.id}
                      className={`border-t border-zinc-100 first:border-t-0 dark:border-zinc-900 ${a.archivedAt ? "text-zinc-400" : ""}`}
                    >
                      <td className="w-20 px-4 py-2 font-mono tabular-nums">{a.code}</td>
                      <td className="py-2 pr-4">
                        {a.name}
                        {a.isSystem ? <Badge>system</Badge> : null}
                        {a.archivedAt ? <Badge>archived</Badge> : null}
                        {a.description ? (
                          <span className="block text-xs text-zinc-500">{a.description}</span>
                        ) : null}
                      </td>
                      <td className="hidden w-44 py-2 pr-4 text-zinc-500 lg:table-cell">
                        {accountGroupLabels[a.group]}
                      </td>
                      {canEdit ? (
                        <td className="py-2 pr-4 text-right whitespace-nowrap">
                          <Link
                            href={`/accounts/${a.id}`}
                            className="text-zinc-600 underline dark:text-zinc-400"
                            aria-label={`Edit ${a.code} ${a.name}`}
                          >
                            Edit
                          </Link>
                          {!a.isSystem || a.archivedAt ? (
                            <form action={setAccountArchived} className="ml-3 inline">
                              <input type="hidden" name="accountId" value={a.id} />
                              <input type="hidden" name="archive" value={a.archivedAt ? "false" : "true"} />
                              <button
                                type="submit"
                                className="text-zinc-600 underline dark:text-zinc-400"
                                aria-label={`${a.archivedAt ? "Restore" : "Archive"} ${a.code} ${a.name}`}
                              >
                                {a.archivedAt ? "Restore" : "Archive"}
                              </button>
                            </form>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-2 rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-500 dark:bg-zinc-800">
      {children}
    </span>
  );
}
