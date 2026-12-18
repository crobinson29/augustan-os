import { Suspense } from "react";
import { InvoiceList } from "@/components/invoices/invoice-pages";
import { PageHeader } from "@/components/page-header";

export default function Page({ searchParams }: PageProps<"/bills">) {
  return (
    <>
      <PageHeader title="Bills" description="What vendors have charged you, what's due and what you've paid." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <InvoiceList kind="BILL" searchParams={searchParams} />
      </Suspense>
    </>
  );
}
