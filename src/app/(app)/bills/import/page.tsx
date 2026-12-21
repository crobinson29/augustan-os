import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { BillImportForm } from "./bill-import-form";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default function Page({ searchParams }: PageProps<"/bills/import">) {
  return (
    <>
      <PageHeader title="Import bills" description="Bring in vendor invoices from a CSV file, such as a distributor's invoice export." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <ImportBills searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ImportBills({ searchParams }: { searchParams: PageProps<"/bills/import">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "MEMBER")) return <p className="mt-6 text-sm text-zinc-600">Viewers can&apos;t import bills.</p>;
  const params = await searchParams;
  const entities = await db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link href="/bills" className="underline">‹ Bills</Link>
        {entities.length > 1 ? <span className="text-zinc-600">For {entity.name}.</span> : null}
        {entities.filter((e) => e.id !== entity.id).map((e) => (
          <Link key={e.id} href={`/bills/import?entity=${e.id}`} className="underline">Switch to {e.name}</Link>
        ))}
      </div>
      <BillImportForm key={entity.id} entityId={entity.id} />
      <p className="text-xs text-zinc-500">
        Bills come in as drafts, so nothing reaches the books until someone records them (or approves them, when bills need approval).
        A bill already entered for the same vendor and invoice number is skipped. Vendors not found by name are added.
      </p>
    </div>
  );
}
