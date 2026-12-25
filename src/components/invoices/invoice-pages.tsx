/**
 * The screens for invoices and bills. The routes under /invoices and /bills are thin
 * wrappers that pass the kind, so both always work the same way.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteDraftAction, type InvoiceFormText } from "@/app/(app)/invoices/actions";
import { InvoiceForm, type FormContact, type FormEntity } from "@/components/invoices/invoice-form";
import { InvoiceTable, invoiceRowSelect } from "@/components/invoices/invoice-table";
import { PaymentForm, RecordButton, UndoPaymentButton, VoidForm } from "@/components/invoices/invoice-actions";
import type { InvoiceKind, InvoiceStatus } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { DocumentsPanel } from "@/components/documents-panel";
import { BillItemCosts } from "./bill-item-costs";
import { OnlinePayment } from "./online-payment";
import { emailInvoiceAction } from "@/app/(app)/invoices/pay-link-actions";
import { emailConfigured } from "@/lib/email";
import { lastInvoiceEmail } from "@/modules/operations/invoice-email-data";
import { accountGroupLabels } from "@/modules/finance/accounts";
import { formatEntryNumber, toDateInput } from "@/modules/finance/journal";
import { isCashAccount } from "@/modules/finance/reports";
import { lineAccountTypes } from "@/modules/operations/invoice-posting";
import {
  balanceDue,
  dueDateFor,
  dueState,
  formatInvoiceNumber,
  formatQuantity,
  kindWords,
  openTotals,
  PAYABLE_CODE,
  RECEIVABLE_CODE,
} from "@/modules/operations/invoices";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const statusFilters: { key: string; label: string; where: InvoiceStatus[] | "overdue" | "waiting" | null; billsOnly?: boolean }[] = [
  { key: "open", label: "Unpaid", where: ["OPEN"] },
  { key: "overdue", label: "Overdue", where: "overdue" },
  { key: "draft", label: "Drafts", where: ["DRAFT"] },
  { key: "waiting", label: "Waiting for approval", where: "waiting", billsOnly: true },
  { key: "paid", label: "Paid", where: ["PAID"] },
  { key: "void", label: "Void", where: ["VOID"] },
  { key: "all", label: "All", where: null },
];

// ─── List ───────────────────────────────────────────────────────────────────

export async function InvoiceList({ kind, searchParams }: { kind: InvoiceKind; searchParams: SearchParams }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const words = kindWords[kind];
  const filters = statusFilters.filter((f) => !f.billsOnly || kind === "BILL");
  const filter = filters.find((f) => f.key === one(params.status)) ?? filters[0];
  const today = new Date();
  const startOfToday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const base = { entity: { organizationId: organization.id }, kind };

  const [rows, openDocs] = await Promise.all([
    db.invoice.findMany({
      where: {
        ...base,
        ...(filter.where === "overdue"
          ? { status: "OPEN" as const, dueDate: { lt: startOfToday } }
          : filter.where === "waiting"
            ? { status: "DRAFT" as const, submittedAt: { not: null } }
            : filter.where
            ? { status: { in: filter.where } }
            : {}),
      },
      orderBy: [{ issueDate: "desc" }, { number: "desc" }],
      take: 300,
      select: invoiceRowSelect,
    }),
    db.invoice.findMany({ where: { ...base, status: "OPEN" }, select: { status: true, dueDate: true, total: true, amountPaid: true } }),
  ]);
  const totals = openTotals(openDocs, today);
  const fmt = (n: bigint) => formatMoney(money(n, organization.baseCurrency));
  const owedWord = kind === "INVOICE" ? "Owed to you" : "You owe";

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile label="Overdue" value={fmt(totals.overdue)} href={`${words.path}?status=overdue`} warn={totals.overdue > 0n} />
        <Tile label="Due in the next 14 days" value={fmt(totals.dueSoon)} href={`${words.path}?status=open`} />
        <Tile label={`${owedWord}, all unpaid`} value={fmt(totals.open)} href={`${words.path}?status=open`} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Show" className="flex flex-wrap gap-2 text-sm">
          {filters.map((f) => (
            <Link
              key={f.key}
              href={`${words.path}?status=${f.key}`}
              aria-current={f.key === filter.key ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${f.key === filter.key ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
            >
              {f.label}
            </Link>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {kind === "BILL" ? (
            <>
              <Link href="/bills/pay" className="underline">Pay bills</Link>
              <Link href="/bills/recurring" className="underline">Recurring</Link>
              {hasRole(role, "MEMBER") ? <Link href="/bills/scan" className="underline">Read a bill (PDF or photo)</Link> : null}
              {hasRole(role, "MEMBER") ? <Link href="/bills/import" className="underline">Import</Link> : null}
            </>
          ) : null}
          {hasRole(role, "MEMBER") ? (
            <Link href={`${words.path}/new`} className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
              New {words.one}
            </Link>
          ) : null}
        </div>
      </div>
      <InvoiceTable rows={rows} empty={filter.key === "open" ? `No unpaid ${words.plural.toLowerCase()}.` : `No ${words.plural.toLowerCase()} here.`} />
    </div>
  );
}

function Tile({ label, value, href, warn }: { label: string; value: string; href: string; warn?: boolean }) {
  return (
    <Link href={href} className="rounded-lg border border-zinc-200 bg-white p-4 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950">
      <span className="block text-xs text-zinc-500">{label}</span>
      <span className={`mt-1 block text-xl font-semibold tabular-nums ${warn ? "text-amber-700 dark:text-amber-400" : ""}`}>{value}</span>
    </Link>
  );
}

// ─── New and edit ───────────────────────────────────────────────────────────

async function formData(organizationId: string, kind: InvoiceKind): Promise<{ entities: FormEntity[]; contacts: FormContact[] }> {
  const [entities, contacts] = await Promise.all([
    db.entity.findMany({
      where: { organizationId, archivedAt: null },
      orderBy: { name: "asc" },
      include: {
        locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } },
        accounts: {
          where: { archivedAt: null, type: { in: lineAccountTypes[kind] }, code: { notIn: [RECEIVABLE_CODE, PAYABLE_CODE] } },
          orderBy: { code: "asc" },
          select: { id: true, code: true, name: true, group: true, type: true },
        },
      },
    }),
    db.contact.findMany({
      where: { organizationId, archivedAt: null, ...(kind === "INVOICE" ? { isCustomer: true } : { isVendor: true }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true, paymentTermsDays: true, defaultAccountCode: true },
    }),
  ]);
  return {
    entities: entities.map((e) => ({
      id: e.id,
      name: e.legalName ?? e.name,
      currency: e.currency,
      locations: e.locations,
      // Cash accounts are for payments, not for what's being charged.
      accounts: e.accounts
        .filter((a) => !isCashAccount(a.code, a.type))
        .map((a) => ({ id: a.id, code: a.code, name: a.name, group: accountGroupLabels[a.group] })),
    })),
    contacts,
  };
}

export async function NewInvoice({ kind, searchParams }: { kind: InvoiceKind; searchParams: SearchParams }) {
  const { organization, role } = await requireMember();
  const words = kindWords[kind];
  if (!hasRole(role, "MEMBER")) return <p className="mt-6 text-sm text-zinc-600">Viewers can&apos;t create {words.plural.toLowerCase()}.</p>;
  const params = await searchParams;
  const { entities, contacts } = await formData(organization.id, kind);
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const contact = contacts.find((c) => c.id === one(params.contact));
  const today = toDateInput(new Date());
  const initial: InvoiceFormText = {
    entityId: entities[0].id,
    contactId: contact?.id ?? "",
    reference: "",
    issueDate: today,
    dueDate: toDateInput(dueDateFor(new Date(`${today}T00:00:00Z`), contact?.paymentTermsDays ?? 30)),
    locationId: "",
    memo: "",
    lines: [],
  };
  const startAccount = contact?.defaultAccountCode ? entities[0].accounts.find((a) => a.code === contact.defaultAccountCode) : undefined;
  if (startAccount) initial.lines = [{ description: "", quantity: "1", price: "", accountId: startAccount.id }];
  return (
    <div className="mt-6 max-w-5xl">
      <InvoiceForm kind={kind} entities={entities} contacts={contacts} initial={initial} />
    </div>
  );
}

export async function EditInvoice({ kind, params }: { kind: InvoiceKind; params: Promise<{ id: string }> }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  const invoice = await db.invoice.findFirst({
    where: { id, kind, entity: { organizationId: organization.id } },
    include: { lines: { orderBy: { position: "asc" } }, entity: true },
  });
  if (!invoice) notFound();
  const words = kindWords[kind];
  if (invoice.status !== "DRAFT" || !hasRole(role, "MEMBER")) {
    return (
      <p className="mt-6 text-sm text-zinc-600">
        Only drafts can be changed.{" "}
        <Link href={`${words.path}/${invoice.id}`} className="underline">
          Back to the {words.one}
        </Link>
      </p>
    );
  }
  const { entities, contacts } = await formData(organization.id, kind);
  const fmtPrice = (cents: bigint) => toDecimalString(money(cents, invoice.entity.currency));
  return (
    <div className="mt-6 max-w-5xl">
      <InvoiceForm
        kind={kind}
        invoiceId={invoice.id}
        entities={entities}
        contacts={contacts}
        initial={{
          entityId: invoice.entityId,
          contactId: invoice.contactId,
          reference: invoice.reference ?? "",
          issueDate: toDateInput(invoice.issueDate),
          dueDate: toDateInput(invoice.dueDate),
          locationId: invoice.locationId ?? "",
          memo: invoice.memo ?? "",
          lines: invoice.lines.map((l) => ({
            description: l.description,
            quantity: formatQuantity(l.quantityMilli),
            price: fmtPrice(l.unitPrice),
            accountId: l.accountId,
          })),
        }}
      />
    </div>
  );
}

// ─── Detail ─────────────────────────────────────────────────────────────────

export async function InvoiceDetail({
  kind,
  params,
  searchParams,
}: {
  kind: InvoiceKind;
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { organization, role, user } = await requireMember();
  const { id } = await params;
  const query = (await searchParams) ?? {};
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const notice = { error: pick(query.error), done: pick(query.done), similar: pick(query.similar) === "1" };
  const words = kindWords[kind];
  const invoice = await db.invoice.findFirst({
    where: { id, kind, entity: { organizationId: organization.id } },
    include: {
      entity: true,
      contact: true,
      location: { select: { name: true } },
      lines: { orderBy: { position: "asc" }, include: { account: { select: { code: true, name: true } } } },
      payments: {
        orderBy: { date: "asc" },
        include: {
          account: { select: { code: true, name: true } },
          entry: { select: { id: true, number: true } },
          undoEntry: { select: { id: true, number: true } },
        },
      },
      entry: { select: { id: true, number: true } },
      voidEntry: { select: { id: true, number: true } },
    },
  });
  if (!invoice) notFound();
  const fmt = (n: bigint) => formatMoney(money(n, invoice.entity.currency));
  const canEdit = hasRole(role, "MEMBER");
  const state = dueState(invoice, new Date());
  const owed = balanceDue(invoice);
  const cashAccounts = canEdit
    ? (
        await db.ledgerAccount.findMany({
          where: { entityId: invoice.entityId, archivedAt: null, type: "ASSET" },
          orderBy: { code: "asc" },
          select: { id: true, code: true, name: true, type: true },
        })
      ).filter((a) => isCashAccount(a.code, a.type))
    : [];
  const bank = cashAccounts.find((a) => a.code === "1010") ?? cashAccounts[0];
  const number = formatInvoiceNumber(kind, invoice.number);
  const canEmail = kind === "INVOICE" && canEdit && (invoice.status === "OPEN" || invoice.status === "PAID") && emailConfigured();
  const lastEmail = kind === "INVOICE" ? await lastInvoiceEmail(organization.id, invoice.id) : null;

  return (
    <div className="mt-6 flex max-w-5xl flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-zinc-500">
            <Link href={words.path} className="underline-offset-2 hover:underline">
              {words.plural}
            </Link>{" "}
            / {number}
          </p>
          <h2 className="text-xl font-semibold">
            {words.title} {number} ·{" "}
            <Link href={`/customers/${invoice.contact.id}`} className="underline-offset-2 hover:underline">
              {invoice.contact.name}
            </Link>
          </h2>
          <p className={`text-sm ${state.tone === "warning" ? "font-medium text-amber-700 dark:text-amber-400" : state.tone === "good" ? "text-green-700 dark:text-green-400" : "text-zinc-600 dark:text-zinc-400"}`}>
            {state.label}
            {invoice.status === "OPEN" ? ` · ${fmt(owed)} still owed` : ""}
          </p>
          {lastEmail?.sentAt ? (
            <p className="text-xs text-zinc-500">
              Last emailed to {lastEmail.to.join(", ")} on {lastEmail.sentAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <a
            href={`${words.path}/${invoice.id}/pdf`}
            className="rounded-md border border-zinc-300 px-3 py-2 font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            Download PDF
          </a>
          {canEmail ? (
            <form action={emailInvoiceAction}>
              <input type="hidden" name="id" value={invoice.id} />
              <button
                disabled={!invoice.contact.email}
                title={invoice.contact.email ? `Send the PDF to ${invoice.contact.email}` : "Add the customer's email on their contact page first"}
                className="rounded-md border border-zinc-300 px-3 py-2 font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                Email to customer
              </button>
            </form>
          ) : null}
          {invoice.status === "DRAFT" && canEdit ? (
            <Link href={`${words.path}/${invoice.id}/edit`} className="rounded-md border border-zinc-300 px-3 py-2 font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900">
              Edit draft
            </Link>
          ) : null}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-zinc-500">{kind === "INVOICE" ? "Invoice date" : "Bill date"}</dt>
          <dd>{toDateInput(invoice.issueDate)}</dd>
        </div>
        <div>
          <dt className="text-zinc-500">Due</dt>
          <dd>{toDateInput(invoice.dueDate)}</dd>
        </div>
        <div>
          <dt className="text-zinc-500">Company · shop</dt>
          <dd>
            {invoice.entity.legalName ?? invoice.entity.name}
            {invoice.location ? ` · ${invoice.location.name}` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-zinc-500">In the books</dt>
          <dd>
            {invoice.entry ? (
              <Link href={`/transactions/${invoice.entry.id}`} className="underline">
                {formatEntryNumber(invoice.entry.number)}
              </Link>
            ) : invoice.openingSource === "quickbooks" ? (
              "Brought over from QuickBooks (its balance was already in the books)"
            ) : (
              "Not yet (draft)"
            )}
            {invoice.voidEntry ? (
              <>
                {", voided by "}
                <Link href={`/transactions/${invoice.voidEntry.id}`} className="underline">
                  {formatEntryNumber(invoice.voidEntry.number)}
                </Link>
              </>
            ) : null}
          </dd>
        </div>
        {invoice.reference ? (
          <div>
            <dt className="text-zinc-500">Their reference</dt>
            <dd>{invoice.reference}</dd>
          </div>
        ) : null}
      </dl>

      <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">Description</th>
              <th className="py-2 pr-4 text-left font-medium">Account</th>
              <th className="py-2 pr-4 text-right font-medium">Qty</th>
              <th className="py-2 pr-4 text-right font-medium">Price</th>
              <th className="py-2 pr-4 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((l) => (
              <tr key={l.id} className="border-t border-zinc-100 tabular-nums dark:border-zinc-900">
                <td className="px-4 py-2">{l.description}</td>
                <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">
                  <span className="font-mono text-xs">{l.account.code}</span> {l.account.name}
                </td>
                <td className="py-2 pr-4 text-right">{formatQuantity(l.quantityMilli)}</td>
                <td className="py-2 pr-4 text-right">{fmt(l.unitPrice)}</td>
                <td className="py-2 pr-4 text-right">{fmt(l.amount)}</td>
              </tr>
            ))}
            <tr className="border-t border-zinc-200 font-semibold tabular-nums dark:border-zinc-800">
              <td className="px-4 py-2" colSpan={4}>
                Total
              </td>
              <td className="py-2 pr-4 text-right">{fmt(invoice.total)}</td>
            </tr>
            {invoice.amountPaid > 0n ? (
              <tr className="tabular-nums">
                <td className="px-4 py-1 text-zinc-600 dark:text-zinc-400" colSpan={4}>
                  Paid
                </td>
                <td className="py-1 pr-4 text-right">{fmt(-invoice.amountPaid)}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
      {invoice.memo ? <p className="text-sm whitespace-pre-line text-zinc-600 dark:text-zinc-400">{invoice.memo}</p> : null}

      {invoice.payments.length > 0 ? (
        <section>
          <h3 className="mb-2 font-semibold">Payments</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {invoice.payments.map((p) => (
              <li key={p.id} className={p.undoEntry ? "text-zinc-500 line-through" : ""}>
                {toDateInput(p.date)} · <span className="tabular-nums">{fmt(p.amount)}</span> · {p.account.code} {p.account.name} ·{" "}
                <Link href={`/transactions/${p.entry.id}`} className="underline">
                  {formatEntryNumber(p.entry.number)}
                </Link>
                {p.checkNumber !== null ? (
                  <>
                    {" "}
                    · Check #{p.checkNumber}
                    {p.undoEntry ? null : (
                      <>
                        {" "}
                        <a href={`/bills/checks?${new URLSearchParams({ payments: p.id })}`} className="underline">
                          Print
                        </a>
                      </>
                    )}
                  </>
                ) : null}
                {p.undoEntry ? (
                  <span className="no-underline">
                    {" "}
                    (undone by{" "}
                    <Link href={`/transactions/${p.undoEntry.id}`} className="underline">
                      {formatEntryNumber(p.undoEntry.number)}
                    </Link>
                    )
                  </span>
                ) : canEdit && invoice.status !== "VOID" ? (
                  <>
                    {" "}
                    · <UndoPaymentButton paymentId={p.id} />
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {notice.error ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{notice.error}</p> : null}
      {notice.done ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{notice.done}</p> : null}

      {canEdit && invoice.status === "DRAFT" ? (
        <section className="flex flex-wrap items-start gap-6 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <div>
            <h3 className="mb-2 font-semibold">Ready?</h3>
            {kind === "BILL" && invoice.entity.billApprovalRequired ? (
              invoice.submittedById === null ? (
                <RecordButton id={invoice.id} label="Send for approval" similar={notice.similar} note="Bill approval is on: an admin or owner other than you records it." />
              ) : invoice.submittedById === user.id || !hasRole(role, "ADMIN") ? (
                <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
                  Waiting for approval since {invoice.submittedAt?.toLocaleDateString("en-US")}. An admin or owner other than the person who sent it records it. Editing the draft takes it back.
                </p>
              ) : (
                <RecordButton id={invoice.id} label="Approve and record" similar={notice.similar} note="Sent for approval. Check it against the vendor's invoice, then record it." />
              )
            ) : (
              <RecordButton id={invoice.id} label={`Record ${words.one} in the books`} similar={notice.similar} />
            )}
          </div>
          <form action={deleteDraftAction} className="mt-8">
            <input type="hidden" name="id" value={invoice.id} />
            <input type="hidden" name="kind" value={kind} />
            <button className="text-sm text-zinc-600 underline dark:text-zinc-400">Delete draft</button>
          </form>
        </section>
      ) : null}

      {kind === "INVOICE" && invoice.status !== "DRAFT" ? (
        <OnlinePayment organizationId={organization.id} invoiceId={invoice.id} currency={invoice.entity.currency} open={invoice.status === "OPEN"} canEdit={canEdit} />
      ) : null}

      {canEdit && invoice.status === "OPEN" && bank ? (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h3 className="mb-3 font-semibold">{kind === "INVOICE" ? "Record a payment received" : "Record a payment made"}</h3>
          <PaymentForm
            key={invoice.amountPaid.toString()}
            id={invoice.id}
            owed={toDecimalString(money(owed, invoice.entity.currency))}
            today={toDateInput(new Date())}
            cashAccounts={cashAccounts.map((a) => ({ id: a.id, label: `${a.code} ${a.name}` }))}
            defaultAccountId={bank.id}
            verb={kind === "INVOICE" ? "received" : "made"}
            checks={kind === "BILL"}
          />
        </section>
      ) : null}

      {canEdit && invoice.status === "OPEN" && invoice.amountPaid === 0n && invoice.entryId ? (
        <section className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <h3 className="mb-2 font-semibold">Made a mistake?</h3>
          <VoidForm id={invoice.id} what={words.one} />
        </section>
      ) : null}

      {kind === "BILL" ? <BillItemCosts organizationId={organization.id} billId={invoice.id} currency={invoice.entity.currency} canEdit={canEdit} /> : null}

      <DocumentsPanel
        organizationId={organization.id}
        invoiceId={invoice.id}
        returnTo={`/${kind === "BILL" ? "bills" : "invoices"}/${invoice.id}`}
        canAdd={canEdit}
        canDelete={hasRole(role, "ADMIN")}
        defaultKind={kind === "BILL" ? "INVOICE_COPY" : "OTHER"}
      />
    </div>
  );
}
