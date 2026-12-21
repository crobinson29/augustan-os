// Documents (Module 8): every file the organization keeps, what needs renewing, and uploads
// that aren't tied to one vendor or bill (a lease, the business license, a health permit).
import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { documentKinds, expiryStatus, expiryText, needsRenewal, ORGANIZATION_QUOTA_BYTES, sizeText } from "@/modules/documents/documents";
import { documentListSelect, usedBytes } from "@/modules/documents/documents-data";
import { deleteDocumentAction, editDocumentAction, uploadDocumentAction } from "./actions";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const card = "rounded-[10px] border border-line bg-panel p-5";
const dayText = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const badge = { expired: "bg-bad-soft text-bad", soon: "bg-warn-soft text-warn", ok: "text-muted" } as const;

export default function DocumentsPage({ searchParams }: PageProps<"/documents">) {
  return (
    <>
      <PageHeader title="Documents" description="Vendor invoices, receipts, contracts, insurance certificates, licenses and permits, kept with the books." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <Documents searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Documents({ searchParams }: { searchParams: PageProps<"/documents">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const kind = one(params.kind);
  const search = one(params.q).trim().slice(0, 80);
  const kindFilter = kind in documentKinds ? (kind as keyof typeof documentKinds) : null;
  const [docs, dated, used, entities, vendors] = await Promise.all([
    db.document.findMany({
      where: {
        organizationId: organization.id,
        ...(kindFilter ? { kind: kindFilter } : {}),
        ...(search ? { OR: [{ title: { contains: search, mode: "insensitive" } }, { contact: { name: { contains: search, mode: "insensitive" } } }] } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: documentListSelect,
    }),
    db.document.findMany({ where: { organizationId: organization.id, expiresOn: { not: null } }, select: documentListSelect }),
    usedBytes(organization.id),
    db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.contact.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const renew = needsRenewal(dated.map((d) => ({ ...d, expiresOn: dayText(d.expiresOn) })), today);
  const canAdd = hasRole(role, "MEMBER");
  const canDelete = hasRole(role, "ADMIN");
  const attachedTo = (d: (typeof docs)[number]) =>
    d.invoice ? (
      <Link href={`/${d.invoice.kind === "BILL" ? "bills" : "invoices"}/${d.invoice.id}`} className="hover:text-accent hover:underline">
        {d.invoice.kind === "BILL" ? "Bill" : "Invoice"}{d.contact ? ` · ${d.contact.name}` : ""}
      </Link>
    ) : d.contact ? (
      <Link href={`/customers/${d.contact.id}`} className="hover:text-accent hover:underline">{d.contact.name}</Link>
    ) : (
      d.entity?.name ?? "Organization"
    );

  return (
    <div className="mt-6 flex flex-col gap-4">
      {one(params.error) ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{one(params.error)}</p> : null}
      {one(params.done) ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{one(params.done)}</p> : null}

      <section className={card}>
        <h2 className="text-sm font-semibold">Needs renewing</h2>
        {renew.length === 0 ? (
          <p className="mt-1 text-sm text-muted">Nothing expired or running out in the next 60 days. Give insurance certificates, licenses and permits an expiry date and they show here in time.</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-line">
            {renew.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className={`rounded px-1.5 py-0.5 text-xs ${badge[d.expiry.status]}`}>{expiryText(d.expiry, d.expiresOn!)}</span>
                <a href={`/documents/${d.id}/file`} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">{d.title}</a>
                <span className="text-xs text-muted">{documentKinds[d.kind]} · {d.contact?.name ?? d.entity?.name ?? "Organization"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`${card} overflow-x-auto`}>
        <form action="/documents" className="mb-3 flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Search title or vendor</span>
            <input name="q" defaultValue={search} className={`${inputClass} w-56`} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Kind</span>
            <select name="kind" defaultValue={kindFilter ?? ""} className={inputClass}>
              <option value="">All kinds</option>
              {Object.entries(documentKinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          <button className="rounded-md border border-line px-3 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">Show</button>
          <span className="ml-auto text-xs text-muted">{sizeText(used)} of {sizeText(ORGANIZATION_QUOTA_BYTES)} used</span>
        </form>
        <table className="w-full min-w-[44rem] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="py-1.5 font-medium">Title</th>
              <th className="py-1.5 font-medium">Kind</th>
              <th className="py-1.5 font-medium">With</th>
              <th className="py-1.5 font-medium">Expires</th>
              <th className="py-1.5 font-medium">Added</th>
              <th className="py-1.5 text-right font-medium">Size</th>
              {canDelete ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => {
              const expiresOn = dayText(d.expiresOn);
              const s = expiryStatus(expiresOn, today);
              return (
                <tr key={d.id} className="border-b border-line/60">
                  <td className="py-1.5">
                    <a href={`/documents/${d.id}/file`} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">{d.title}</a>
                    {d.note ? <span className="block text-xs text-muted">{d.note}</span> : null}
                    {canAdd ? (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-muted hover:text-accent">Edit</summary>
                        <form action={editDocumentAction} className="mt-2 grid max-w-xl gap-2 sm:grid-cols-2">
                          <input type="hidden" name="id" value={d.id} />
                          <input type="hidden" name="returnTo" value="/documents" />
                          <input name="title" defaultValue={d.title} aria-label="Title" className={inputClass} />
                          <select name="kind" defaultValue={d.kind} aria-label="Kind" className={inputClass}>
                            {Object.entries(documentKinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                          </select>
                          <input type="date" name="expiresOn" defaultValue={expiresOn ?? ""} aria-label="Expires" className={inputClass} />
                          <input name="note" defaultValue={d.note ?? ""} aria-label="Note" placeholder="Note" className={inputClass} />
                          <button className="w-fit rounded-md border border-line px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800">Save</button>
                        </form>
                      </details>
                    ) : null}
                  </td>
                  <td className="py-1.5 text-xs">{documentKinds[d.kind]}</td>
                  <td className="py-1.5 text-xs">{attachedTo(d)}</td>
                  <td className="py-1.5 text-xs">{s && expiresOn ? <span className={`rounded px-1.5 py-0.5 ${badge[s.status]}`}>{expiryText(s, expiresOn)}</span> : "–"}</td>
                  <td className="py-1.5 text-xs">{dayText(d.createdAt)}</td>
                  <td className="py-1.5 text-right text-xs tabular-nums">{sizeText(d.size)}</td>
                  {canDelete ? (
                    <td className="py-1.5 text-right">
                      <form action={deleteDocumentAction}>
                        <input type="hidden" name="id" value={d.id} />
                        <input type="hidden" name="returnTo" value="/documents" />
                        <button className="text-xs text-bad hover:underline">Delete</button>
                      </form>
                    </td>
                  ) : null}
                </tr>
              );
            })}
            {docs.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-muted">No documents{search || kindFilter ? " match" : " yet"}.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>

      {canAdd ? (
        <form id="documents" action={uploadDocumentAction} className={`${card} grid gap-3 sm:grid-cols-3`}>
          <input type="hidden" name="returnTo" value="/documents" />
          <h2 className="text-sm font-semibold sm:col-span-3">Add a document</h2>
          <label className="text-sm sm:col-span-3">
            <span className="mb-1 block text-xs text-muted">File (PDF or photo, up to 3.5 MB)</span>
            <input type="file" name="file" required accept="application/pdf,image/png,image/jpeg,image/webp,image/heic,.heic" className="text-sm" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Title (optional)</span>
            <input name="title" className={inputClass} placeholder="From the file name" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Kind</span>
            <select name="kind" defaultValue="LICENSE" className={inputClass}>
              {Object.entries(documentKinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Expires</span>
            <input type="date" name="expiresOn" className={inputClass} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Company</span>
            <select name="entityId" defaultValue="" className={inputClass}>
              <option value="">Whole organization</option>
              {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Vendor or customer (optional)</span>
            <select name="contactId" defaultValue="" className={inputClass}>
              <option value="">None</option>
              {vendors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Note</span>
            <input name="note" className={inputClass} />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
            <button className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">Upload</button>
            <span className="text-xs text-muted">Vendor invoices are best added on the bill itself. Don&apos;t upload W-9s or anything with a Social Security number: files aren&apos;t encrypted yet.</span>
          </div>
        </form>
      ) : null}
    </div>
  );
}
