import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { actualMonths, budgetAccounts, budgetMonths, type Months } from "@/modules/finance/budget-data";
import { budgetText } from "@/modules/finance/budgets";
import { BudgetForm } from "./budget-form";

export default function EditBudgetPage({ searchParams }: PageProps<"/reports/budget/edit">) {
  return (
    <>
      <PageHeader
        title="Budget"
        description="What you plan to sell and spend each month, shop by shop. Reports compare it with what actually happened."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <EditBudgetView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const pill = (active: boolean) =>
  active
    ? "rounded-md bg-zinc-900 px-3 py-1 text-white dark:bg-zinc-100 dark:text-zinc-900"
    : "rounded-md border border-zinc-300 px-3 py-1 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";

/** Months as text for the form ("" for zero), keyed by account id. */
const asText = (months: Map<string, Months>) =>
  Object.fromEntries([...months].map(([id, row]) => [id, row.map(budgetText)]));

async function EditBudgetView({ searchParams }: { searchParams: PageProps<"/reports/budget/edit">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "ADMIN")) {
    return (
      <p className="mt-6 text-sm text-zinc-600">
        Only admins and owners can change the budget.{" "}
        <Link href="/reports" className="underline">
          Back to reports
        </Link>
      </p>
    );
  }
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    include: {
      locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true, code: true } },
    },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];

  const thisYear = new Date().getUTCFullYear();
  const askedYear = Number(one(params.year));
  const year = Number.isInteger(askedYear) && askedYear >= 2000 && askedYear <= 2100 ? askedYear : thisYear;

  // Shops first; "company" = amounts not tied to a shop (e.g. insurance, software).
  const shopKey = one(params.shop);
  const shop = shopKey === "company" ? null : (entity.locations.find((l) => l.id === shopKey) ?? entity.locations[0] ?? null);
  const shopName = shop?.name ?? "Whole company";

  const [accounts, budget, lastYear] = await Promise.all([
    budgetAccounts(entity.id),
    budgetMonths(entity.id, year, shop?.id ?? null),
    actualMonths(entity.id, year - 1, shop?.id ?? null),
  ]);
  const monthsWithActuals = new Set<number>();
  for (const row of lastYear.values()) row.forEach((v, i) => v !== 0n && monthsWithActuals.add(i));

  const link = (changes: { entity?: string; year?: number; shop?: string }) =>
    `/reports/budget/edit?${new URLSearchParams({
      entity: changes.entity ?? entity.id,
      year: String(changes.year ?? year),
      shop: changes.shop ?? (shop?.id ?? "company"),
    })}`;

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        {entities.length > 1 ? (
          <nav aria-label="Companies" className="flex flex-wrap gap-2">
            {entities.map((e) => (
              <Link key={e.id} href={`/reports/budget/edit?entity=${e.id}&year=${year}`} aria-current={e.id === entity.id ? "page" : undefined} className={pill(e.id === entity.id)}>
                {e.legalName ?? e.name}
              </Link>
            ))}
          </nav>
        ) : null}
        <nav aria-label="Year" className="flex items-center gap-2">
          <Link href={link({ year: year - 1 })} className={pill(false)} aria-label={`Budget for ${year - 1}`}>
            ←
          </Link>
          <span className="font-semibold tabular-nums">{year}</span>
          <Link href={link({ year: year + 1 })} className={pill(false)} aria-label={`Budget for ${year + 1}`}>
            →
          </Link>
        </nav>
        <nav aria-label="Shops" className="flex flex-wrap gap-2">
          {entity.locations.map((l) => (
            <Link key={l.id} href={link({ shop: l.id })} aria-current={l.id === shop?.id ? "page" : undefined} className={pill(l.id === shop?.id)}>
              {l.name}
            </Link>
          ))}
          <Link href={link({ shop: "company" })} aria-current={shop === null ? "page" : undefined} className={pill(shop === null)}>
            Whole company
          </Link>
        </nav>
        <Link href="/reports" className="ml-auto text-zinc-600 underline dark:text-zinc-400">
          Back to reports
        </Link>
      </div>

      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {entity.legalName ?? entity.name} · {shopName} · {year}.{" "}
        {budget.months.size > 0
          ? `Last saved ${budget.updatedAt?.toISOString().slice(0, 10)}.`
          : `No ${year} budget for ${shopName} yet.`}{" "}
        {shop === null
          ? "Use “Whole company” for costs that belong to no one shop, such as insurance or software."
          : "Each shop has its own budget; costs for the whole company go under “Whole company”."}
      </p>

      <BudgetForm
        key={`${entity.id}-${year}-${shop?.id ?? "company"}`}
        entityId={entity.id}
        year={year}
        locationId={shop?.id ?? ""}
        shopName={shopName}
        accounts={accounts.map((a) => ({ id: a.id, code: a.code, name: a.name, group: a.group }))}
        initial={asText(budget.months)}
        lastYear={Object.fromEntries([...lastYear].map(([id, row]) => [id, row.map(String)]))}
        lastYearMonths={monthsWithActuals.size}
        lastYearUnfinished={year - 1 >= thisYear}
      />
    </div>
  );
}
