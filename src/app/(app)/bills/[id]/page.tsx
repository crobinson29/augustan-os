import { Suspense } from "react";
import { InvoiceDetail } from "@/components/invoices/invoice-pages";

export default function Page({ params, searchParams }: PageProps<"/bills/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <InvoiceDetail kind="BILL" params={params} searchParams={searchParams} />
    </Suspense>
  );
}
