import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { loanAccountChoices } from "@/modules/finance/loan-data";
import { card, Notices, one } from "../../../inventory/shared";
import { createCreditLineAction } from "../actions";
import { CreditLineFields } from "../line-fields";

export default function Page({ searchParams }: PageProps<"/loans/credit/new">) {
  return (
    <>
      <PageHeader title="Add a line of credit" description="Borrow and repay any time up to a limit; each draw, repayment and interest charge goes in the books." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <NewLine searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewLine({ searchParams }: { searchParams: PageProps<"/loans/credit/new">["searchParams"] }) {
  const { organization } = await requireRole("ADMIN");
  const params = await searchParams;
  const entities = await db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const choices = await loanAccountChoices(entity.id);
  return (
    <div className="mt-6 flex flex-col gap-4">
      <Link href={`/loans?entity=${entity.id}`} className="text-sm text-accent hover:underline">‹ Loans</Link>
      <Notices error={one(params.error)} done="" />
      <form action={createCreditLineAction} className={`${card} flex flex-col gap-4 p-4`}>
        <input type="hidden" name="entity" value={entity.id} />
        <p className="text-sm">Company: <span className="font-medium">{entity.name}</span></p>
        <CreditLineFields choices={choices} today={new Date().toISOString().slice(0, 10)} />
        <div><button className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">Add line of credit</button></div>
      </form>
    </div>
  );
}
