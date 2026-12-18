import { ComingSoon, PageHeader } from "@/components/page-header";

export default function TransactionsPage() {
  return (
    <>
      <PageHeader title="Transactions" description="Money in, money out and transfers, recorded with balanced double-entry." />
      <ComingSoon milestone="M2">Simple forms for recording money movements, bank statement import, and optional approvals.</ComingSoon>
    </>
  );
}
