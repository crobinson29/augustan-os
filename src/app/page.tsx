import { ComingSoon, PageHeader } from "@/components/page-header";

export default function DashboardPage() {
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Cash, revenue, expenses and profit at a glance."
      />
      <ComingSoon milestone="M3">
        Key numbers and charts, where every figure can be clicked through to the transactions
        behind it.
      </ComingSoon>
    </>
  );
}
