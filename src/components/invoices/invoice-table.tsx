import Link from "next/link";
import type { InvoiceKind, InvoiceStatus } from "@/generated/prisma/enums";
import { formatMoney, money } from "@/lib/money";
import { toDateInput } from "@/modules/finance/journal";
import { balanceDue, dueState, formatInvoiceNumber, kindWords } from "@/modules/operations/invoices";

export type InvoiceRow = {
  id: string;
  kind: InvoiceKind;
  number: number | null;
  status: InvoiceStatus;
  issueDate: Date;
  dueDate: Date;
  total: bigint;
  amountPaid: bigint;
  reference: string | null;
  contact: { id: string; name: string };
  entity: { currency: string };
};

const tones = {
  neutral: "text-zinc-700 dark:text-zinc-300",
  warning: "font-medium text-amber-700 dark:text-amber-400",
  good: "text-green-700 dark:text-green-400",
  muted: "text-zinc-500",
};

/** A list of invoices and/or bills, with what's still owed and when it's due. */
export function InvoiceTable({ rows, showContact = true, showKind = false, empty }: { rows: InvoiceRow[]; showContact?: boolean; showKind?: boolean; empty: string }) {
  const today = new Date();
  return (
    <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
      <table className="w-full text-sm">
        <thead className="text-xs text-zinc-500">
          <tr>
            <th className="px-4 py-2 text-left font-medium">Number</th>
            {showContact ? <th className="py-2 pr-4 text-left font-medium">{showKind ? "Who" : kindWords[rows[0]?.kind ?? "INVOICE"].contact}</th> : null}
            <th className="py-2 pr-4 text-left font-medium">Date</th>
            <th className="py-2 pr-4 text-left font-medium">Due</th>
            <th className="py-2 pr-4 text-right font-medium">Total</th>
            <th className="py-2 pr-4 text-right font-medium">Still owed</th>
            <th className="py-2 pr-4 text-left font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-4 text-zinc-500">
                {empty}
              </td>
            </tr>
          ) : null}
          {rows.map((r) => {
            const fmt = (n: bigint) => formatMoney(money(n, r.entity.currency));
            const state = dueState(r, today);
            const owed = r.status === "OPEN" ? balanceDue(r) : 0n;
            return (
              <tr key={r.id} className="border-t border-zinc-100 tabular-nums dark:border-zinc-900">
                <td className="px-4 py-2">
                  <Link href={`${kindWords[r.kind].path}/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                    {showKind ? `${kindWords[r.kind].title} ` : ""}
                    {formatInvoiceNumber(r.kind, r.number)}
                  </Link>
                  {r.reference ? <span className="block text-xs text-zinc-500">Ref {r.reference}</span> : null}
                </td>
                {showContact ? (
                  <td className="py-2 pr-4">
                    <Link href={`/customers/${r.contact.id}`} className="underline-offset-2 hover:underline">
                      {r.contact.name}
                    </Link>
                  </td>
                ) : null}
                <td className="py-2 pr-4">{toDateInput(r.issueDate)}</td>
                <td className="py-2 pr-4">{toDateInput(r.dueDate)}</td>
                <td className="py-2 pr-4 text-right">{fmt(r.total)}</td>
                <td className="py-2 pr-4 text-right">{owed > 0n ? fmt(owed) : "–"}</td>
                <td className={`py-2 pr-4 ${tones[state.tone]}`}>{state.label}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export const invoiceRowSelect = {
  id: true,
  kind: true,
  number: true,
  status: true,
  issueDate: true,
  dueDate: true,
  total: true,
  amountPaid: true,
  reference: true,
  contact: { select: { id: true, name: true } },
  entity: { select: { currency: true } },
} as const;
