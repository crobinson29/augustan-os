"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import { addDays } from "@/modules/payroll/employees";
import type { PayFrequency } from "@/modules/payroll/paycheck";
import { periodEndFor } from "@/modules/payroll/pay-runs";
import { approvePayRun, deletePayRun, savePayRun, startPayRun, voidPayRun, type RunFormState } from "./actions";

const button = "rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:opacity-50";
const quiet = "rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-page disabled:opacity-50";
const cell = "w-full min-w-0 rounded-md border border-line bg-panel px-2 py-1 text-right text-sm tabular-nums text-ink outline-none focus:border-accent focus:ring-1 focus:ring-accent";

function Status({ state }: { state: RunFormState }) {
  return (
    <>
      <FormError message={state.error} />
      {state.saved ? (
        <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
          {state.saved}
        </p>
      ) : null}
    </>
  );
}

const nice = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Start a pay run: the first day of the period and the pay date. Shows where the period ends. */
export function StartRunForm({ entityId, frequency, start, payDate }: { entityId: string; frequency: PayFrequency; start: string; payDate: string }) {
  const [state, action, pending] = useActionState<RunFormState, FormData>(startPayRun, {});
  const [first, setFirst] = useState(state.values?.start ?? start);
  const [pay, setPay] = useState(state.values?.payDate ?? payDate);
  const ended = periodEndFor(frequency, first);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="entityId" value={entityId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First day of the pay period" hint={"end" in ended ? `Ends ${nice(ended.end)}.` : ended.error}>
          <input
            name="start"
            type="date"
            required
            value={first}
            onChange={(e) => {
              setFirst(e.target.value);
              const next = periodEndFor(frequency, e.target.value);
              // Suggest paying the Friday-ish six days after the period ends.
              if ("end" in next) setPay(addDays(next.end, 6));
            }}
            className={inputClass}
          />
        </Field>
        <Field label="Pay date" hint="The day the checks or deposits go out.">
          <input name="payDate" type="date" required value={pay} onChange={(e) => setPay(e.target.value)} className={inputClass} />
        </Field>
      </div>
      <Status state={state} />
      <div>
        <button type="submit" disabled={pending} className={button}>
          {pending ? "Starting…" : "Start pay run"}
        </button>
      </div>
    </form>
  );
}

export type GridRow = {
  id: string;
  name: string;
  href: string;
  /** The PDF stub, for a line with hours or tips. */
  stubHref: string | null;
  rate: string;
  values: Record<string, string>;
  gross: string;
  withheld: string;
  net: string;
  fromCash: string | null;
  warnings: string[];
  empty: boolean;
};

export type GridShop = { id: string; name: string; posTips: string | null; gross: string; net: string; hours: string; rows: GridRow[] };

/**
 * Everyone's hours and tips, by shop, with each paycheck as last calculated. A draft can be
 * edited and saved (which recalculates); an approved run is shown as it was approved.
 */
export function PayRunGrid({ runId, weeks, editable, shops, cardTipsFromCash }: { runId: string; weeks: number; editable: boolean; shops: GridShop[]; cardTipsFromCash: boolean }) {
  const [state, action, pending] = useActionState<RunFormState, FormData>(savePayRun, {});
  const hourCols = weeks > 0 ? Array.from({ length: weeks }, (_, w) => ({ key: `w${w}`, label: weeks === 1 ? "Hours" : `Week ${w + 1}` })) : [
    { key: "reg", label: "Regular hrs" },
    { key: "ot", label: "Overtime hrs" },
  ];
  const inputCols = [...hourCols, { key: "card", label: "Card tips" }, { key: "cash", label: "Cash tips" }];
  // Typed values survive a refusal; after a save the page shows what was saved.
  const value = (row: GridRow, key: string) => state.values?.[`${key}_${row.id}`] ?? row.values[key] ?? "";
  const formKey = JSON.stringify(state.values ?? null) + shops.map((s) => s.rows.map((r) => r.gross).join()).join();

  return (
    <form key={formKey} action={action} className="flex flex-col gap-4">
      <input type="hidden" name="runId" value={runId} />
      {shops.map((shop) => (
        <section key={shop.id} className="rounded-[10px] border border-line bg-panel">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
            <h2 className="text-sm font-semibold text-ink">{shop.name}</h2>
            <p className="text-sm text-muted">
              {shop.hours} hours · gross <span className="text-ink">{shop.gross}</span> · take-home <span className="text-ink">{shop.net}</span>
            </p>
            {editable && shop.posTips ? (
              <button type="submit" name="intent" value={`share:${shop.id}`} disabled={pending} className="text-sm text-accent hover:underline disabled:opacity-50">
                Share {shop.posTips} POS card tips by hours
              </button>
            ) : null}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted">
                <tr className="border-b border-line">
                  <th className="px-5 py-2 font-medium">Name</th>
                  {inputCols.map((c) => (
                    <th key={c.key} className="w-24 px-2 py-2 text-right font-medium">
                      {c.label}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-medium">Gross</th>
                  <th className="px-3 py-2 text-right font-medium">Withheld</th>
                  <th className="px-5 py-2 text-right font-medium">Take-home</th>
                </tr>
              </thead>
              <tbody>
                {shop.rows.map((row) => (
                  <tr key={row.id} className="border-b border-line align-top last:border-0">
                    <td className="px-5 py-2">
                      <Link href={row.href} className="font-medium text-ink hover:text-accent hover:underline">
                        {row.name}
                      </Link>
                      <span className="block text-xs text-muted">
                        {row.rate}
                        {row.stubHref ? (
                          <>
                            {" · "}
                            <a href={row.stubHref} target="_blank" rel="noopener" className="text-accent hover:underline">
                              Stub
                            </a>
                          </>
                        ) : null}
                      </span>
                      {row.warnings.map((w) => (
                        <span key={w} className="mt-1 block max-w-xs text-xs text-warn">
                          {w}
                        </span>
                      ))}
                    </td>
                    {inputCols.map((c) => (
                      <td key={c.key} className="px-2 py-1.5">
                        {editable ? (
                          <input
                            name={`${c.key}_${row.id}`}
                            defaultValue={value(row, c.key)}
                            inputMode="decimal"
                            aria-label={`${row.name}: ${c.label}`}
                            className={cell}
                          />
                        ) : (
                          <span className="block py-1 text-right tabular-nums text-ink">{row.values[c.key] || "–"}</span>
                        )}
                      </td>
                    ))}
                    <td className={`px-3 py-2 text-right tabular-nums ${row.empty ? "text-muted" : "text-ink"}`}>{row.gross}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted">{row.withheld}</td>
                    <td className="px-5 py-2 text-right tabular-nums font-medium text-ink">
                      {row.net}
                      {cardTipsFromCash && row.fromCash ? <span className="block text-xs font-normal text-muted">+ {row.fromCash} tips from cash</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {editable ? (
        <div className="sticky bottom-0 flex flex-col gap-2 rounded-[10px] border border-line bg-panel px-5 py-3">
          <Status state={state} />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" name="intent" value="save" disabled={pending} className={button}>
              {pending ? "Calculating…" : "Save and calculate"}
            </button>
            <button type="submit" name="intent" value="timecards" disabled={pending} className={quiet}>
              Fill hours from timecards
            </button>
            <button type="submit" name="intent" value="schedule" disabled={pending} className={quiet}>
              Fill hours from the schedule
            </button>
            <p className="text-xs text-muted">
              Hours as 38.5 or 38:30. {weeks > 0 ? "Overtime (over 40 in a week) is worked out for you." : "Enter overtime hours separately."}
            </p>
          </div>
        </div>
      ) : null}
    </form>
  );
}

/** Approve (draft) and delete (draft) buttons. */
export function DraftActions({ runId, blocked }: { runId: string; blocked: string | null }) {
  const [state, approve, approving] = useActionState<RunFormState, FormData>(approvePayRun, {});
  const [delState, del, deleting] = useActionState<RunFormState, FormData>(deletePayRun, {});
  const [sure, setSure] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <form action={approve}>
          <input type="hidden" name="runId" value={runId} />
          <button type="submit" disabled={approving || blocked !== null} className={button} title={blocked ?? undefined}>
            {approving ? "Approving…" : "Approve pay run"}
          </button>
        </form>
        {sure ? (
          <form action={del} className="flex items-center gap-2">
            <input type="hidden" name="runId" value={runId} />
            <span className="text-sm text-muted">Delete this draft?</span>
            <button type="submit" disabled={deleting} className="rounded-lg bg-bad px-3 py-2 text-sm font-medium text-white hover:opacity-90">
              Yes, delete
            </button>
            <button type="button" onClick={() => setSure(false)} className={quiet}>
              Keep
            </button>
          </form>
        ) : (
          <button type="button" onClick={() => setSure(true)} className={quiet}>
            Delete draft
          </button>
        )}
      </div>
      <p className="text-xs text-muted">
        {blocked ?? "Approving saves the last calculation, fixes every amount and records the run in the books. Save your latest changes first."}
      </p>
      <Status state={state} />
      <FormError message={delState.error} />
    </div>
  );
}

/** Void an approved run, with a reason. */
export function VoidRun({ runId }: { runId: string }) {
  const [state, action, pending] = useActionState<RunFormState, FormData>(voidPayRun, {});
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div className="flex flex-col gap-2">
        <button type="button" onClick={() => setOpen(true)} className={`${quiet} self-start`}>
          Void pay run
        </button>
        <Status state={state} />
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="runId" value={runId} />
      <Field label="Why is it being voided?">
        <input name="reason" required className={inputClass} placeholder="e.g. Wrong hours for Lakeside" />
      </Field>
      <Status state={state} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="rounded-lg bg-bad px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">
          {pending ? "Voiding…" : "Void"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={quiet}>
          Cancel
        </button>
      </div>
    </form>
  );
}
