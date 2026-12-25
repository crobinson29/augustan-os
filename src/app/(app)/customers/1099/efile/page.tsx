// Filing the year's 1099-NECs in the IRS's IRIS portal: what's ready, the template's columns, the
// upload file and a record of the filing. Admins and owners only (the file carries full tax IDs).
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { maskedTaxId } from "@/lib/tax-ids";
import {
  FIELD_LABELS,
  hasBlocker,
  necDueDate,
  parseUsAddress,
  payerProblems,
  recipientProblems,
  templateProblems,
  type Problem,
} from "@/modules/operations/iris-1099";
import { loadEfile } from "@/modules/operations/iris-data";
import { EntitySwitch, Notices, one, pickEntity, primary } from "../../../inventory/shared";
import { recordFilingAction, saveTemplateAction } from "./actions";

const card = "rounded-[10px] border border-line bg-panel p-5";
const longDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function Page({ searchParams }: PageProps<"/customers/1099/efile">) {
  return (
    <>
      <PageHeader title="File 1099s in IRIS" description="Get the year's 1099-NECs ready, download the upload file for the IRS's IRIS portal, and keep a record of the filing." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <Efile searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function Problems({ list }: { list: readonly Problem[] }) {
  if (list.length === 0) return <span className="text-good">Ready</span>;
  return (
    <ul className="flex flex-col gap-0.5">
      {list.map((p) => (
        <li key={p.text} className={p.level === "block" ? "text-bad" : "text-warn"}>
          {p.text}
        </li>
      ))}
    </ul>
  );
}

async function Efile({ searchParams }: { searchParams: PageProps<"/customers/1099/efile">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  if (!hasRole(role, "ADMIN")) return <p className="mt-6 text-sm text-muted">Only admins and owners can prepare the 1099 filing (it holds full tax IDs).</p>;
  await connection();
  const now = new Date();
  const thisYear = now.getUTCFullYear();
  const asked = Number(one(params.year));
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= thisYear ? asked : thisYear - (now.getUTCMonth() < 9 ? 1 : 0);
  const { entity: picked, entities } = await pickEntity(organization.id, one(params.entity));
  if (!picked) return <p className="mt-6 text-sm text-muted">Add a company first.</p>;
  const data = await loadEfile(organization.id, picked.id, year);
  if (!data) return null;
  const fmt = (c: bigint) => formatMoney(money(c, data.entity.currency));
  const payerList = payerProblems(data.payer);
  const templateList = templateProblems(data.plan);
  const checks = data.recipients.map((r) => ({ r, problems: recipientProblems(r) }));
  const ready = checks.filter((c) => !hasBlocker(c.problems));
  const blocked = checks.length - ready.length;
  const canDownload = !hasBlocker(payerList) && !hasBlocker(templateList) && ready.length > 0;
  const due = necDueDate(year);
  const q = (extra: Record<string, string> = {}) => new URLSearchParams({ entity: data.entity.id, year: String(year), ...extra });
  const pa = parseUsAddress(data.payer.address);

  return (
    <div className="mt-6 flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {[thisYear - 2, thisYear - 1, thisYear].map((y) => (
          <Link key={y} href={`/customers/1099/efile?${new URLSearchParams({ entity: data.entity.id, year: String(y) })}`} className={`rounded-full border px-3 py-1 text-sm ${y === year ? "border-accent bg-accent text-white" : "border-line hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}>
            {y}
          </Link>
        ))}
        <Link href={`/customers/1099?year=${year}`} className="ml-auto text-sm text-accent underline">
          Back to the 1099 list
        </Link>
      </div>
      <EntitySwitch entities={entities} current={data.entity.id} path={`/customers/1099/efile?year=${year}`} />
      <Notices error={one(params.error)} done={one(params.done)} />

      <section className={card}>
        <h2 className="text-base font-semibold">How filing works</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          <li>
            Once, ahead of time: apply for an <strong>IRIS Transmitter Control Code (TCC)</strong> at irs.gov/iris (free; the IRS takes up to 45 days). Then sign in to the
            IRIS Taxpayer Portal with your IRS account.
          </li>
          <li>Below: fix anything in red, so every vendor that needs a form is ready.</li>
          <li>
            In the IRIS portal choose <strong>Upload CSV with Form Data</strong>, download the <strong>1099-NEC template</strong>, and paste its first line (the
            column names) in step 3 below, or upload the template file. The IRS changes it from year to year, so do this each filing season.
          </li>
          <li>Download the upload file here and upload it in IRIS. Note the <strong>receipt ID</strong> IRIS shows and record it in step 5.</li>
        </ol>
        <p className="mt-2 text-sm">
          {year} forms are due to the IRS and to each vendor by <strong>{longDate(due)}</strong>. Vendors also need their own copy (Copy B): IRIS can send it by
          email if they agree, otherwise mail it.
        </p>
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold">1. The payer: {data.entity.name}</h2>
        <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="text-muted">Name on the forms</dt>
          <dd>{data.payer.name}</dd>
          <dt className="text-muted">EIN</dt>
          <dd>{data.payer.ein ? maskedTaxId("EIN", data.payer.ein.slice(-4)) : "–"}</dd>
          <dt className="text-muted">Address</dt>
          <dd>{pa ? `${pa.line1}${pa.line2 ? `, ${pa.line2}` : ""}, ${pa.city}, ${pa.state} ${pa.zip}` : (data.payer.address ?? "–")}</dd>
        </dl>
        <div className="mt-2 text-sm">
          <Problems list={payerList} />
        </div>
        <p className="mt-1 text-xs text-muted">
          The legal name is under Settings → Organization; the EIN and address under{" "}
          <Link href="/payroll/settings" className="underline">
            Payroll → Settings
          </Link>
          .
        </p>
      </section>

      <section className={`${card} overflow-x-auto`}>
        <h2 className="text-base font-semibold">
          2. Vendors: {ready.length} ready{blocked ? `, ${blocked} to fix` : ""}
        </h2>
        {checks.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No vendor of this company needs a 1099-NEC for {year}.</p>
        ) : (
          <table className="mt-2 w-full min-w-[44rem] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="py-1.5 font-medium">Vendor</th>
                <th className="py-1.5 text-right font-medium">Box 1</th>
                <th className="py-1.5 pl-4 font-medium">Tax ID</th>
                <th className="py-1.5 font-medium">City, state ZIP</th>
                <th className="py-1.5 font-medium">Check</th>
              </tr>
            </thead>
            <tbody>
              {checks.map(({ r, problems }) => {
                const a = parseUsAddress(r.address);
                return (
                  <tr key={r.contactId} className="border-b border-line/60 align-top">
                    <td className="py-1.5">
                      <Link href={`/customers/${r.contactId}`} className="text-accent hover:underline">
                        {r.name}
                      </Link>
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{fmt(r.amount)}</td>
                    <td className="py-1.5 pl-4 tabular-nums">{r.taxIdKind && r.taxId ? maskedTaxId(r.taxIdKind, r.taxId.slice(-4)) : "–"}</td>
                    <td className="py-1.5">{a ? `${a.city}, ${a.state} ${a.zip}` : "–"}</td>
                    <td className="py-1.5 text-xs">
                      <Problems list={problems} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-muted">
          Only payments by cash, check or bank transfer count; card payments are reported by the card company. A vendor with something in red is left out of the file.
        </p>
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold">3. The IRS template&apos;s columns</h2>
        <form action={saveTemplateAction} className="mt-2 flex flex-col gap-2">
          <input type="hidden" name="entity" value={data.entity.id} />
          <input type="hidden" name="year" value={year} />
          <label className="text-sm">
            Paste the template&apos;s first line
            <textarea name="headers" rows={3} defaultValue={data.template?.headers.join("\t") ?? ""} className={`${inputClass} mt-1 w-full font-mono text-xs`} />
          </label>
          <label className="text-sm">
            …or upload the template file (.csv)
            <input type="file" name="file" accept=".csv,text/csv" className="mt-1 block text-sm" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="dashes" defaultChecked={data.template?.dashes ?? false} />
            Write tax IDs with dashes (12-3456789) instead of digits only, if the template asks for that
          </label>
          <div>
            <button className={primary}>Save the columns</button>
          </div>
        </form>
        {data.plan.length > 0 ? (
          <>
            <table className="mt-3 w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="py-1.5 font-medium">IRS column</th>
                  <th className="py-1.5 font-medium">What Augustan puts in it</th>
                </tr>
              </thead>
              <tbody>
                {data.plan.map((p, i) => (
                  <tr key={`${i}-${p.header}`} className="border-b border-line/60">
                    <td className="py-1">{p.header}</td>
                    <td className={`py-1 ${p.field ? "" : p.required ? "text-warn" : "text-muted"}`}>{p.field ? FIELD_LABELS[p.field] : "Left blank"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-2 text-sm">
              <Problems list={templateList} />
            </div>
          </>
        ) : null}
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold">4. Download the upload file</h2>
        {canDownload ? (
          <a href={`/customers/1099/efile/file?${q()}`} className={`${primary} mt-2 inline-block`}>
            Download {ready.length} form{ready.length === 1 ? "" : "s"} ({fmt(ready.reduce((s, c) => s + c.r.amount, 0n))})
          </a>
        ) : (
          <p className="mt-2 text-sm text-muted">Fix what&apos;s red in steps 1–3 first{ready.length === 0 ? ", and have at least one vendor ready" : ""}.</p>
        )}
        <p className="mt-2 text-xs text-muted">
          The file holds full tax IDs: keep it private and delete it after uploading. IRIS checks it and refuses it if anything is wrong, so nothing is filed by mistake.
        </p>
      </section>

      <section className={card}>
        <h2 className="text-base font-semibold">5. Record the filing</h2>
        <form action={recordFilingAction} className="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="entity" value={data.entity.id} />
          <input type="hidden" name="year" value={year} />
          <label className="text-sm">
            Filed on
            <input type="date" name="filedOn" required className={`${inputClass} mt-1 block`} />
          </label>
          <label className="text-sm">
            IRIS receipt ID
            <input name="receiptId" required className={`${inputClass} mt-1 block`} />
          </label>
          <label className="text-sm">
            Note
            <input name="note" className={`${inputClass} mt-1 block`} placeholder="Optional" />
          </label>
          <button className={primary}>Record</button>
        </form>
        {data.filings.length > 0 ? (
          <ul className="mt-3 flex flex-col gap-1 text-sm">
            {data.filings.map((f) => (
              <li key={f.id}>
                {longDate(f.filedOn.toISOString().slice(0, 10))}: {f.forms} form{f.forms === 1 ? "" : "s"}, {fmt(f.total)}, receipt {f.receiptId}
                {f.note ? <span className="text-muted"> ({f.note})</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">No {year} filing recorded yet.</p>
        )}
      </section>
    </div>
  );
}
