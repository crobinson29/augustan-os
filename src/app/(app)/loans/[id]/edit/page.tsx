import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { loanAccountChoices } from "@/modules/finance/loan-data";
import { formatRateMilli } from "@/modules/finance/loans";
import { LoanForm } from "../../loan-form";

const cents = (c: bigint | null) => (c === null ? "" : `${c / 100n}.${String(c % 100n).padStart(2, "0")}`);

export default function Page({ params }: PageProps<"/loans/[id]/edit">) {
  return (
    <>
      <PageHeader title="Change loan" description="Name, lender, note and the paying account can always change; the terms only until a payment is in the books." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <EditLoan params={params} />
      </Suspense>
    </>
  );
}

async function EditLoan({ params }: { params: PageProps<"/loans/[id]/edit">["params"] }) {
  const { organization } = await requireRole("ADMIN");
  const { id } = await params;
  const loan = await db.loan.findFirst({ where: { id, entity: { organizationId: organization.id } }, include: { _count: { select: { payments: true } } } });
  if (!loan) notFound();
  const accounts = await loanAccountChoices(loan.entityId);
  return (
    <div className="mt-6 flex flex-col gap-4">
      <p className="text-sm">
        <Link href={`/loans/${loan.id}`} className="text-accent hover:underline">
          ‹ {loan.name}
        </Link>
      </p>
      <LoanForm
        entityId={loan.entityId}
        loanId={loan.id}
        locked={loan._count.payments > 0}
        accounts={accounts}
        values={{
          name: loan.name,
          lender: loan.lender,
          note: loan.note,
          kind: loan.kind,
          principal: cents(loan.principal),
          rate: formatRateMilli(loan.rateMilli).replace("%", ""),
          firstPaymentDate: loan.firstPaymentDate.toISOString().slice(0, 10),
          termMonths: loan.termMonths === null ? "" : String(loan.termMonths),
          payment: cents(loan.payment),
          loanAccountId: loan.loanAccountId,
          interestAccountId: loan.interestAccountId,
          paidFromAccountId: loan.paidFromAccountId,
        }}
      />
    </div>
  );
}
