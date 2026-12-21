import { Suspense } from "react";
import { InvoiceDetail } from "@/components/invoices/invoice-pages";

export default function Page({ params, searchParams }: PageProps<"/invoices/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <InvoiceDetail kind="INVOICE" params={params} searchParams={searchParams} />
    </Suspense>
  );
}
