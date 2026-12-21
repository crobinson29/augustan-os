import { inputClass } from "@/components/form";
import { db } from "@/lib/db";
import { documentKinds, expiryStatus, expiryText, sizeText } from "@/modules/documents/documents";
import { documentListSelect } from "@/modules/documents/documents-data";
import { deleteDocumentAction, uploadDocumentAction } from "@/app/(app)/documents/actions";

const dayText = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const badge = { expired: "bg-bad-soft text-bad", soon: "bg-warn-soft text-warn", ok: "text-muted" } as const;

/**
 * The documents attached to a contact or an invoice/bill, with an upload form. Server
 * component: the page passes who may add and delete.
 */
export async function DocumentsPanel({
  organizationId,
  contactId,
  invoiceId,
  returnTo,
  canAdd,
  canDelete,
  defaultKind = "OTHER",
}: {
  organizationId: string;
  contactId?: string;
  invoiceId?: string;
  returnTo: string;
  canAdd: boolean;
  canDelete: boolean;
  defaultKind?: keyof typeof documentKinds;
}) {
  const docs = await db.document.findMany({
    where: { organizationId, ...(invoiceId ? { invoiceId } : { contactId }) },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: documentListSelect,
  });
  const today = new Date().toISOString().slice(0, 10);
  return (
    <section id="documents" className="rounded-[10px] border border-line bg-panel p-5">
      <h2 className="text-sm font-semibold">Documents</h2>
      {docs.length === 0 ? <p className="mt-1 text-sm text-muted">None yet.</p> : null}
      <ul className="mt-2 flex flex-col divide-y divide-line">
        {docs.map((d) => {
          const expiresOn = dayText(d.expiresOn);
          const s = expiryStatus(expiresOn, today);
          return (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <a href={`/documents/${d.id}/file`} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">
                {d.title}
              </a>
              <span className="text-xs text-muted">
                {documentKinds[d.kind]} · {sizeText(d.size)} · added {dayText(d.createdAt)}
                {!invoiceId && d.invoice ? ` · on ${d.invoice.kind === "BILL" ? "a bill" : "an invoice"}` : ""}
              </span>
              {s && expiresOn ? <span className={`rounded px-1.5 py-0.5 text-xs ${badge[s.status]}`}>{expiryText(s, expiresOn)}</span> : null}
              <a href={`/documents/${d.id}/file?download=1`} className="text-xs text-muted hover:underline">Download</a>
              {canDelete ? (
                <form action={deleteDocumentAction} className="ml-auto">
                  <input type="hidden" name="id" value={d.id} />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <button className="text-xs text-bad hover:underline">Delete</button>
                </form>
              ) : null}
            </li>
          );
        })}
      </ul>
      {canAdd ? (
        <form action={uploadDocumentAction} className="mt-3 grid gap-2 border-t border-line pt-3 sm:grid-cols-2">
          <input type="hidden" name="returnTo" value={returnTo} />
          {contactId ? <input type="hidden" name="contactId" value={contactId} /> : null}
          {invoiceId ? <input type="hidden" name="invoiceId" value={invoiceId} /> : null}
          <label className="text-sm sm:col-span-2">
            <span className="mb-1 block text-xs text-muted">File (PDF or photo, up to 3.5 MB)</span>
            <input type="file" name="file" required accept="application/pdf,image/png,image/jpeg,image/webp,image/heic,.heic" className="text-sm" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Title (optional)</span>
            <input name="title" className={inputClass} placeholder="From the file name" />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Kind</span>
            <select name="kind" defaultValue={defaultKind} className={inputClass}>
              {Object.entries(documentKinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Expires (insurance, licenses)</span>
            <input type="date" name="expiresOn" className={inputClass} />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Note</span>
            <input name="note" className={inputClass} />
          </label>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">Upload</button>
            <span className="text-xs text-muted">Don&apos;t upload W-9s or anything with a Social Security number: files aren&apos;t encrypted yet.</span>
          </div>
        </form>
      ) : null}
    </section>
  );
}
