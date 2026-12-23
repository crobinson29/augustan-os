import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { BankImport, PosImport, ToastMonthImport } from "./import-forms";
import { QuickBooksImport } from "./quickbooks-forms";

/** Long QuickBooks files are recorded in batches of up to 40 seconds each. */
export const maxDuration = 60;

export default function ImportPage({ searchParams }: PageProps<"/transactions/import">) {
  return (
    <>
      <PageHeader
        title="Import"
        description="Bring in bank statements, sales from your POS and your QuickBooks books instead of typing them. Importing the same file twice never records anything twice."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <ImportView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ImportView({ searchParams }: { searchParams: PageProps<"/transactions/import">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "MEMBER")) {
    return <p className="mt-6 text-sm text-zinc-600">Viewers can&apos;t import. Ask an admin or owner to change your role.</p>;
  }
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const asked = one(params.type);
  // The Toast link moved to Settings → POS Connection; old links go there.
  if (asked === "toast-api") redirect(`/settings/connections${params.entity ? `?entity=${encodeURIComponent(one(params.entity))}` : ""}`);
  // Old tab names ("toast", "toast-month") move to the new addresses.
  if (asked === "toast" || asked === "toast-month") {
    const q = new URLSearchParams({ ...(params.entity ? { entity: one(params.entity) } : {}), type: asked === "toast" ? "pos" : "pos-summary" });
    redirect(`/transactions/import?${q}`);
  }
  const type =
    asked === "pos" || asked === "toast" ? "pos" : asked === "pos-summary" || asked === "toast-month" ? "pos-summary" : asked === "quickbooks" ? "quickbooks" : "bank";

  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    include: {
      accounts: {
        where: { archivedAt: null },
        orderBy: { code: "asc" },
        select: { id: true, code: true, name: true, type: true },
      },
      locations: {
        where: { archivedAt: null },
        orderBy: [{ code: "asc" }, { name: "asc" }],
        select: { id: true, name: true, code: true },
      },
    },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  const common = {
    entityId: entity.id,
    currency: entity.currency,
    accounts: entity.accounts,
    locations: entity.locations,
  };
  const tab = (t: typeof type, label: string) => (
    <Link
      href={`/transactions/import?entity=${entity.id}&type=${t}`}
      aria-current={type === t ? "page" : undefined}
      className={
        type === t
          ? "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
          : "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      }
    >
      {label}
    </Link>
  );

  return (
    <div className="mt-6 flex flex-col gap-4">
      {entities.length > 1 ? (
        <p className="text-sm text-zinc-600">
          Importing into <strong>{entity.legalName ?? entity.name}</strong>.{" "}
          {entities
            .filter((e) => e.id !== entity.id)
            .map((e) => (
              <Link key={e.id} href={`/transactions/import?entity=${e.id}&type=${type}`} className="mr-2 underline">
                Switch to {e.name}
              </Link>
            ))}
        </p>
      ) : null}
      <nav aria-label="Kind of file" className="flex gap-2">
        {tab("bank", "Bank Statements")}
        {tab("pos", "POS Daily Summary")}
        {tab("pos-summary", "POS Weekly / Monthly Summary")}
        {tab("quickbooks", "QuickBooks")}
      </nav>
      {type === "quickbooks" ? (
        <QuickBooksImport {...common} isAdmin={hasRole(role, "ADMIN")} />
      ) : (
      <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        {type === "bank" ? (
          <BankImport {...common} startAccountId={one(params.account)} />
        ) : type === "pos" ? (
          <PosImport {...common} />
        ) : (
          <ToastMonthImport {...common} />
        )}
      </section>
      )}
      {type === "quickbooks" ? null : (
      <p className="text-xs text-zinc-500">
        Sample files to try, in <code>docs/samples/</code> in the project folder: <code>bank-statement-sample.csv</code>{" "}
        or <code>.qfx</code>, <code>pos-daily-sales-sample.csv</code>, <code>square-transactions-sample.csv</code> and{" "}
        <code>pos-sales-summary-sample.xlsx</code>.
      </p>
      )}
    </div>
  );
}
