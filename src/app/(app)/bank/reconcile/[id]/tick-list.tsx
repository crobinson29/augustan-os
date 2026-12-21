"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { FormError } from "@/components/form";
import { formatMoney, money } from "@/lib/money";
import { recTotals } from "@/modules/finance/reconcile";
import { finishReconciliationAction, saveTicksAction } from "../actions";

type Line = { id: string; date: string; number: string; entryId: string; memo: string; amount: string; debit: string; credit: string };
type Show = "all" | "open" | "ticked";

/** The lines with a box each, running totals, and Save / Finish. Amounts arrive as text (whole cents). */
export function TickList(props: {
  id: string;
  currency: string;
  kind: "bank" | "card";
  readOnly: boolean;
  beginning: string;
  statement: string;
  initialTicked: string[];
  lines: Line[];
}) {
  const router = useRouter();
  const [ticked, setTicked] = useState(() => new Set(props.initialTicked));
  const [show, setShow] = useState<Show>(props.readOnly ? "ticked" : "all");
  const [message, setMessage] = useState<{ error?: string; done?: string }>({});
  const [pending, start] = useTransition();
  const fmt = (v: bigint) => formatMoney(money(v, props.currency));

  const totals = useMemo(
    () =>
      recTotals({
        kind: props.kind,
        beginning: BigInt(props.beginning),
        statement: BigInt(props.statement),
        lines: props.lines.map((l) => ({ id: l.id, debit: BigInt(l.debit), credit: BigInt(l.credit) })),
        ticked,
      }),
    [props.kind, props.beginning, props.statement, props.lines, ticked],
  );
  const shown = props.lines.filter((l) => (show === "all" ? true : show === "ticked" ? ticked.has(l.id) : !ticked.has(l.id)));
  const toggle = (id: string) =>
    setTicked((t) => {
      const next = new Set(t);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const setAll = (on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      for (const l of shown) {
        if (on) next.add(l.id);
        else next.delete(l.id);
      }
      return next;
    });
  const run = (finish: boolean) =>
    start(async () => {
      setMessage({});
      const ids = [...ticked];
      const result = finish ? await finishReconciliationAction(props.id, ids) : await saveTicksAction(props.id, ids);
      setMessage(result);
      if (finish && result.done) router.refresh();
    });

  const inLabel = props.kind === "card" ? "Charges" : "Money in";
  const outLabel = props.kind === "card" ? "Payments" : "Money out";
  const balanced = totals.difference === 0n;

  return (
    <div className="flex flex-col gap-4">
      <section
        className="sticky top-0 z-10 grid grid-cols-2 gap-3 rounded-[10px] border border-line bg-panel p-4 text-sm sm:grid-cols-5"
        aria-live="polite"
      >
        <Figure label="Starting balance" value={fmt(totals.beginning)} />
        <Figure label={`${inLabel} ticked`} value={fmt(totals.clearedIn)} />
        <Figure label={`${outLabel} ticked`} value={fmt(totals.clearedOut)} />
        <Figure label="Statement" value={fmt(totals.statement)} />
        <Figure
          label="Difference"
          value={fmt(totals.difference)}
          tone={balanced ? "good" : "bad"}
          note={balanced ? "Matches the statement" : "Must be $0.00 to finish"}
        />
      </section>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {(["all", "open", "ticked"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setShow(s)}
            aria-pressed={show === s}
            className={
              show === s
                ? "rounded-md bg-ink px-3 py-1 text-xs font-medium text-panel"
                : "rounded-md border border-line px-3 py-1 text-xs hover:bg-page"
            }
          >
            {s === "all" ? `All (${props.lines.length})` : s === "open" ? `Not ticked (${totals.notTicked})` : `Ticked (${totals.ticked})`}
          </button>
        ))}
        {!props.readOnly ? (
          <span className="ml-auto flex gap-2">
            <button type="button" onClick={() => setAll(true)} className="text-xs text-accent hover:underline">
              Tick all shown
            </button>
            <button type="button" onClick={() => setAll(false)} className="text-xs text-accent hover:underline">
              Untick all shown
            </button>
          </span>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-[10px] border border-line bg-panel">
        <table className="w-full text-sm tabular-nums">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="w-10 px-3 py-2" />
              <th className="py-2 pr-3 font-medium">Date</th>
              <th className="py-2 pr-3 font-medium">Transaction</th>
              <th className="py-2 pr-3 font-medium">Description</th>
              <th className="py-2 pr-3 text-right font-medium">{inLabel}</th>
              <th className="py-2 pr-4 text-right font-medium">{outLabel}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => {
              const amount = BigInt(l.amount);
              return (
                <tr key={l.id} className="border-t border-line">
                  <td className="px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={ticked.has(l.id)}
                      onChange={() => toggle(l.id)}
                      disabled={props.readOnly}
                      aria-label={`On the statement: ${l.date} ${l.memo}`}
                      className="size-4 accent-blue-600"
                    />
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{l.date}</td>
                  <td className="py-1.5 pr-3">
                    <Link href={`/transactions/${l.entryId}`} className="text-accent hover:underline">
                      {l.number}
                    </Link>
                  </td>
                  <td className="max-w-md truncate py-1.5 pr-3" title={l.memo}>
                    {l.memo}
                  </td>
                  <td className="py-1.5 pr-3 text-right">{amount > 0n ? fmt(amount) : ""}</td>
                  <td className="py-1.5 pr-4 text-right">{amount < 0n ? fmt(-amount) : ""}</td>
                </tr>
              );
            })}
            {shown.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-muted">
                  Nothing here.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {!props.readOnly ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => run(true)}
            disabled={pending || !balanced}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Saving…" : "Finish"}
          </button>
          <button type="button" onClick={() => run(false)} disabled={pending} className="rounded-md border border-line px-4 py-2 text-sm hover:bg-page">
            Save for later
          </button>
          <FormError message={message.error} />
          {message.done ? <p className="text-sm text-good">{message.done}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function Figure({ label, value, tone, note }: { label: string; value: string; tone?: "good" | "bad"; note?: string }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className={`text-base font-semibold ${tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink"}`}>{value}</p>
      {note ? <p className="text-xs text-muted">{note}</p> : null}
    </div>
  );
}
