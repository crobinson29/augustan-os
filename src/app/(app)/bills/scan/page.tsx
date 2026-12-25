import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { aiSettings } from "@/modules/finance/ai-chat";
import { loadScan, waitingScans } from "@/modules/operations/bill-scan-data";
import { discardScanAction, draftFromScanAction, scanBillAction } from "./actions";

export const maxDuration = 60;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const box = "rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";
const card = "rounded-[10px] border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950";
const methodLabel = { "pdf-text": "Read from the PDF's text (free)", ai: "Read by the AI", none: "Not read" } as const;

export default function Page({ searchParams }: PageProps<"/bills/scan">) {
  return (
    <>
      <PageHeader title="Read a bill" description="Upload a vendor's bill as a PDF or photo. Augustan reads the vendor, number, dates and total for you to check, then makes a draft bill." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <ScanPage searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ScanPage({ searchParams }: { searchParams: PageProps<"/bills/scan">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "MEMBER")) return <p className="mt-6 text-sm text-zinc-600">Viewers can&apos;t add bills.</p>;
  const params = await searchParams;
  const error = one(params.error);
  const done = one(params.done);
  const docId = one(params.doc);
  const messages = (
    <>
      {error ? <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">{error}</p> : null}
      {done ? <p className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200">{done}</p> : null}
    </>
  );
  if (docId) {
    const scan = await loadScan(organization.id, docId);
    if (!scan) {
      return (
        <div className="mt-6 flex flex-col gap-3 text-sm">
          <p>That bill isn&apos;t waiting for review: it was made into a draft or deleted.</p>
          <Link href="/bills/scan" className="underline">‹ Read a bill</Link>
        </div>
      );
    }
    return (
      <div className="mt-6 flex flex-col gap-4">
        <Link href="/bills/scan" className="text-sm underline">‹ Read a bill</Link>
        {messages}
        <Review scan={scan} />
      </div>
    );
  }

  const [entities, waiting] = await Promise.all([
    db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    waitingScans(organization.id),
  ]);
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  const ai = aiSettings(process.env, organization.slug);
  return (
    <div className="mt-6 flex flex-col gap-4">
      <Link href="/bills" className="text-sm underline">‹ Bills</Link>
      {messages}
      <form action={scanBillAction} className={`${card} flex flex-col gap-3`}>
        <h2 className="font-medium">Upload a bill</h2>
        {entities.length > 1 ? (
          <label className="flex flex-col gap-1 text-sm">
            Company
            <select name="entity" defaultValue={entity.id} className={box}>
              {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
        ) : (
          <input type="hidden" name="entity" value={entity.id} />
        )}
        <label className="flex flex-col gap-1 text-sm">
          PDF or photo (up to 3.5 MB)
          <input type="file" name="file" required accept="application/pdf,image/png,image/jpeg,image/webp,image/heic" className="text-sm" />
        </label>
        <div><button className="rounded-md bg-[#1e6bff] px-4 py-2 text-sm font-medium text-white">Upload and read</button></div>
        <p className="text-xs text-zinc-500">
          PDFs with text in them (most bills sent by email) are read free, on our own server. {ai.on
            ? "Photos and scanned PDFs are read by the AI (AI mode is on: about a cent each)."
            : "Photos and scanned PDFs are saved, and you type the details: reading pictures needs AI mode, which is off."}{" "}
          The file is kept in Documents and attached to the bill.
        </p>
      </form>

      <section className={card}>
        <h2 className="font-medium">Waiting for review</h2>
        {waiting.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-600">Nothing waiting.</p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr><th className="py-1">File</th><th>Vendor</th><th>Total</th><th>How</th><th></th></tr>
            </thead>
            <tbody>
              {waiting.map((w) => (
                <tr key={w.id} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className="py-2"><Link href={`/bills/scan?doc=${w.id}`} className="text-[#1e6bff] underline">{w.fileName}</Link>{w.company && entities.length > 1 ? <span className="text-zinc-500"> · {w.company}</span> : null}</td>
                  <td>{w.read.vendor ?? <span className="text-zinc-400">not found</span>}</td>
                  <td className="tabular-nums">{w.read.total !== null ? formatMoney(money(w.read.total, w.currency)) : <span className="text-zinc-400">not found</span>}</td>
                  <td className="text-zinc-500">{methodLabel[w.read.method]}</td>
                  <td className="text-right">
                    <form action={discardScanAction}>
                      <input type="hidden" name="doc" value={w.id} />
                      <button className="text-xs text-zinc-500 underline">Delete</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function Review({ scan }: { scan: NonNullable<Awaited<ReturnType<typeof loadScan>>> }) {
  const { read, entity } = scan;
  const amount = (c: bigint) => toDecimalString(money(c, entity.currency));
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
      <form action={draftFromScanAction} className={`${card} flex flex-col gap-3`}>
        <input type="hidden" name="doc" value={scan.doc.id} />
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-medium">Check what was read</h2>
          <span className="text-xs text-zinc-500">{methodLabel[read.method]}{read.aiCost ? ` · ${read.aiCost}` : ""} · {entity.name}</span>
        </div>
        {scan.duplicates.length ? (
          <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {scan.duplicates.map((d) => (
              <p key={d.id}>
                {d.exact ? "Already entered: " : "Maybe already entered (same total within 10 days): "}
                <Link href={`/bills/${d.id}`} className="underline">bill {d.number ? `#${d.number}` : ""}{d.reference ? ` (${d.reference})` : ""}</Link>
              </p>
            ))}
          </div>
        ) : null}
        <label className="flex flex-col gap-1 text-sm">
          Vendor
          <select name="contactId" defaultValue={scan.vendor?.id ?? ""} className={box}>
            <option value="">A new vendor (type the name below)</option>
            {scan.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          New vendor&apos;s name <span className="text-xs text-zinc-500">(only when the vendor isn&apos;t in the list)</span>
          <input name="newVendor" defaultValue={scan.vendor ? "" : (read.vendor ?? "")} maxLength={120} className={box} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            Their invoice number
            <input name="reference" defaultValue={read.reference ?? ""} maxLength={60} className={box} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Total
            <input name="total" required inputMode="decimal" defaultValue={read.total !== null ? amount(read.total) : ""} className={`${box} tabular-nums`} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Bill date
            <input type="date" name="issueDate" required defaultValue={read.issueDate ?? ""} className={box} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Due date <span className="text-xs text-zinc-500">(blank: the vendor&apos;s terms)</span>
            <input type="date" name="dueDate" defaultValue={scan.dueDate ?? ""} className={box} />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          What it was for (account)
          <select name="accountId" required defaultValue={scan.startAccountId} className={box}>
            <option value="" disabled>Choose an account</option>
            {scan.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            Shop
            <select name="locationId" defaultValue="" className={box}>
              <option value="">No shop (whole company)</option>
              {entity.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Line description
            <input name="description" placeholder="From the scanned bill" maxLength={200} className={box} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button className="rounded-md bg-[#1e6bff] px-4 py-2 text-sm font-medium text-white">Make a draft bill</button>
          <span className="text-xs text-zinc-500">Nothing reaches the books until the draft is recorded on its page. To split it across accounts, edit the draft.</span>
        </div>
        {read.notes.length ? (
          <ul className="list-disc pl-5 text-xs text-zinc-500">
            {read.notes.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
        ) : null}
      </form>
      <section className={`${card} flex flex-col gap-2`}>
        <div className="flex items-baseline justify-between">
          <h2 className="font-medium">{scan.doc.fileName}</h2>
          <Link href={`/documents/${scan.doc.id}/file?download=1`} className="text-sm underline">Download</Link>
        </div>
        {scan.doc.mimeType === "application/pdf" ? (
          <iframe title="The bill" src={`/documents/${scan.doc.id}/file`} className="h-[640px] w-full rounded-md border border-zinc-200 dark:border-zinc-800" />
        ) : scan.doc.mimeType === "image/heic" ? (
          <p className="text-sm text-zinc-600">This browser may not show HEIC photos: download it to look at it.</p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/documents/${scan.doc.id}/file`} alt="The bill" className="max-h-[640px] w-full rounded-md border border-zinc-200 object-contain dark:border-zinc-800" />
        )}
      </section>
    </div>
  );
}
