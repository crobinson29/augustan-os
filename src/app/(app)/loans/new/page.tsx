import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { loanAccountChoices } from "@/modules/finance/loan-data";
import { one } from "../../inventory/shared";
import { LoanForm } from "../loan-form";

export default function Page({ searchParams }: PageProps<"/loans/new">) {
  return (
    <>
      <PageHeader title="Add a loan" description="Its terms make the payment schedule; each payment is then recorded in the books from the loan." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <NewLoan searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewLoan({ searchParams }: { searchParams: PageProps<"/loans/new">["searchParams"] }) {
  const { organization } = await requireRole("ADMIN");
  const params = await searchParams;
  const entities = await db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const accounts = await loanAccountChoices(entity.id);
  return (
    <div className="mt-6 flex flex-col gap-4">
      <p className="text-sm">
        <Link href={`/loans?entity=${entity.id}`} className="text-accent hover:underline">
          ‹ Loans
        </Link>{" "}
        · {entity.name}
      </p>
      <p className="max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">
        The amount still owed when the loan came onto these books goes in through Opening balances (or the entry that recorded the
        money borrowed). Here, give the loan&apos;s terms as the bank set them: the first payment is the first one made after that.
      </p>
      <LoanForm
        entityId={entity.id}
        values={{ loanAccountId: accounts.defaults.loan, interestAccountId: accounts.defaults.interest, paidFromAccountId: accounts.defaults.paidFrom }}
        accounts={accounts}
        locked={false}
      />
    </div>
  );
}
