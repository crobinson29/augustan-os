import { ComingSoon, PageHeader } from "@/components/page-header";

export default function AccountsPage() {
  return (
    <>
      <PageHeader title="Chart of accounts" description="Every account the business uses, grouped into assets, liabilities, equity, income and expenses." />
      <ComingSoon milestone="M1">A ready-made list of accounts for each company, which you can rename, add to or archive.</ComingSoon>
    </>
  );
}
