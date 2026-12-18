import { Suspense } from "react";
import { NewInvoice } from "@/components/invoices/invoice-pages";
import { PageHeader } from "@/components/page-header";

export default function Page({ searchParams }: PageProps<"/invoices/new">) {
  return (
    <>
      <PageHeader title="New invoice" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <NewInvoice kind="INVOICE" searchParams={searchParams} />
      </Suspense>
    </>
  );
}
