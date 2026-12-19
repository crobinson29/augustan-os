// Shows a financial tool's answer: the answer itself, the key figures, how it was worked
// out and links to the numbers behind it. Used by the calculators page and the chat.
import Link from "next/link";
import type { ToolResult } from "@/modules/finance/tools";

export function ToolResultCard({ result }: { result: ToolResult }) {
  return (
    <article className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="text-sm font-semibold">{result.title}</h2>
      <p className="mt-2 text-base">{result.answer}</p>

      {result.figures.length > 0 ? (
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {result.figures.map((f) => (
            <div key={f.label} className="flex justify-between gap-3 border-b border-zinc-100 pb-1 dark:border-zinc-900">
              <dt className="text-zinc-500">{f.label}</dt>
              <dd
                className={`text-right tabular-nums ${
                  f.tone === "bad" ? "text-red-700 dark:text-red-400" : f.tone === "good" ? "text-green-700 dark:text-green-400" : ""
                }`}
              >
                {f.href ? (
                  <Link href={f.href} className="underline-offset-2 hover:underline" title="See the transactions behind this">
                    {f.value}
                  </Link>
                ) : (
                  f.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {result.table ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-max text-sm tabular-nums">
            <thead className="text-xs text-zinc-500">
              <tr>
                <th className="py-1 pr-4 text-left font-medium">
                  <span className="sr-only">Figure</span>
                </th>
                {result.table.columns.map((c) => (
                  <th key={c} scope="col" className="py-1 pl-4 text-right font-medium">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.table.rows.map((row) => (
                <tr key={row.label} className="border-t border-zinc-100 dark:border-zinc-900">
                  <th scope="row" className="py-1 pr-4 text-left font-normal text-zinc-500">
                    {row.label}
                  </th>
                  {row.cells.map((cell, i) => (
                    <td
                      key={i}
                      className={`py-1 pl-4 text-right ${
                        cell.tone === "bad" ? "text-red-700 dark:text-red-400" : cell.tone === "good" ? "text-green-700 dark:text-green-400" : ""
                      }`}
                    >
                      {cell.href ? (
                        <Link href={cell.href} className="underline-offset-2 hover:underline" title="See the transactions behind this">
                          {cell.value}
                        </Link>
                      ) : (
                        cell.value
                      )}
                      {cell.tone ? <span className="sr-only">{cell.tone === "bad" ? " (stands out: worse)" : " (better)"}</span> : null}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {result.notes && result.notes.length > 0 ? (
        <ul className="mt-4 list-disc pl-5 text-xs text-amber-800 dark:text-amber-300">
          {result.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}

      {result.method || result.sources.length > 0 ? (
        <details className="mt-4 text-xs text-zinc-600 dark:text-zinc-400">
          <summary className="cursor-pointer select-none font-medium">How this was worked out</summary>
          {result.method ? <p className="mt-2">{result.method}</p> : null}
          {result.sources.length > 0 ? (
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              <span>Sources:</span>
              {result.sources.map((s) => (
                <Link key={s.href} href={s.href} className="underline underline-offset-2 hover:text-zinc-950 dark:hover:text-zinc-50">
                  {s.label}
                </Link>
              ))}
            </p>
          ) : null}
        </details>
      ) : null}
    </article>
  );
}
