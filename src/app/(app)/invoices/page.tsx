import { Suspense } from "react";
import { InvoiceList } from "@/components/invoices/invoice-pages";
import { PageHeader } from "@/components/page-header";

export default function Page({ searchParams }: PageProps<"/invoices">) {
  return (
    <>
      <PageHeader title="Invoices" description="What you've charged customers, what's been paid and what's still owed." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <InvoiceList kind="INVOICE" searchParams={searchParams} />
      </Suspense>
    </>
  );
}
