"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormError, inputClass } from "@/components/form";
import { billFields } from "@/modules/operations/bills";
import { billImportAction, type BillImportState } from "./actions";

const primary = "rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40";

export function BillImportForm({ entityId }: { entityId: string }) {
  const [state, action, pending] = useActionState<BillImportState, FormData>(billImportAction, {});
  const ready = state.rows?.filter((r) => !r.skip).length ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-950">
        <input type="hidden" name="entityId" value={entityId} />
        <label>
          <span className="font-medium">Bill file (CSV)</span>
          <input name="file" type="file" accept=".csv,.txt,text/csv" required className={`${inputClass} py-1.5`} />
        </label>
        <button name="intent" value="preview" disabled={pending} className={primary}>
          {pending ? "Reading…" : "Preview"}
        </button>
        <p className="w-full text-xs text-zinc-500">
          One row per bill line, with at least the vendor, invoice number, date and amount. Rows with the same vendor and invoice number make one bill.
          An example is in <code>docs/samples/bills-sample.csv</code>.
        </p>
      </form>

      {state.done ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{state.done} <Link href="/bills?status=draft" className="underline">See the drafts</Link></p> : null}
      <FormError message={state.error} />

      {state.csv && state.headers ? (
        <form action={action} className="flex flex-col gap-4">
          <input type="hidden" name="entityId" value={entityId} />
          <input type="hidden" name="csv" value={state.csv} />
          <input type="hidden" name="fileName" value={state.fileName ?? ""} />
          <details open={!state.rows} className="rounded-lg border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-950">
            <summary className="cursor-pointer font-medium">Columns in {state.fileName || "the file"}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {billFields.map((f) => (
                <label key={f.key}>
                  <span className="font-medium">{f.label}{f.required ? "" : " (optional)"}</span>
                  <select name={`map_${f.key}`} defaultValue={String(state.mapping?.[f.key] ?? -1)} className={inputClass}>
                    <option value="-1">None</option>
                    {state.headers!.map((h, i) => (
                      <option key={i} value={i}>{h || `Column ${i + 1}`}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <button name="intent" value="preview" disabled={pending} className="mt-3 underline">Read again with these columns</button>
          </details>

          {state.rows ? (
            <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
              <table className="w-full text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium">Vendor</th>
                    <th className="py-2 pr-4 text-left font-medium">Invoice</th>
                    <th className="py-2 pr-4 text-left font-medium">Date</th>
                    <th className="py-2 pr-4 text-left font-medium">Due</th>
                    <th className="py-2 pr-4 text-right font-medium">Lines</th>
                    <th className="py-2 pr-4 text-right font-medium">Total</th>
                    <th className="py-2 pr-4 text-left font-medium">What happens</th>
                  </tr>
                </thead>
                <tbody>
                  {state.rows.map((r, i) => (
                    <tr key={i} className="border-t border-zinc-100 dark:border-zinc-900">
                      <td className="px-4 py-2">{r.vendor}{r.isNew ? <span className="ml-2 text-xs text-zinc-500">new vendor</span> : null}</td>
                      <td className="py-2 pr-4">{r.reference}</td>
                      <td className="py-2 pr-4 tabular-nums">{r.date}</td>
                      <td className="py-2 pr-4 tabular-nums">{r.dueDate}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{r.lines || "–"}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{r.total}</td>
                      <td className={`py-2 pr-4 ${r.skip ? "text-bad" : "text-good"}`}>{r.skip ? `Skipped: ${r.skip}` : "Saved as a draft"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
          {state.problems && state.problems.length > 0 ? (
            <ul className="list-disc pl-5 text-sm text-warn">
              {state.problems.slice(0, 30).map((p, i) => <li key={i}>{p}</li>)}
              {state.problems.length > 30 ? <li>…and {state.problems.length - 30} more.</li> : null}
            </ul>
          ) : null}
          {state.rows ? (
            <div>
              <button name="intent" value="import" disabled={pending || ready === 0} className={primary}>
                {pending ? "Importing…" : `Import ${ready} bill${ready === 1 ? "" : "s"} as drafts`}
              </button>
            </div>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
