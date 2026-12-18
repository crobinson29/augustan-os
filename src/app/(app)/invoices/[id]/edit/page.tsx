import { Suspense } from "react";
import { EditInvoice } from "@/components/invoices/invoice-pages";
import { PageHeader } from "@/components/page-header";

export default function Page({ params }: PageProps<"/invoices/[id]/edit">) {
  return (
    <>
      <PageHeader title="Edit draft invoice" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <EditInvoice kind="INVOICE" params={params} />
      </Suspense>
    </>
  );
}
