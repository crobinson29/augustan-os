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
import { DocumentsPanel } from "@/components/documents-panel";
import { shiftMonth } from "@/modules/finance/calculators";
import { spendByMonth } from "@/modules/operations/vendors";
import { openTotals } from "@/modules/operations/invoices";
import { setContactArchived } from "../actions";
import { billAccounts } from "../bill-accounts";
import { ContactForm } from "../contact-form";
import { PriceList } from "./price-list";
import { VendorBank } from "./vendor-bank";

export default function ContactPage({ params, searchParams }: PageProps<"/customers/[id]">) {
  return (
    <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
      <ContactView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function ContactView({ params, searchParams }: { params: PageProps<"/customers/[id]">["params"]; searchParams: PageProps<"/customers/[id]">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const query = await searchParams;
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
  // Vendors: what their bills came to each month over the last 12 months, and this year's 1099 position.
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(today.toISOString().slice(0, 7), i - 11));
  const spend = spendByMonth(
    docs.filter((d) => d.kind === "BILL" && d.status !== "DRAFT" && d.status !== "VOID").map((d) => ({ issueDate: d.issueDate.toISOString().slice(0, 10), total: d.total })),
    months,
  );
  const year = today.getUTCFullYear();
  const paidThisYear = contact.isVendor
    ? await db.invoicePayment.aggregate({
        where: { invoice: { contactId: contact.id, kind: "BILL" }, undoEntryId: null, date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
        _sum: { amount: true },
      })
    : null;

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
          {one(query.error) ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{one(query.error)}</p> : null}
          {one(query.done) ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{one(query.done)}</p> : null}
          <InvoiceTable rows={docs} showContact={false} showKind empty="No invoices or bills yet." />
          {contact.isVendor ? (
            <section className="rounded-[10px] border border-line bg-panel p-5">
              <h2 className="text-sm font-semibold">Spend, last 12 months</h2>
              <p className="mb-3 text-xs text-muted">Recorded bills by bill date. Total {fmt(spend.reduce((s, v) => s + v, 0n))}.</p>
              <div className="grid grid-cols-6 gap-2 text-xs sm:grid-cols-12">
                {months.map((m, i) => (
                  <div key={m} className="rounded-md border border-line px-1.5 py-1">
                    <p className="text-muted">{m.slice(5)}/{m.slice(2, 4)}</p>
                    <p className="tabular-nums">{spend[i] ? fmt(spend[i]).replace(/\.\d\d$/, "") : "–"}</p>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted">
                Paid in {year}: {fmt(paidThisYear?._sum.amount ?? 0n)}.{" "}
                {contact.is1099
                  ? `On the 1099 list${contact.w9OnFile ? ", W-9 on file" : ": no W-9 on file yet"}.`
                  : "Not on the 1099 list (tick it in Details if you pay them for services)."}{" "}
                <Link href={`/customers/1099?year=${year}`} className="text-accent hover:underline">1099 list</Link>
              </p>
            </section>
          ) : null}
          {contact.isVendor ? <PriceList organizationId={organization.id} contactId={contact.id} canEdit={canEdit} /> : null}
          {contact.isVendor ? <VendorBank organizationId={organization.id} contactId={contact.id} isOwner={hasRole(role, "OWNER")} /> : null}
          <DocumentsPanel
            organizationId={organization.id}
            contactId={contact.id}
            returnTo={`/customers/${contact.id}`}
            canAdd={canEdit}
            canDelete={hasRole(role, "ADMIN")}
            defaultKind={contact.isVendor ? "INSURANCE" : "CONTRACT"}
          />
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
                  is1099: contact.is1099,
                  w9OnFile: contact.w9OnFile,
                }}
                accounts={await billAccounts(organization.id)}
                taxId={{ kind: contact.taxIdKind, last4: contact.taxIdLast4, canChange: contact.isVendor && hasRole(role, "ADMIN") }}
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
