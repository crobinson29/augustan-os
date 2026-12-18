import { ComingSoon, PageHeader } from "@/components/page-header";

export default function CustomersPage() {
  return (
    <>
      <PageHeader title="Customers & vendors" description="The people and companies you sell to and buy from." />
      <ComingSoon milestone="M4">Customers, vendors, invoices and bills that flow into the books automatically.</ComingSoon>
    </>
  );
}
