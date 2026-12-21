import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { InvoiceTable, invoiceRowSelect } from "@/components/invoices/invoice-table";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { contactRole } from "@/modules/operations/contacts";
import { openTotals } from "@/modules/operations/invoices";
import { setContactArchived } from "../actions";
import { billAccounts } from "../bill-accounts";
import { ContactForm } from "../contact-form";

export default function ContactPage({ params }: PageProps<"/customers/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <ContactView params={params} />
    </Suspense>
  );
}

async function ContactView({ params }: { params: PageProps<"/customers/[id]">["params"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const contact = await db.contact.findFirst({ where: { id, organizationId: organization.id } });
  if (!contact) notFound();
  const docs = await db.invoice.findMany({
    where: { contactId: contact.id },
    orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
    take: 200,
    select: invoiceRowSelect,
  });
  const today = new Date();
  const receivable = openTotals(docs.filter((d) => d.kind === "INVOICE"), today);
  const payable = openTotals(docs.filter((d) => d.kind === "BILL"), today);
  const fmt = (n: bigint) => formatMoney(money(n, organization.baseCurrency));
  const canEdit = hasRole(role, "MEMBER");

  return (
    <>
      <PageHeader title={contact.name} description={`${contactRole(contact)}${contact.archivedAt ? " · archived" : ""}`} />
      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_26rem]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-3 text-sm">
            {contact.isCustomer ? (
              <p className="rounded-md bg-zinc-100 px-3 py-2 dark:bg-zinc-900">
                Owes you <strong className="tabular-nums">{fmt(receivable.open)}</strong>
                {receivable.overdue > 0n ? <span className="text-amber-700 dark:text-amber-400"> ({fmt(receivable.overdue)} overdue)</span> : null}
              </p>
            ) : null}
            {contact.isVendor ? (
              <p className="rounded-md bg-zinc-100 px-3 py-2 dark:bg-zinc-900">
                You owe <strong className="tabular-nums">{fmt(payable.open)}</strong>
                {payable.overdue > 0n ? <span className="text-amber-700 dark:text-amber-400"> ({fmt(payable.overdue)} overdue)</span> : null}
              </p>
            ) : null}
            {canEdit && !contact.archivedAt && contact.isCustomer ? (
              <Link href={`/invoices/new?contact=${contact.id}`} className="rounded-md bg-zinc-900 px-3 py-2 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
                New invoice
              </Link>
            ) : null}
            {canEdit && !contact.archivedAt && contact.isVendor ? (
              <Link href={`/bills/new?contact=${contact.id}`} className="rounded-md bg-zinc-900 px-3 py-2 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
                New bill
              </Link>
            ) : null}
          </div>
          <InvoiceTable rows={docs} showContact={false} showKind empty="No invoices or bills yet." />
        </div>
        <section className="h-fit rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="mb-3 font-semibold">Details</h2>
          {canEdit ? (
            <>
              <ContactForm
                id={contact.id}
                initial={{
                  name: contact.name,
                  isCustomer: contact.isCustomer,
                  isVendor: contact.isVendor,
                  email: contact.email ?? "",
                  phone: contact.phone ?? "",
                  address: contact.address ?? "",
                  notes: contact.notes ?? "",
                  paymentTermsDays: String(contact.paymentTermsDays),
                  defaultAccountCode: contact.defaultAccountCode ?? "",
                }}
                accounts={await billAccounts(organization.id)}
              />
              <form action={setContactArchived} className="mt-4 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                <input type="hidden" name="id" value={contact.id} />
                <input type="hidden" name="archive" value={contact.archivedAt ? "no" : "yes"} />
                <button className="text-sm text-zinc-600 underline dark:text-zinc-400">
                  {contact.archivedAt ? "Restore (show in lists again)" : "Archive (hide from lists; history is kept)"}
                </button>
              </form>
            </>
          ) : (
            <dl className="grid grid-cols-[7rem_1fr] gap-y-1 text-sm">
              <dt className="text-zinc-500">Email</dt>
              <dd>{contact.email ?? "–"}</dd>
              <dt className="text-zinc-500">Phone</dt>
              <dd>{contact.phone ?? "–"}</dd>
              <dt className="text-zinc-500">Address</dt>
              <dd className="whitespace-pre-line">{contact.address ?? "–"}</dd>
              <dt className="text-zinc-500">Terms</dt>
              <dd>{contact.paymentTermsDays} days</dd>
            </dl>
          )}
        </section>
      </div>
    </>
  );
}
